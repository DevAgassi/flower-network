import { ForbiddenException, Logger } from '@nestjs/common';
import { Registry } from '@prometheus-io/client';
import type { CaptchaProvider } from './captcha-provider.js';
import { Captcha, CaptchaMetrics } from './captcha.service.js';

function create(verify: CaptchaProvider['verify'] | null) {
  const metrics = new CaptchaMetrics(new Registry());
  const provider: CaptchaProvider | null = verify && {
    name: 'turnstile',
    siteKey: 'site-key',
    verify,
  };
  const counts = async () =>
    Object.fromEntries(
      (await metrics.checks.get()).values.map((v) => [
        v.labels.result,
        v.value,
      ]),
    );
  return { captcha: new Captcha(provider, metrics), counts };
}

describe('Captcha', () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(Logger.prototype, 'error').mockReturnValue(undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('asks for nothing when it is off', async () => {
    const { captcha, counts } = create(null);
    expect(captcha.widget()).toEqual({ provider: 'none', siteKey: null });
    await expect(captcha.assertHuman(undefined)).resolves.toBeUndefined();
    expect(await counts()).toEqual({});
  });

  it('lets a passed token through', async () => {
    const { captcha, counts } = create(async () => 'passed');
    expect(captcha.widget()).toEqual({
      provider: 'turnstile',
      siteKey: 'site-key',
    });
    await expect(captcha.assertHuman('token')).resolves.toBeUndefined();
    expect(await counts()).toEqual({ passed: 1 });
  });

  it('refuses a rejected token', async () => {
    const { captcha, counts } = create(async () => 'rejected');
    await expect(captcha.assertHuman('token')).rejects.toThrow(
      ForbiddenException,
    );
    expect(await counts()).toEqual({ rejected: 1 });
  });

  it('refuses a missing token without asking the service', async () => {
    const verify = vi.fn<CaptchaProvider['verify']>();
    const { captcha, counts } = create(verify);
    await expect(captcha.assertHuman(undefined)).rejects.toThrow(
      ForbiddenException,
    );
    expect(verify).not.toHaveBeenCalled();
    expect(await counts()).toEqual({ rejected: 1 });
  });

  it('lets requests through while the service fails, logging once a minute', async () => {
    vi.useFakeTimers();
    const { captcha, counts } = create(async () => {
      throw new Error('Turnstile is unreachable: ECONNREFUSED');
    });
    await captcha.assertHuman('token');
    await captcha.assertHuman('token');
    expect(await counts()).toEqual({ unavailable: 2 });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('ECONNREFUSED'),
    );

    vi.advanceTimersByTime(60_000);
    await captcha.assertHuman('token');
    expect(logged).toHaveBeenCalledTimes(2);
  });
});
