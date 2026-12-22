import { FakePhoneGateway } from './fake-phone.gateway.js';
import {
  type OutgoingMessage,
  PermanentNotificationError,
} from './notification-channel.js';
import { PhoneChannel } from './phone.channel.js';

const message: OutgoingMessage = {
  notificationId: 'n1',
  to: '+380671234567',
  subject: 'Order R1 is ready',
  text: 'The long text',
  html: '<p>The long text</p>',
  shortText: 'Order R1 is ready.',
};

describe('PhoneChannel', () => {
  it.each(['sms', 'viber'] as const)(
    'hands the short text to the gateway over %s',
    async (route) => {
      const send = vi.fn().mockResolvedValue(undefined);
      const channel = new PhoneChannel(route, { send });
      expect(channel).toMatchObject({ name: route, address: 'phone' });
      await channel.send(message);
      expect(send).toHaveBeenCalledWith({
        reference: 'n1',
        phone: '+380671234567',
        text: 'Order R1 is ready.',
        route,
      });
    },
  );

  it('refuses a message without a short text for good', async () => {
    const send = vi.fn();
    await expect(
      new PhoneChannel('sms', { send }).send({
        ...message,
        shortText: undefined,
      }),
    ).rejects.toBeInstanceOf(PermanentNotificationError);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('FakePhoneGateway', () => {
  it('turns the message into an email that Mailpit shows', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    await new PhoneChannel('viber', new FakePhoneGateway({ send })).send(
      message,
    );
    expect(send).toHaveBeenCalledWith({
      notificationId: 'n1',
      to: '380671234567@phone.invalid',
      subject: 'Viber +380671234567',
      text: 'Order R1 is ready.',
    });
  });
});
