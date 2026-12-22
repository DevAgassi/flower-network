import { PermanentNotificationError } from './notification-channel.js';
import type { PhoneMessage } from './phone-gateway.js';
import { TurboSmsGateway, type TurboSmsOptions } from './turbosms.gateway.js';

const REFERENCE = '0190a5b0-0000-7000-8000-000000000001';
const PHONE = '+380671234567';
const TOKEN = 'secret-token';

const message: PhoneMessage = {
  reference: REFERENCE,
  phone: PHONE,
  text: 'Замовлення R1 готове',
  route: 'sms',
};

const ACCEPTED = {
  response_code: 801,
  response_status: 'SUCCESS_MESSAGE_SENT',
  response_result: [
    {
      phone: '380671234567',
      response_code: 0,
      message_id: 'f83f8868-5e46-c6cf-e4fb-615e5a293754',
      response_status: 'OK',
    },
  ],
};
const refused = (code: number, status = 'REFUSED') => ({
  response_code: code,
  response_status: status,
  response_result: null,
});
const recipientRefused = (code: number, top = 802) => ({
  response_code: top,
  response_status: 'SUCCESS_MESSAGE_PARTIAL_ACCEPTED',
  response_result: [
    { phone: '380671234567', response_code: code, message_id: null },
  ],
});
/** The stored answer to a `sequence_id` that was used before. */
const repeated = (stored: { response_result: unknown }) => ({
  ...stored,
  response_code: 507,
  response_status: 'FAILED_DUPLICATE_REQUEST',
});

/** A gateway whose requests are answered by `answers`, one after another. */
function setup(answers: unknown[], options: Partial<TurboSmsOptions> = {}) {
  const requests: Record<string, unknown>[] = [];
  const fetchMock = vi.fn((_url: string, init: RequestInit) => {
    requests.push(JSON.parse(init.body as string) as Record<string, unknown>);
    const answer = answers.shift();
    if (answer instanceof Error) return Promise.reject(answer);
    if (answer instanceof Response) return Promise.resolve(answer);
    return Promise.resolve(Response.json(answer));
  });
  const gateway = new TurboSmsGateway({
    token: TOKEN,
    smsSender: 'Flowers',
    viberSender: 'FlowersViber',
    fetch: fetchMock as unknown as typeof fetch,
    ...options,
  });
  return { gateway, requests, fetchMock };
}

const errorOf = async (promise: Promise<void>): Promise<Error> => {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected a rejection');
};

describe('TurboSmsGateway', () => {
  it('sends an SMS with the token in the header', async () => {
    const { gateway, requests, fetchMock } = setup([ACCEPTED]);
    await gateway.send(message);
    expect(requests).toEqual([
      {
        sequence_id: `${REFERENCE}:0`,
        recipients: ['380671234567'],
        sms: { sender: 'Flowers', text: message.text },
      },
    ]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.turbosms.ua/message/send.json');
    expect(init.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` });
  });

  it('keeps the request id within the 40 characters TurboSMS allows', async () => {
    const { gateway, requests } = setup([ACCEPTED]);
    await gateway.send(message);
    expect((requests[0]!.sequence_id as string).length).toBeLessThanOrEqual(40);
  });

  it('sends Viber with the SMS as its fallback', async () => {
    const { gateway, requests } = setup([ACCEPTED]);
    await gateway.send({ ...message, route: 'viber' });
    expect(requests[0]).toMatchObject({
      viber: { sender: 'FlowersViber', text: message.text, ttl: 120 },
      sms: { sender: 'Flowers', text: message.text },
    });
    expect(requests[0]!.viber).not.toHaveProperty('is_transactional');
  });

  it('marks Viber messages transactional when configured', async () => {
    const { gateway, requests } = setup([ACCEPTED], {
      viberTransactional: true,
    });
    await gateway.send({ ...message, route: 'viber' });
    expect(requests[0]!.viber).toMatchObject({ is_transactional: 1 });
  });

  describe('never sends twice', () => {
    it('repeats a lost request with the same id and takes the stored result', async () => {
      const { gateway, requests } = setup([
        new DOMException('timed out', 'TimeoutError'),
        repeated(ACCEPTED),
      ]);
      await expect(gateway.send(message)).rejects.toThrow(/unreachable/);
      await gateway.send(message);
      expect(requests.map((r) => r.sequence_id)).toEqual([
        `${REFERENCE}:0`,
        `${REFERENCE}:0`,
      ]);
    });

    it('uses the next id after a stored refusal', async () => {
      const { gateway, requests } = setup([
        repeated(refused(203)),
        repeated(recipientRefused(428)),
        ACCEPTED,
      ]);
      await gateway.send(message);
      expect(requests.map((r) => r.sequence_id)).toEqual([
        `${REFERENCE}:0`,
        `${REFERENCE}:1`,
        `${REFERENCE}:2`,
      ]);
    });

    it('finds a lost success behind stored refusals', async () => {
      const { gateway, fetchMock } = setup([
        repeated(refused(203)),
        repeated(ACCEPTED),
      ]);
      await gateway.send(message);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('stops when every id holds a refusal', async () => {
      const { gateway, fetchMock } = setup(
        Array.from({ length: 20 }, () => repeated(refused(203))),
      );
      const error = await errorOf(gateway.send(message));
      expect(error).not.toBeInstanceOf(PermanentNotificationError);
      expect(fetchMock).toHaveBeenCalledTimes(10);
    });
  });

  it.each([305, 404, 406, 412])(
    'gives up on refusal %i of the number or the text',
    async (code) => {
      for (const answer of [recipientRefused(code), refused(code)]) {
        const { gateway } = setup([answer]);
        await expect(gateway.send(message)).rejects.toBeInstanceOf(
          PermanentNotificationError,
        );
      }
    },
  );

  it('gives up on a stored refusal of the number', async () => {
    const { gateway, fetchMock } = setup([repeated(recipientRefused(404))]);
    await expect(gateway.send(message)).rejects.toBeInstanceOf(
      PermanentNotificationError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a wrong token', refused(105), 'TURBOSMS_105'],
    ['an empty balance', refused(203), 'TURBOSMS_203'],
    ['an inactive sender', refused(401), 'TURBOSMS_401'],
    ['a limit per number', recipientRefused(428), 'TURBOSMS_428'],
    ['a failure of TurboSMS', refused(9001), 'TURBOSMS_9001'],
    ['an unknown code', refused(777), 'TURBOSMS_777'],
    [
      'an accepted request without a result',
      refused(801, 'SUCCESS_MESSAGE_SENT'),
      'TURBOSMS_801',
    ],
    [
      'a page of a proxy',
      new Response('<html>Bad gateway</html>', { status: 502 }),
      'HTTP_502',
    ],
    [
      'a refused connection',
      new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }),
      'ECONNREFUSED',
    ],
  ])('retries after %s', async (_label, answer, code) => {
    const { gateway } = setup([answer]);
    const error = await errorOf(gateway.send(message));
    expect(error).not.toBeInstanceOf(PermanentNotificationError);
    expect((error as Error & { code: string }).code).toBe(code);
  });

  it('keeps the number and the token out of its errors', async () => {
    for (const answer of [
      refused(105),
      recipientRefused(404),
      new Error(`request to ${PHONE} with ${TOKEN} failed`),
    ]) {
      const { gateway } = setup([answer]);
      const error = await errorOf(gateway.send(message));
      const text = `${error.name} ${error.message} ${JSON.stringify(error)}`;
      expect(text).not.toContain('671234567');
      expect(text).not.toContain(TOKEN);
      expect(error.cause).toBeUndefined();
    }
  });
});
