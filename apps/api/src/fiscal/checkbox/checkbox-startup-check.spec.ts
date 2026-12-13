import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../../config/app-config.module.js';
import type { LocationsService } from '../../locations/locations.service.js';
import type { SettingsService } from '../../settings/settings.service.js';
import { CheckboxStartupCheck } from './checkbox-startup-check.js';

const WITH = '0193f1a0-0000-7000-8000-0000000000aa';
const WITHOUT = '0193f1a0-0000-7000-8000-0000000000bb';

function setup(options: {
  provider?: string;
  currency?: string;
  stores?: { id: string; name: string }[];
}) {
  const env: Record<string, unknown> = {
    FISCAL_PROVIDER: options.provider ?? 'checkbox',
    CHECKBOX_REGISTERS: {
      online: { licenseKey: 'k', pinCode: 'p' },
      [WITH]: { licenseKey: 'k', pinCode: 'p' },
    },
  };
  const read = vi.fn(async () => ({ currency: options.currency ?? 'UAH' }));
  const activeStoreNames = vi.fn(async () => options.stores ?? []);
  const check = new CheckboxStartupCheck(
    { get: (key: string) => env[key] } as unknown as AppConfigService,
    { read } as unknown as SettingsService,
    { activeStoreNames } as unknown as LocationsService,
  );
  return { check, read, activeStoreNames };
}

describe('CheckboxStartupCheck', () => {
  afterEach(() => vi.restoreAllMocks());

  it('does nothing for another provider', async () => {
    const { check, read, activeStoreNames } = setup({
      provider: 'none',
      currency: 'EUR',
    });
    await check.onApplicationBootstrap();
    expect(read).not.toHaveBeenCalled();
    expect(activeStoreNames).not.toHaveBeenCalled();
  });

  it('stops the app when the network currency is not UAH', async () => {
    const { check } = setup({ currency: 'EUR' });
    await expect(check.onApplicationBootstrap()).rejects.toThrow(
      'FISCAL_PROVIDER=checkbox registers UAH only; the network currency is EUR',
    );
  });

  it('warns once, naming the active stores without a register', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { check } = setup({
      stores: [
        { id: WITH, name: 'Centre' },
        { id: WITHOUT, name: 'Suburb' },
      ],
    });
    await check.onApplicationBootstrap();
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain(`Suburb (${WITHOUT})`);
    expect(message).not.toContain('Centre');
  });

  it('stays quiet when every active store has a register', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { check } = setup({ stores: [{ id: WITH, name: 'Centre' }] });
    await check.onApplicationBootstrap();
    expect(warn).not.toHaveBeenCalled();
  });
});
