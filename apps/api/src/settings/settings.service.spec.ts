import { BadRequestException, ConflictException } from '@nestjs/common';
import type { AppConfigService } from '../config/app-config.module.js';
import type { Database } from '../database/database.module.js';
import { MoneySourceRegistry } from './money-source.registry.js';
import type { Settings } from './settings.schema.js';
import { resolveDefaultLocale, SettingsService } from './settings.service.js';

const ROW: Settings = {
  id: 'id',
  singleton: true,
  currency: 'UAH',
  country: 'UA',
  timeZone: 'Europe/Kyiv',
  defaultLocale: null,
  cashRoundingStep: null,
  posDiscountLimitPercent: 10,
  configuredAt: null,
  updatedAt: new Date(0),
  updatedBy: null,
};

function build(hasMoney: boolean) {
  const set = vi.fn(() => ({ where: vi.fn() }));
  const tx = {
    select: () => ({
      from: () => ({
        for: () => ({ limit: () => Promise.resolve([ROW]) }),
        limit: () => Promise.resolve([ROW]),
      }),
    }),
    update: () => ({ set }),
  };
  const db = {
    select: tx.select,
    transaction: (fn: (t: typeof tx) => Promise<void>) => fn(tx),
  } as unknown as Database;
  const config = {
    get: () => ['en', 'uk', 'pt-BR'],
  } as unknown as AppConfigService;
  const registry = new MoneySourceRegistry();
  registry.register('test', () => Promise.resolve(hasMoney));
  return { service: new SettingsService(db, config, registry), set };
}

describe('resolveDefaultLocale', () => {
  const locales = ['en', 'uk', 'pt-BR'];

  it('keeps null', () => {
    expect(resolveDefaultLocale(null, locales)).toBeNull();
  });

  it('stores the spelling of LOCALES', () => {
    expect(resolveDefaultLocale('PT-br', locales)).toBe('pt-BR');
  });

  it('rejects a locale that is not deployed', () => {
    expect(() => resolveDefaultLocale('de', locales)).toThrow(
      BadRequestException,
    );
  });
});

describe('SettingsService.update', () => {
  it('locks a different currency once money exists', async () => {
    const { service, set } = build(true);
    await expect(service.update({ currency: 'GBP' }, 'u')).rejects.toThrow(
      ConflictException,
    );
    expect(set).not.toHaveBeenCalled();
  });

  it('carries the currency_locked code', async () => {
    const { service } = build(true);
    await expect(
      service.update({ currency: 'GBP' }, 'u'),
    ).rejects.toMatchObject({ response: { code: 'currency_locked' } });
  });

  it('allows the same currency and other fields when locked', async () => {
    const { service, set } = build(true);
    await service.update({ currency: 'UAH', country: 'GB' }, 'u');
    expect(set).toHaveBeenCalledOnce();
  });

  it('allows a currency change on an empty money state', async () => {
    const { service, set } = build(false);
    await service.update({ currency: 'GBP' }, 'u');
    expect(set).toHaveBeenCalledOnce();
  });
});
