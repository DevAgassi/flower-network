import type { NotificationChannel } from './notification-channel.js';
import type { PhoneGateway, PhoneMessage } from './phone-gateway.js';

/** Domain of the mailboxes that stand for phones; `.invalid` never resolves. */
const PHONE_MAIL_DOMAIN = 'phone.invalid';

/**
 * Development gateway (`SMS_PROVIDER=fake`, refused in production): the
 * message becomes an email to `<digits>@phone.invalid`, so Mailpit shows it.
 */
export class FakePhoneGateway implements PhoneGateway {
  constructor(private readonly mail: Pick<NotificationChannel, 'send'>) {}

  async send(message: PhoneMessage): Promise<void> {
    await this.mail.send({
      notificationId: message.reference,
      to: `${message.phone.replace(/\D/g, '')}@${PHONE_MAIL_DOMAIN}`,
      subject: `${message.route === 'viber' ? 'Viber' : 'SMS'} ${message.phone}`,
      text: message.text,
    });
  }
}
