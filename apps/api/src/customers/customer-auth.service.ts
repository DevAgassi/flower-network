import { exactLocale } from '@flower/i18n';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Captcha } from '../captcha/captcha.service.js';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { Notifications } from '../notifications/notifications.service.js';
import { toDomesticMobileNumber } from '../notifications/phone-number.js';
import { SettingsService } from '../settings/settings.service.js';
import { CustomerAuthLimiter } from './customer-auth-limiter.js';
import {
  type CustomerLogin,
  CustomerLinks,
  LINK_TTL_SECONDS,
} from './customer-links.js';
import { CustomerSessionStore } from './customer-session.store.js';
import { CustomersService } from './customers.service.js';
import type {
  RequestLinkBody,
  RequestPhoneLinkBody,
  SignInMethod,
} from './customers.contract.js';
import type { CustomerRow } from './customers.schema.js';

/** Emails are stored and compared lowercased. */
export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();

/** Page of the storefront a link opens; a phone message is billed by length. */
const CONFIRM_PATHS = { email: 'account/sign-in/confirm', phone: 's' } as const;

/**
 * The passwordless sign-in: a one-time link by email (IAM-03) or to a phone
 * (IAM-05), then a session. The first successful sign-in creates the account.
 */
@Injectable()
export class CustomerAuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly captcha: Captcha,
    private readonly links: CustomerLinks,
    private readonly limiter: CustomerAuthLimiter,
    private readonly sessions: CustomerSessionStore,
    private readonly customers: CustomersService,
    private readonly notifications: Notifications,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
  ) {}

  /** The ways to sign in that a message can reach now, for the form. */
  methods(): SignInMethod[] {
    return (['email', 'phone'] as const).filter((method) =>
      this.notifications.reaches(method),
    );
  }

  /**
   * Emails a new sign-in link; earlier links stay valid. Answers the same
   * whether the account exists. `400` for an unsupported locale; `409` when
   * emails are off; `403` when the captcha is on and the token does not pass;
   * `429` over the per-email limit.
   */
  async requestLink(body: RequestLinkBody): Promise<void> {
    this.assertMethod('email');
    const locale = this.supportedLocale(body.locale);
    // Before the per-email limit: a script without a valid token must not use
    // up the links of someone else's email.
    await this.captcha.assertHuman(body.captchaToken);
    await this.send(
      { email: normalizeEmail(body.email) },
      locale,
      body.returnTo,
    );
  }

  /**
   * Like `requestLink`, by SMS or Viber. Also `400` for a number that is not
   * a mobile one of the network's country, and `429` over the limit of the
   * number or of the whole network.
   */
  async requestPhoneLink(body: RequestPhoneLinkBody): Promise<void> {
    this.assertMethod('phone');
    const locale = this.supportedLocale(body.locale);
    const { country } = await this.settings.read();
    const phone = toDomesticMobileNumber(body.phone, country);
    if (!phone) {
      throw new BadRequestException(`Not a mobile number of ${country}`);
    }
    await this.captcha.assertHuman(body.captchaToken);
    await this.limiter.consumePhoneBudget(phone);
    await this.send({ phone }, locale, body.returnTo);
  }

  private assertMethod(method: SignInMethod): void {
    if (!this.notifications.reaches(method)) {
      throw new ConflictException(`Sign-in by ${method} is not available`);
    }
  }

  private supportedLocale(tag: string | undefined): string | undefined {
    if (tag === undefined) return undefined;
    const exact = exactLocale(tag, this.config.get('LOCALES', { infer: true }));
    if (!exact) throw new BadRequestException('Unsupported locale');
    return exact;
  }

  /** Counts the link in the limit of the login, stores it and queues the message. */
  private async send(
    login: CustomerLogin,
    requestedLocale: string | undefined,
    returnTo: string | undefined,
  ): Promise<void> {
    const ttlSeconds = await this.limiter.consumeSend(login);
    const token = await this.links.create(login, { returnTo, ttlSeconds });
    const path = CONFIRM_PATHS['email' in login ? 'email' : 'phone'];
    await this.db.transaction(async (tx) => {
      const locale =
        requestedLocale ??
        (await this.settings.read(tx)).defaultLocale ??
        this.config.get('DEFAULT_LOCALE', { infer: true });
      const base = this.config.get('STOREFRONT_URL', { infer: true });
      await this.notifications.enqueue(tx, {
        template: 'customer.sign_in_link',
        to: login,
        locale,
        variables: {
          url: `${base}/${locale}/${path}#${token}`,
          minutes: LINK_TTL_SECONDS / 60,
        },
      });
    });
  }

  /** `401` for an unknown, used or expired link, always the same. */
  async verify(token: string): Promise<{
    token: string;
    expiresAt: Date;
    customer: CustomerRow;
    returnTo?: string;
  }> {
    const link = await this.links.consume(token);
    if (!link) throw new UnauthorizedException('Invalid or expired link');
    const customer = await this.customers.signIn(link);
    const session = await this.sessions.create(customer.id);
    return { ...session, customer, returnTo: link.returnTo };
  }

  async logout(token: string): Promise<void> {
    await this.sessions.revoke(token);
  }
}
