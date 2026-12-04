import {
  classifyMailError,
  describeMailError,
  sanitizeMailError,
  EmailChannel,
} from './email.channel.js';
import { PermanentNotificationError } from './notification-channel.js';

const message = {
  notificationId: '0190a1b2-0000-7000-8000-000000000001',
  to: 'olena@example.com',
  subject: 'Subject ✿',
  text: 'Plain part',
  html: '<p>Html part</p>',
};

describe('classifyMailError', () => {
  it.each([
    [{ responseCode: 421 }, 'transient'],
    [{ responseCode: 451 }, 'transient'],
    [{ code: 'ECONNREFUSED' }, 'transient'],
    [{ code: 'ETIMEDOUT' }, 'transient'],
    [{ code: 'ESOCKET' }, 'transient'],
    [{ responseCode: 550 }, 'permanent'],
    [{ responseCode: 553 }, 'permanent'],
    [{ code: 'EAUTH', responseCode: 535 }, 'transient'],
    [{ code: 'EAUTH' }, 'transient'],
    [{ responseCode: 530 }, 'transient'],
    [{ responseCode: 535 }, 'transient'],
    [{ code: 'EENVELOPE' }, 'permanent'],
    [{ code: 'EMESSAGE' }, 'permanent'],
    [new Error('boom'), 'transient'],
    ['text', 'transient'],
    [null, 'transient'],
  ])('%j is %s', (err, expected) => {
    expect(classifyMailError(err)).toBe(expected);
  });
});

describe('describeMailError', () => {
  it('names the code and response, truncated', () => {
    const err = Object.assign(new Error('x'.repeat(1000)), {
      code: 'EENVELOPE',
      responseCode: 550,
    });
    const text = describeMailError(err);
    expect(text.startsWith('EENVELOPE 550 x')).toBe(true);
    expect(text.length).toBe(500);
  });
});

describe('EmailChannel', () => {
  it('builds a multipart message with text and html parts', async () => {
    const channel = new EmailChannel({
      transport: { streamTransport: true, buffer: true },
      from: 'Flower Network <no-reply@localhost>',
    });
    const sent = (
      channel as unknown as {
        transporter: { sendMail(o: object): Promise<{ message: Buffer }> };
      }
    ).transporter;
    const spy = vi.spyOn(sent, 'sendMail');
    await channel.send(message);
    const result = await spy.mock.results[0]!.value;
    const raw = result.message.toString();
    expect(raw).toContain('From: Flower Network <no-reply@localhost>');
    expect(raw).toContain('To: olena@example.com');
    expect(raw).toContain('multipart/alternative');
    expect(raw).toContain('text/plain');
    expect(raw).toContain('text/html');
    expect(raw).toContain('Plain part');
    expect(raw).toContain('<p>Html part</p>');
    expect(raw).toContain(`<${message.notificationId}@flower-network>`);
  });

  it('turns a 5xx answer into a PermanentNotificationError and rethrows others', async () => {
    const channel = new EmailChannel({
      transport: { streamTransport: true },
      from: 'a@example.com',
    });
    const transporter = (
      channel as unknown as { transporter: { sendMail: unknown } }
    ).transporter;
    transporter.sendMail = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('mailbox unavailable'), { responseCode: 550 }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('try later'), { responseCode: 451 }),
      );
    await expect(channel.send(message)).rejects.toBeInstanceOf(
      PermanentNotificationError,
    );
    const transient = await channel.send(message).catch((e: unknown) => e);
    expect(transient).not.toBeInstanceOf(PermanentNotificationError);
    expect((transient as Error).message).toBe('try later');
  });
});

describe('sanitizeMailError', () => {
  it('keeps the class, code and status, never the message', () => {
    const err = Object.assign(
      new Error('550 <olena@example.com>: user unknown'),
      { code: 'EENVELOPE', responseCode: 550 },
    );
    const clean = sanitizeMailError(err);
    expect(clean.message).toBe('Delivery failed (Error EENVELOPE 550)');
    expect(clean.message).not.toContain('olena');
    expect(sanitizeMailError('x').message).toBe('Delivery failed (Error)');
  });
});
