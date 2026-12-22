import {
  type NotificationChannel,
  type OutgoingMessage,
  PermanentNotificationError,
} from './notification-channel.js';
import type { PhoneGateway, PhoneRoute } from './phone-gateway.js';

/** The `sms` and `viber` channels (NTF-03): the short text over a gateway. */
export class PhoneChannel implements NotificationChannel {
  readonly address = 'phone';

  constructor(
    readonly name: PhoneRoute,
    private readonly gateway: PhoneGateway,
  ) {}

  async send(message: OutgoingMessage): Promise<void> {
    if (!message.shortText) {
      throw new PermanentNotificationError(
        'The template has no text for a phone message',
      );
    }
    await this.gateway.send({
      reference: message.notificationId,
      phone: message.to,
      text: message.shortText,
      route: this.name,
    });
  }
}
