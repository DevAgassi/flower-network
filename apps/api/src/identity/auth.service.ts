import { exactLocale } from '@flower/i18n';
import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import {
  type AuthenticatedUser,
  toAuthenticatedUser,
} from './authenticated-user.js';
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

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionStore,
    private readonly limiter: LoginLimiter,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Unknown email, wrong password and disabled user all fail the same way
   * and take the same time, so a caller cannot tell which emails exist.
   */
  async login(
    email: string,
    password: string,
    ip: string,
  ): Promise<LoginResult> {
    const normalized = normalizeEmail(email);
    await this.limiter.assertAllowed(normalized, ip);

    const user = await this.users.findByEmail(normalized);
    const valid =
      user && user.status === 'active'
        ? await verifyPassword(password, user.passwordHash)
        : await verifyAgainstDummy(password);
    if (!user || !valid) {
      await this.limiter.recordFailure(normalized, ip);
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.limiter.reset(normalized);
    return this.startSession(user);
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
