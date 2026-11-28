import {
  DEVELOPMENT_DATABASE_URL,
  DEVELOPMENT_OTLP_ENDPOINT,
  DEVELOPMENT_REDIS_URL,
  parseEnv,
} from './env.schema.js';

describe('parseEnv', () => {
  it('applies development defaults', () => {
    expect(parseEnv({})).toEqual({
      NODE_ENV: 'development',
      PORT: 3001,
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      DATABASE_POOL_MAX: 10,
      OUTBOX_RELAY: 'on',
      LOG_LEVEL: 'info',
      OTEL_EXPORTER_OTLP_ENDPOINT: DEVELOPMENT_OTLP_ENDPOINT,
      METRICS_PORT: 9464,
      LOCALES: ['en', 'uk'],
      DEFAULT_LOCALE: 'en',
      TRUST_PROXY: ['loopback'],
    });
  });

  it('turns tracing off and logs silently outside development by default', () => {
    expect(parseEnv({ NODE_ENV: 'test' })).toMatchObject({
      LOG_LEVEL: 'silent',
      OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
    });
    expect(
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: DEVELOPMENT_DATABASE_URL,
        REDIS_URL: DEVELOPMENT_REDIS_URL,
      }),
    ).toMatchObject({
      LOG_LEVEL: 'info',
      OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
    });
  });

  it('coerces numbers and keeps given values', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      DATABASE_URL: 'postgresql://app:secret@db:5432/flower',
      REDIS_URL: 'rediss://cache:6380',
      DATABASE_POOL_MAX: '25',
      OUTBOX_RELAY: 'off',
      LOG_LEVEL: 'debug',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318',
      METRICS_PORT: '9100',
      LOCALES: 'uk,pl',
      DEFAULT_LOCALE: 'UK',
      UNRELATED: 'ignored',
    });
    expect(env).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
      DATABASE_URL: 'postgresql://app:secret@db:5432/flower',
      REDIS_URL: 'rediss://cache:6380',
      DATABASE_POOL_MAX: 25,
      OUTBOX_RELAY: 'off',
      LOG_LEVEL: 'debug',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318',
      METRICS_PORT: 9100,
      LOCALES: ['uk', 'pl'],
      DEFAULT_LOCALE: 'uk',
      TRUST_PROXY: false,
    });
  });

  it('requires DATABASE_URL and REDIS_URL in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL: is required in production[\s\S]*REDIS_URL: is required in production/,
    );
  });

  it('treats empty values as not set', () => {
    expect(() =>
      parseEnv({ NODE_ENV: 'production', DATABASE_URL: '' }),
    ).toThrow(/DATABASE_URL: is required in production/);
    expect(parseEnv({ PORT: '' }).PORT).toBe(3001);
  });

  it('lists every invalid variable in one error', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'staging',
        PORT: '99999',
        DATABASE_URL: 'mysql://db/flower',
        DATABASE_POOL_MAX: 'many',
        OUTBOX_RELAY: 'maybe',
        LOG_LEVEL: 'loud',
      }),
    ).toThrow(
      expect.objectContaining({
        message: expect.stringMatching(
          /NODE_ENV[\s\S]*PORT[\s\S]*DATABASE_URL[\s\S]*DATABASE_POOL_MAX[\s\S]*OUTBOX_RELAY[\s\S]*LOG_LEVEL/,
        ),
      }),
    );
  });

  it('parses locales and requires DEFAULT_LOCALE to be one of them', () => {
    expect(parseEnv({ LOCALES: 'pl, UK', DEFAULT_LOCALE: 'uk' })).toMatchObject(
      { LOCALES: ['pl', 'uk'], DEFAULT_LOCALE: 'uk' },
    );
    expect(() => parseEnv({ LOCALES: 'en,uk', DEFAULT_LOCALE: 'pl' })).toThrow(
      /DEFAULT_LOCALE: must be one of LOCALES/,
    );
    expect(() => parseEnv({ LOCALES: 'en,not a tag' })).toThrow(/not a tag/);
  });

  describe('TRUST_PROXY', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
    };

    it('defaults to loopback outside production and to off in production', () => {
      expect(parseEnv({}).TRUST_PROXY).toEqual(['loopback']);
      expect(parseEnv({ NODE_ENV: 'test' }).TRUST_PROXY).toEqual(['loopback']);
      expect(parseEnv(production).TRUST_PROXY).toBe(false);
      expect(parseEnv({ ...production, TRUST_PROXY: '' }).TRUST_PROXY).toBe(
        false,
      );
    });

    it('parses a list of keywords, addresses and subnets', () => {
      expect(
        parseEnv({
          TRUST_PROXY: 'loopback, 10.0.0.1 ,::1, 192.168.0.0/16, 2001:db8::/32',
        }).TRUST_PROXY,
      ).toEqual([
        'loopback',
        '10.0.0.1',
        '::1',
        '192.168.0.0/16',
        '2001:db8::/32',
      ]);
      expect(
        parseEnv({ TRUST_PROXY: 'uniquelocal,linklocal' }).TRUST_PROXY,
      ).toEqual(['uniquelocal', 'linklocal']);
    });

    it('accepts the minimal and maximal prefixes', () => {
      expect(
        parseEnv({ TRUST_PROXY: '10.0.0.0/1,10.0.0.1/32,::/128' }).TRUST_PROXY,
      ).toEqual(['10.0.0.0/1', '10.0.0.1/32', '::/128']);
    });

    it('rejects /0, which would trust every client', () => {
      expect(() => parseEnv({ TRUST_PROXY: '0.0.0.0/0' })).toThrow(
        /would trust every client/,
      );
      expect(() => parseEnv({ TRUST_PROXY: '::/0' })).toThrow(
        /would trust every client/,
      );
    });

    it('rejects an IPv6 zone id', () => {
      expect(() => parseEnv({ TRUST_PROXY: 'fe80::1%eth0' })).toThrow(
        /zone ids are not accepted/,
      );
    });

    it('rejects a prefix out of range', () => {
      expect(() => parseEnv({ TRUST_PROXY: '10.0.0.0/33' })).toThrow(
        /TRUST_PROXY: "10.0.0.0\/33": the prefix of an IPv4 subnet must be 1-32/,
      );
      expect(() => parseEnv({ TRUST_PROXY: '2001:db8::/129' })).toThrow(
        /must be 1-128/,
      );
      expect(() => parseEnv({ TRUST_PROXY: '10.0.0.0/-1' })).toThrow(
        /TRUST_PROXY/,
      );
    });

    it('rejects hop counts and true, which trust a forgeable header', () => {
      expect(() => parseEnv({ TRUST_PROXY: '1' })).toThrow(/hop counts/);
      expect(() => parseEnv({ TRUST_PROXY: 'true' })).toThrow(/hop counts/);
      expect(() => parseEnv({ TRUST_PROXY: 'loopback,2' })).toThrow(
        /hop counts/,
      );
    });

    it('rejects names that are not an address', () => {
      expect(() => parseEnv({ TRUST_PROXY: 'proxy.internal' })).toThrow(
        /TRUST_PROXY: "proxy.internal": expected/,
      );
    });

    it('turns off with "off" alone', () => {
      expect(parseEnv({ TRUST_PROXY: 'off' }).TRUST_PROXY).toBe(false);
      expect(() => parseEnv({ TRUST_PROXY: 'off,loopback' })).toThrow(
        /cannot be combined/,
      );
    });
  });
});
