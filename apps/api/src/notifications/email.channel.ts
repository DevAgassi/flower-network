import { Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import {
  type NotificationChannel,
  type OutgoingMessage,
  PermanentNotificationError,
} from './notification-channel.js';

/** Nodemailer error codes that no retry can fix (bad address, bad message). */
const PERMANENT_CODES = new Set(['EENVELOPE', 'EMESSAGE']);

/**
 * Authentication problems answer 530/535, which look permanent but are a
 * deploy mistake (wrong SMTP credential): they stay transient, so the queue
 * survives until the credential is fixed.
 */
const AUTH_RESPONSE_CODES = new Set([530, 534, 535]);

/**
 * Permanent: the server answered 5xx (except authentication failures), or nodemailer refused the address or the
 * message. Transient: 4xx, network errors, timeouts, anything unknown.
 */
export function classifyMailError(err: unknown): 'transient' | 'permanent' {
  if (typeof err !== 'object' || err === null) return 'transient';
  const { responseCode, code } = err as {
    responseCode?: unknown;
    code?: unknown;
  };
  if (code === 'EAUTH') return 'transient';
  if (
    typeof responseCode === 'number' &&
    AUTH_RESPONSE_CODES.has(responseCode)
  ) {
    return 'transient';
  }
  if (typeof responseCode === 'number' && responseCode >= 500) {
    return 'permanent';
  }
  if (typeof code === 'string' && PERMANENT_CODES.has(code)) return 'permanent';
  return 'transient';
}

/** SMTP timeouts in ms; `smtp://…?socketTimeout=…` in SMTP_URL overrides them. */
export const SMTP_TIMEOUTS = {
  connectionTimeout: 5_000,
  greetingTimeout: 5_000,
  socketTimeout: 8_000,
} as const;

export interface EmailChannelOptions {
  /** `smtp://host:port`; also an already built transport (tests). */
  transport: string | Parameters<typeof nodemailer.createTransport>[0];
  /** The `From` header, `Name <address>` or an address. */
  from: string;
}

/** Email over SMTP through nodemailer. */
export class EmailChannel implements NotificationChannel {
  readonly name = 'email';
  readonly address = 'email';
  private readonly logger = new Logger(EmailChannel.name);
  private readonly transporter: Transporter;

  constructor(private readonly options: EmailChannelOptions) {
    // Short timeouts: the sender holds a row lock and the outbox relay gives up on
    // a delivery after 10 s (nodemailer's defaults wait up to 10 minutes).
    this.transporter = nodemailer.createTransport(
      typeof options.transport === 'string'
        ? { url: options.transport, ...SMTP_TIMEOUTS }
        : options.transport,
    );
    // A transporter is an event emitter: an unhandled `error` would crash the process.
    this.transporter.on('error', (err: Error) => {
      this.logger.warn(`SMTP transport error: ${err.name}`);
    });
  }

  async send(message: OutgoingMessage): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.options.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        messageId: `<${message.notificationId}@flower-network>`,
      });
    } catch (err) {
      if (classifyMailError(err) === 'permanent') {
        throw new PermanentNotificationError(describeMailError(err), {
          cause: err,
        });
      }
      throw err;
    }
  }
}

/** A short description of a send error for `last_error`. */
export function describeMailError(err: unknown): string {
  if (!(err instanceof Error)) return 'Unknown error';
  const { code, responseCode } = err as {
    code?: unknown;
    responseCode?: unknown;
  };
  const parts = [
    typeof code === 'string' ? code : err.name,
    typeof responseCode === 'number' ? String(responseCode) : undefined,
    err.message,
  ].filter(Boolean);
  return parts.join(' ').slice(0, 500);
}

/**
 * An error safe to rethrow into the outbox, which logs and stores its message:
 * only the error class, code and SMTP status, never an address.
 */
export function sanitizeMailError(err: unknown): Error {
  const { code, responseCode } = (err ?? {}) as {
    code?: unknown;
    responseCode?: unknown;
  };
  const name = err instanceof Error ? err.name : 'Error';
  return new Error(
    [
      `Delivery failed (${name}`,
      typeof code === 'string' ? ` ${code}` : '',
      typeof responseCode === 'number' ? ` ${responseCode}` : '',
      ')',
    ].join(''),
  );
}
