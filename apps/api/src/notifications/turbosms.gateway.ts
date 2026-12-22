import { PermanentNotificationError } from './notification-channel.js';
import type { PhoneGateway, PhoneMessage } from './phone-gateway.js';

const SEND_URL = 'https://api.turbosms.ua/message/send.json';

/**
 * Time for the whole delivery, repeated requests included: the sender holds a
 * row lock and the outbox relay gives up on a delivery after 10 s.
 */
const SEND_TIMEOUT_MS = 8_000;

/**
 * How long Viber may try before the SMS goes out. Short: the messages are
 * about an order in progress, and a phone that is off gets the SMS later.
 */
const VIBER_TTL_SECONDS = 120;

/** The answer to a `sequence_id` that was used before: the stored result. */
const DUPLICATE_REQUEST = 507;

/**
 * Codes about this number or this text, which no retry can change. Everything
 * else is retried, also unknown codes: an operator can fix an empty balance, a
 * wrong token or an inactive sender while the attempts last (about 35 minutes).
 */
const PERMANENT_CODES = new Set([
  304, // INVALID_MESSAGE_TEXT
  305, // INVALID_PHONE
  404, // NOT_ALLOWED_NUMBER_STOPLIST
  406, // NOT_ALLOWED_RECIPIENT_COUNTRY: the account does not send there
  412, // NOT_ALLOWED_MESSAGE_TEXT
  413, // NOT_ALLOWED_MESSAGE_TEXT_LENGTH
]);

/**
 * Stored refusals looked through in one delivery. More than the attempts of a
 * notification (8), so a free `sequence_id` is always found.
 */
const MAX_SEQUENCE = 10;

export interface TurboSmsOptions {
  token: string;
  /** Registered alpha name of SMS messages. */
  smsSender: string;
  /** Registered Viber sender; needed for the `viber` route. */
  viberSender?: string;
  /**
   * Send Viber messages as transactional. In Ukraine their texts must match
   * templates registered with TurboSMS; else TurboSMS refuses the message.
   */
  viberTransactional?: boolean;
  /** Replaceable in tests. */
  fetch?: typeof fetch;
}

/** What TurboSMS said about our single recipient. */
interface Outcome {
  accepted: boolean;
  /** The result was stored by an earlier request with the same `sequence_id`. */
  repeated: boolean;
  /** The code of the refusal; undefined when a stored refusal has no details. */
  code?: number;
}

/** A refusal or a failure of TurboSMS; `code` is safe to log. */
class TurboSmsError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'TurboSmsError';
  }
}

/**
 * TurboSMS HTTP API (https://turbosms.ua/ua/api.html). `viber` is a hybrid
 * message: Viber first, an SMS with the same text when it was not delivered.
 *
 * **Never twice.** TurboSMS keeps the result of a request by its `sequence_id`
 * for 30 days and does not run it again. When an answer is lost, the retry
 * uses the same id and reads the stored result. The stored result may be a
 * refusal (no money on the balance), which would then be repeated for 30 days,
 * so a stored refusal moves on to the next id. A lost answer is still found:
 * every delivery walks the ids from the first one.
 */
export class TurboSmsGateway implements PhoneGateway {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: TurboSmsOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  async send(message: PhoneMessage): Promise<void> {
    const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
    for (let sequence = 0; sequence < MAX_SEQUENCE; sequence++) {
      const outcome = await this.request(
        message,
        `${message.reference}:${sequence}`,
        signal,
      );
      if (outcome.accepted) return;
      if (outcome.code !== undefined && PERMANENT_CODES.has(outcome.code)) {
        throw new PermanentNotificationError(
          `TurboSMS refused the message: ${outcome.code}`,
        );
      }
      if (!outcome.repeated) {
        throw new TurboSmsError(
          `TurboSMS did not accept the message: ${outcome.code}`,
          `TURBOSMS_${outcome.code}`,
        );
      }
    }
    throw new TurboSmsError(
      'TurboSMS keeps refusals for every request id',
      'TURBOSMS_SEQUENCE',
    );
  }

  private async request(
    message: PhoneMessage,
    sequenceId: string,
    signal: AbortSignal,
  ): Promise<Outcome> {
    let status: number;
    let body: unknown;
    try {
      const response = await this.fetchImpl(SEND_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.options.token}`,
        },
        body: JSON.stringify(this.payload(message, sequenceId)),
        signal,
      });
      status = response.status;
      body = parseJson(await response.text());
    } catch (error) {
      const reason = failureName(error);
      throw new TurboSmsError(`TurboSMS is unreachable: ${reason}`, reason);
    }
    return readOutcome(status, body);
  }

  private payload(
    message: PhoneMessage,
    sequenceId: string,
  ): Record<string, unknown> {
    const { smsSender, viberSender, viberTransactional } = this.options;
    return {
      sequence_id: sequenceId,
      // International format without the plus.
      recipients: [message.phone.replace(/\D/g, '')],
      ...(message.route === 'viber' && {
        viber: {
          sender: viberSender,
          text: message.text,
          ttl: VIBER_TTL_SECONDS,
          ...(viberTransactional && { is_transactional: 1 }),
        },
      }),
      sms: { sender: smsSender, text: message.text },
    };
  }
}

/**
 * Every answered request is a 200; the result is in the body, for the request
 * and for each recipient. Throws when the body is not such an answer.
 */
function readOutcome(status: number, body: unknown): Outcome {
  const answer = (body ?? {}) as {
    response_code?: unknown;
    response_result?: unknown;
  };
  const top = answer.response_code;
  if (typeof top !== 'number') {
    throw new TurboSmsError(
      `TurboSMS answered ${status} without a result`,
      `HTTP_${status}`,
    );
  }
  const repeated = top === DUPLICATE_REQUEST;
  const recipient: unknown = Array.isArray(answer.response_result)
    ? answer.response_result[0]
    : undefined;
  if (typeof recipient === 'object' && recipient !== null) {
    const { response_code: code, message_id: id } = recipient as {
      response_code?: unknown;
      message_id?: unknown;
    };
    if (code === 0 && typeof id === 'string' && id) {
      return { accepted: true, repeated };
    }
    if (typeof code === 'number' && code !== 0) {
      return { accepted: false, repeated, code };
    }
  }
  return { accepted: false, repeated, code: repeated ? undefined : top };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A short reason without the request: `TimeoutError`, `ECONNREFUSED` … */
function failureName(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : error.name;
}
