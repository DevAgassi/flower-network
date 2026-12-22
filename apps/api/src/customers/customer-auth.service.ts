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
  LinkPurpose,
  RequestLinkBody,
  RequestPhoneLinkBody,
  SignInMethod,
} from './customers.contract.js';
import type { CustomerRow } from './customers.schema.js';
import {
  assertRecentSignIn,
  type CustomerSessionRef,
} from './recent-sign-in.js';

/** Emails are stored and compared lowercased. */
export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();

/** Page of the storefront a link opens; a phone message is billed by length. */
const CONFIRM_PATHS = {
  sign_in: { email: 'account/sign-in/confirm', phone: 's' },
  contact: { email: 'account/contact/confirm', phone: 'a' },
} as const satisfies Record<LinkPurpose, Record<SignInMethod, string>>;

/**
 * The message of a link. Whatever its purpose, a link proves its contact,
 * signs in at `verify` and counts in the same limits (IAM-09).
 */
const LINK_TEMPLATES = {
  sign_in: 'customer.sign_in_link',
  contact: 'customer.contact_link',
} as const satisfies Record<LinkPurpose, string>;

/** Each retry means that the contact moved to another account meanwhile. */
const MAX_SIGN_IN_ATTEMPTS = 3;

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
   * `429` over the per-email limit. The purpose `contact` needs the session of
   * the account that gets the contact.
   */
  async requestLink(
    body: RequestLinkBody,
    session?: CustomerSessionRef,
  ): Promise<void> {
    this.assertMethod('email');
    const addTo = await this.accountToExtend(body.purpose, session);
    const locale = this.supportedLocale(body.locale);
    // Before the per-email limit: a script without a valid token must not use
    // up the links of someone else's email.
    await this.captcha.assertHuman(body.captchaToken);
    const login = { email: normalizeEmail(body.email) };
    await this.send(login, locale, { ...body, addTo });
  }

  /**
   * Like `requestLink`, by SMS or Viber. Also `400` for a number that is not
   * a mobile one of the network's country, and `429` over the limit of the
   * number or of the whole network.
   */
  async requestPhoneLink(
    body: RequestPhoneLinkBody,
    session?: CustomerSessionRef,
  ): Promise<void> {
    this.assertMethod('phone');
    const addTo = await this.accountToExtend(body.purpose, session);
    const locale = this.supportedLocale(body.locale);
    const { country } = await this.settings.read();
    const phone = toDomesticMobileNumber(body.phone, country);
    if (!phone) {
      throw new BadRequestException(`Not a mobile number of ${country}`);
    }
    await this.captcha.assertHuman(body.captchaToken);
    await this.limiter.consumePhoneBudget(phone);
    await this.send({ phone }, locale, { ...body, addTo });
  }

  /**
   * The account that a `contact` link extends. It asks for the link itself,
   * and `CustomerContacts.add` accepts the link from no other account.
   */
  private async accountToExtend(
    purpose: LinkPurpose | undefined,
    session: CustomerSessionRef | undefined,
  ): Promise<string | undefined> {
    if (purpose !== 'contact') return undefined;
    if (!session) throw new UnauthorizedException('Sign in required');
    await assertRecentSignIn(this.sessions, session);
    return session.customerId;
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
    {
      returnTo,
      purpose = 'sign_in',
      addTo,
    }: { returnTo?: string; purpose?: LinkPurpose; addTo?: string },
  ): Promise<void> {
    const ttlSeconds = await this.limiter.consumeSend(login);
    const token = await this.links.create(login, {
      returnTo,
      addTo,
      ttlSeconds,
    });
    const path = CONFIRM_PATHS[purpose]['email' in login ? 'email' : 'phone'];
    await this.db.transaction(async (tx) => {
      const locale =
        requestedLocale ??
        (await this.settings.read(tx)).defaultLocale ??
        this.config.get('DEFAULT_LOCALE', { infer: true });
      const base = this.config.get('STOREFRONT_URL', { infer: true });
      await this.notifications.enqueue(tx, {
        template: LINK_TEMPLATES[purpose],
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
    for (let attempt = 0; attempt < MAX_SIGN_IN_ATTEMPTS; attempt++) {
      const customer = await this.customers.signIn(link);
      const session = await this.sessions.create(
        customer.id,
        'email' in link ? 'email' : 'phone',
      );
      // Removing a contact ends the other sessions after its commit. A session
      // created later is not among them, but then this read sees the removal.
      if (await this.customers.hasLogin(customer.id, link)) {
        return { ...session, customer, returnTo: link.returnTo };
      }
      await this.sessions.revoke(session.token);
    }
    throw new UnauthorizedException('Invalid or expired link');
  }

  async logout(token: string): Promise<void> {
    await this.sessions.revoke(token);
  }
}
