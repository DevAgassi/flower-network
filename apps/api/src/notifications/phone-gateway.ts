/** How a phone message travels: SMS, or Viber with an SMS when Viber fails. */
export type PhoneRoute = 'sms' | 'viber';

export interface PhoneMessage {
  /**
   * Stable reference of the message (the notification id). A gateway uses it
   * to not send twice when an earlier answer was lost.
   */
  reference: string;
  /** E.164 number, `+380671234567`. */
  phone: string;
  text: string;
  route: PhoneRoute;
}

/**
 * The seam to an SMS / Viber provider (NTF-03), chosen by `SMS_PROVIDER`.
 */
export interface PhoneGateway {
  /**
   * Hands the message to the provider. Throws `PermanentNotificationError`
   * when retrying cannot help (number refused, text refused); any other error
   * is retried. No error message holds the phone number or the token.
   */
  send(message: PhoneMessage): Promise<void>;
}
