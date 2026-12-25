import { exactLocale } from '@flower/i18n';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import {
  type AuthenticatedUser,
  toAuthenticatedUser,
} from './authenticated-user.js';
import type { ChangePasswordRequest } from './identity.contract.js';
import type { User } from './identity.schema.js';
import { LoginLimiter } from './login-limiter.js';
import { verifyAgainstDummy, verifyPassword } from './password.js';
import { SessionStore } from './session.store.js';
import { normalizeEmail, UsersService } from './users.service.js';

export interface LoginResult {
  token: string;
  expiresAt: Date;
  user: AuthenticatedUser;
}

const INVALID_CREDENTIALS = 'Invalid email or password';

/** Code of the 403 that `changePassword` answers for a wrong current password. */
export const WRONG_PASSWORD = 'wrong_password';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionStore,
    private readonly limiter: LoginLimiter,
    private readonly config: AppConfigService,
  ) {}

  async login(
    email: string,
    password: string,
    ip: string,
  ): Promise<LoginResult> {
    return this.startCheckedSession(await this.verify(email, password, ip));
  }

  /** `startSession` for a user whose password in `user` was just proven. */
  private async startCheckedSession(user: User): Promise<LoginResult> {
    const result = await this.startSession(user);
    // The password may have been replaced while the old one was checked: that
    // change ended the sessions it saw, and this one was not there yet.
    if (!(await this.users.hasPasswordHash(user.id, user.passwordHash))) {
      await this.sessions.revoke(result.token);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    return result;
  }

  /**
   * The signed-in user replaces their own password. The current one is checked
   * with the attempt limits of `login`, so a stolen session cannot be used to
   * guess it. Every session of the user ends; the answer is a new one.
   */
  async changePassword(
    user: AuthenticatedUser,
    input: ChangePasswordRequest,
    ip: string,
  ): Promise<LoginResult> {
    const verified = await this.checkPassword(
      user.email,
      input.currentPassword,
      ip,
    );
    // Also refused when an administrator has reset the password meanwhile.
    const changed =
      verified &&
      (await this.users.replacePassword(verified, input.newPassword));
    if (!changed) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: WRONG_PASSWORD,
        message: 'The current password is wrong',
      });
    }
    this.logger.log(`Staff member ${user.id} changed their password`);
    return this.startCheckedSession(changed);
  }

  /**
   * Proves who a colleague is on someone else's screen (POS-06, a manager
   * approves a discount): the same check and attempt limits as `login`, but
   * no session is opened.
   */
  async identify(
    email: string,
    password: string,
    ip: string,
  ): Promise<AuthenticatedUser> {
    const user = await this.verify(email, password, ip);
    const member = await this.users.findMember(user.id);
    return toAuthenticatedUser(user, member?.locationIds ?? []);
  }

  /**
   * Unknown email, wrong password and disabled user all fail the same way
   * and take the same time, so a caller cannot tell which emails exist.
   */
  private async verify(
    email: string,
    password: string,
    ip: string,
  ): Promise<User> {
    const user = await this.checkPassword(email, password, ip);
    if (!user) throw new UnauthorizedException(INVALID_CREDENTIALS);
    return user;
  }

  /** The active user with this email and password; undefined when there is none. */
  private async checkPassword(
    email: string,
    password: string,
    ip: string,
  ): Promise<User | undefined> {
    const normalized = normalizeEmail(email);
    await this.limiter.begin(normalized, ip);

    let user: User | undefined;
    let valid: boolean;
    try {
      user = await this.users.findByEmail(normalized);
      valid =
        user && user.status === 'active'
          ? await verifyPassword(password, user.passwordHash)
          : await verifyAgainstDummy(password);
    } catch (error) {
      // An outage of the database is not a wrong password.
      await this.limiter.cancel(normalized, ip);
      throw error;
    }
    if (!user || !valid) return undefined;

    await this.limiter.succeed(normalized, ip);
    return user;
  }

  /** Signs in a user whose identity the caller has already proven. */
  async startSession(user: User): Promise<LoginResult> {
    const session = await this.sessions.create(user.id);
    await this.users.recordLogin(user.id);
    const member = await this.users.findMember(user.id);
    return {
      ...session,
      user: toAuthenticatedUser(user, member?.locationIds ?? []),
    };
  }

  /**
   * Sets or clears the user's own UI language. The value must be one of the
   * configured locales (case-insensitive, no base-language matching); it is
   * stored as written in LOCALES.
   */
  async updateLocale(
    user: AuthenticatedUser,
    locale: string | null,
  ): Promise<AuthenticatedUser> {
    let stored: string | null = null;
    if (locale !== null) {
      stored =
        exactLocale(locale, this.config.get('LOCALES', { infer: true })) ??
        null;
      if (stored === null) {
        throw new BadRequestException(
          `Unsupported locale; supported: ${this.config.get('LOCALES', { infer: true }).join(', ')}`,
        );
      }
    }
    await this.users.setLocale(user.id, stored);
    return { ...user, locale: stored };
  }

  async logout(token: string): Promise<void> {
    await this.sessions.revoke(token);
  }
}
