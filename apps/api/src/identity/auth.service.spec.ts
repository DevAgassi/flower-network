import { BadRequestException } from '@nestjs/common';
import type { AppConfigService } from '../config/app-config.module.js';
import { AuthService } from './auth.service.js';
import type { AuthenticatedUser } from './authenticated-user.js';
import type { LoginLimiter } from './login-limiter.js';
import type { SessionStore } from './session.store.js';
import type { UsersService } from './users.service.js';

const user = { id: 'user-id', locale: null } as AuthenticatedUser;

describe('AuthService.updateLocale', () => {
  const users = { setLocale: vi.fn() };
  const config = { get: vi.fn(() => ['en', 'uk', 'pt-BR']) };
  const service = new AuthService(
    users as unknown as UsersService,
    {} as SessionStore,
    {} as LoginLimiter,
    config as unknown as AppConfigService,
  );

  beforeEach(() => users.setLocale.mockReset());

  it('stores the locale as written in LOCALES, ignoring case', async () => {
    const updated = await service.updateLocale(user, 'PT-br');
    expect(updated.locale).toBe('pt-BR');
    expect(users.setLocale).toHaveBeenCalledWith('user-id', 'pt-BR');
  });

  it('clears the locale with null', async () => {
    const updated = await service.updateLocale({ ...user, locale: 'uk' }, null);
    expect(updated.locale).toBeNull();
    expect(users.setLocale).toHaveBeenCalledWith('user-id', null);
  });

  it.each(['pl', 'uk-UA', 'pt', 'not a tag', ''])(
    'rejects %j (no base-language matching)',
    async (locale) => {
      await expect(service.updateLocale(user, locale)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(users.setLocale).not.toHaveBeenCalled();
    },
  );
});
