import { exactLocale } from '@flower/i18n';
import {
  BadRequestException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Captcha } from '../captcha/captcha.service.js';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { Notifications } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { CustomerAuthLimiter } from './customer-auth-limiter.js';
import { CustomerLinks, LINK_TTL_SECONDS } from './customer-links.js';
import { CustomerSessionStore } from './customer-session.store.js';
import { CustomersService } from './customers.service.js';
import type { RequestLinkBody } from './customers.contract.js';
import type { CustomerRow } from './customers.schema.js';

/** Emails are stored and compared lowercased. */
export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();

/**
 * The passwordless sign-in (IAM-03): a one-time link by email, then a session. The
 * first successful sign-in creates the account.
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

  /**
   * Sends a new sign-in link; earlier links stay valid. Answers the same
   * whether the account exists. `400` for an unsupported locale; `403` when
   * the captcha is on and the token does not pass; `429` over the per-email
   * limit.
   */
  async requestLink({
    email: rawEmail,
    locale: localeTag,
    returnTo,
    captchaToken,
  }: RequestLinkBody): Promise<void> {
    const email = normalizeEmail(rawEmail);
    let requested: string | undefined;
    if (localeTag !== undefined) {
      requested = exactLocale(
        localeTag,
        this.config.get('LOCALES', { infer: true }),
      );
      if (!requested) throw new BadRequestException('Unsupported locale');
    }
    // Before the per-email limit: a script without a valid token must not use
    // up the links of someone else's email.
    await this.captcha.assertHuman(captchaToken);
    await this.limiter.consumeSend(email);

    const token = await this.links.create(email, returnTo);
    await this.db.transaction(async (tx) => {
      const locale =
        requested ??
        (await this.settings.read(tx)).defaultLocale ??
        this.config.get('DEFAULT_LOCALE', { infer: true });
      const base = this.config.get('STOREFRONT_URL', { infer: true });
      await this.notifications.enqueue(tx, {
        template: 'customer.sign_in_link',
        recipient: email,
        locale,
        variables: {
          url: `${base}/${locale}/account/sign-in/confirm#${token}`,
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
    const customer = await this.customers.signIn(link.email);
    const session = await this.sessions.create(customer.id);
    return { ...session, customer, returnTo: link.returnTo };
  }

  async logout(token: string): Promise<void> {
    await this.sessions.revoke(token);
  }
}
