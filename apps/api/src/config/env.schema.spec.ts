import {
  DEVELOPMENT_DATABASE_URL,
  DEVELOPMENT_MAIL_FROM,
  DEVELOPMENT_MONITORING,
  DEVELOPMENT_SMTP_URL,
  DEVELOPMENT_OTLP_ENDPOINT,
  DEVELOPMENT_REDIS_URL,
  DEVELOPMENT_S3,
  parseEnv,
} from './env.schema.js';

/** The variables production needs besides the database and Redis URLs (object storage, email, captcha). */
const PRODUCTION_S3 = {
  S3_BUCKET: 'shop-media',
  S3_ACCESS_KEY: 'key',
  S3_SECRET_KEY: 'secret',
  S3_PUBLIC_URL: 'https://media.example.com',
  SMTP_URL: 'smtp://mail.example.com:587',
  MAIL_FROM: 'Shop <no-reply@example.com>',
  STOREFRONT_URL: 'https://shop.example.com',
  CAPTCHA_PROVIDER: 'none',
};

describe('parseEnv', () => {
  it('applies development defaults', () => {
    expect(parseEnv({})).toEqual({
      NODE_ENV: 'development',
      PORT: 3001,
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      DATABASE_POOL_MAX: 10,
      OUTBOX_RELAY: 'on',
      RATE_LIMITS: 'on',
      API_METRICS_PORT: 9465,
      NOTIFICATION_CHANNELS: ['email'],
      SMTP_URL: DEVELOPMENT_SMTP_URL,
      MAIL_FROM: DEVELOPMENT_MAIL_FROM,
      CAPTCHA_PROVIDER: 'none',
      GEOCODING_PROVIDER: 'photon',
      PHOTON_URL: 'https://photon.komoot.io',
      SMS_PROVIDER: 'fake',
      TURBOSMS_VIBER_TRANSACTIONAL: false,
      PHONE_LINKS_PER_HOUR: 200,
      PAYMENT_PROVIDERS: ['fake'],
      FISCAL_PROVIDER: 'stub',
      LIQPAY_SANDBOX: false,
      MONOBANK_SANDBOX: false,
      MONOBANK_API_URL: 'https://api.monobank.ua',
      WAYFORPAY_API_URL: 'https://api.wayforpay.com/api',
      WAYFORPAY_PAY_URL: 'https://secure.wayforpay.com/pay',
      CHECKBOX_API_URL: 'https://api.checkbox.ua',
      CHECKBOX_REGISTERS: {},
      CHECKBOX_TAX_CODES: [],
      API_PUBLIC_URL: 'http://localhost:3001',
      STOREFRONT_URL: 'http://localhost:3000',
      LOG_LEVEL: 'info',
      OTEL_EXPORTER_OTLP_ENDPOINT: DEVELOPMENT_OTLP_ENDPOINT,
      METRICS_PORT: 9464,
      LOCALES: ['en', 'uk'],
      DEFAULT_LOCALE: 'en',
      TRUST_PROXY: ['loopback'],
      S3_ENDPOINT: DEVELOPMENT_S3.endpoint,
      S3_REGION: 'us-east-1',
      S3_BUCKET: DEVELOPMENT_S3.bucket,
      S3_ACCESS_KEY: DEVELOPMENT_S3.accessKey,
      S3_SECRET_KEY: DEVELOPMENT_S3.secretKey,
      S3_FORCE_PATH_STYLE: true,
      S3_PUBLIC_URL: `${DEVELOPMENT_S3.endpoint}/${DEVELOPMENT_S3.bucket}`,
      ...DEVELOPMENT_MONITORING,
    });
  });

  it('knows no monitoring service in production unless it is set', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      ...PRODUCTION_S3,
    };
    expect(parseEnv(production)).toMatchObject({
      PROMETHEUS_URL: undefined,
      GRAFANA_URL: undefined,
      JAEGER_URL: undefined,
      MAILPIT_URL: undefined,
      PGADMIN_URL: undefined,
      S3_CONSOLE_URL: undefined,
      GRAFANA_ADMIN_USER: undefined,
      GRAFANA_ADMIN_PASSWORD: undefined,
    });
    expect(
      parseEnv({ ...production, PROMETHEUS_URL: 'http://prometheus:9090/' }),
    ).toMatchObject({ PROMETHEUS_URL: 'http://prometheus:9090' });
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
        ...PRODUCTION_S3,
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
      ...PRODUCTION_S3,
    });
    expect(env).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
      DATABASE_URL: 'postgresql://app:secret@db:5432/flower',
      REDIS_URL: 'rediss://cache:6380',
      DATABASE_POOL_MAX: 25,
      OUTBOX_RELAY: 'off',
      RATE_LIMITS: 'on',
      API_METRICS_PORT: 9465,
      NOTIFICATION_CHANNELS: ['email'],
      SMTP_URL: 'smtp://mail.example.com:587',
      MAIL_FROM: 'Shop <no-reply@example.com>',
      CAPTCHA_PROVIDER: 'none',
      GEOCODING_PROVIDER: 'none',
      PHOTON_URL: 'https://photon.komoot.io',
      SMS_PROVIDER: 'fake',
      TURBOSMS_VIBER_TRANSACTIONAL: false,
      PHONE_LINKS_PER_HOUR: 200,
      PAYMENT_PROVIDERS: [],
      FISCAL_PROVIDER: 'none',
      LIQPAY_SANDBOX: false,
      MONOBANK_SANDBOX: false,
      MONOBANK_API_URL: 'https://api.monobank.ua',
      WAYFORPAY_API_URL: 'https://api.wayforpay.com/api',
      WAYFORPAY_PAY_URL: 'https://secure.wayforpay.com/pay',
      CHECKBOX_API_URL: 'https://api.checkbox.ua',
      CHECKBOX_REGISTERS: {},
      CHECKBOX_TAX_CODES: [],
      API_PUBLIC_URL: '',
      STOREFRONT_URL: 'https://shop.example.com',
      LOG_LEVEL: 'debug',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318',
      METRICS_PORT: 9100,
      LOCALES: ['uk', 'pl'],
      DEFAULT_LOCALE: 'uk',
      TRUST_PROXY: false,
      S3_ENDPOINT: undefined,
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'shop-media',
      S3_ACCESS_KEY: 'key',
      S3_SECRET_KEY: 'secret',
      S3_FORCE_PATH_STYLE: false,
      S3_PUBLIC_URL: 'https://media.example.com',
    });
  });

  it('refuses RATE_LIMITS=off in production and accepts it elsewhere', () => {
    expect(parseEnv({ NODE_ENV: 'test', RATE_LIMITS: 'off' })).toMatchObject({
      RATE_LIMITS: 'off',
    });
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: DEVELOPMENT_DATABASE_URL,
        REDIS_URL: DEVELOPMENT_REDIS_URL,
        ...PRODUCTION_S3,
        RATE_LIMITS: 'off',
      }),
    ).toThrow(/RATE_LIMITS/);
  });

  it('refuses an API_METRICS_PORT out of range', () => {
    expect(() => parseEnv({ NODE_ENV: 'test', API_METRICS_PORT: '0' })).toThrow(
      /API_METRICS_PORT/,
    );
    expect(() =>
      parseEnv({ NODE_ENV: 'test', API_METRICS_PORT: '70000' }),
    ).toThrow(/API_METRICS_PORT/);
  });

  it('requires DATABASE_URL and REDIS_URL in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL: is required in production[\s\S]*REDIS_URL: is required in production/,
    );
  });

  describe('NOTIFICATION_CHANNELS', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      ...PRODUCTION_S3,
    };
    const {
      SMTP_URL: _smtp,
      MAIL_FROM: _from,
      STOREFRONT_URL: _url,
      ...withoutMail
    } = production;

    it('defaults to email, with Mailpit as the development server', () => {
      const env = parseEnv({});
      expect(env.NOTIFICATION_CHANNELS).toEqual(['email']);
      expect(env.SMTP_URL).toBe(DEVELOPMENT_SMTP_URL);
      expect(env.MAIL_FROM).toBe(DEVELOPMENT_MAIL_FROM);
    });

    it('is off when empty or none, and refuses unknown names', () => {
      expect(
        parseEnv({ NOTIFICATION_CHANNELS: '' }).NOTIFICATION_CHANNELS,
      ).toEqual([]);
      expect(
        parseEnv({ NOTIFICATION_CHANNELS: 'none' }).NOTIFICATION_CHANNELS,
      ).toEqual([]);
      expect(() => parseEnv({ NOTIFICATION_CHANNELS: 'telegram' })).toThrow(
        /"telegram": expected email, sms, viber or none/,
      );
    });

    it('requires SMTP_URL and MAIL_FROM in production while email is listed', () => {
      expect(() => parseEnv(withoutMail)).toThrow(
        /SMTP_URL: is required in production[\s\S]*MAIL_FROM: is required in production/,
      );
      expect(() =>
        parseEnv({ ...withoutMail, NOTIFICATION_CHANNELS: 'email' }),
      ).toThrow(/SMTP_URL/);
      expect(() => parseEnv(production)).not.toThrow();
    });

    it('requires STOREFRONT_URL in production while email is listed (links in mails)', () => {
      const { STOREFRONT_URL: _url, ...withoutUrl } = production;
      expect(() => parseEnv(withoutUrl)).toThrow(/STOREFRONT_URL: is required/);
      expect(() =>
        parseEnv({ ...withoutUrl, NOTIFICATION_CHANNELS: 'none' }),
      ).not.toThrow();
    });

    it('does not need them in production when notifications are off', () => {
      expect(() =>
        parseEnv({ ...withoutMail, NOTIFICATION_CHANNELS: 'none' }),
      ).not.toThrow();
    });

    describe('phone channels', () => {
      const turbosms = {
        SMS_PROVIDER: 'turbosms',
        TURBOSMS_TOKEN: 'token',
        TURBOSMS_SMS_SENDER: 'Flowers',
      };
      const phoneOnly = { ...production, NOTIFICATION_CHANNELS: 'sms' };

      it('keeps the order of the list and uses the fake provider in development', () => {
        const env = parseEnv({ NOTIFICATION_CHANNELS: 'viber, email' });
        expect(env.NOTIFICATION_CHANNELS).toEqual(['viber', 'email']);
        expect(env.SMS_PROVIDER).toBe('fake');
        expect(env.TURBOSMS_VIBER_TRANSACTIONAL).toBe(false);
      });

      it('needs a real provider in production', () => {
        expect(() => parseEnv(phoneOnly)).toThrow(
          /SMS_PROVIDER: is required in production/,
        );
        expect(() => parseEnv({ ...phoneOnly, SMS_PROVIDER: 'fake' })).toThrow(
          /SMS_PROVIDER: "fake" is not allowed in production/,
        );
        expect(() => parseEnv({ ...phoneOnly, ...turbosms })).not.toThrow();
        // Without a phone channel the provider does not matter.
        expect(() => parseEnv(production)).not.toThrow();
      });

      it('needs the token and the senders of the listed channels', () => {
        const env = { NOTIFICATION_CHANNELS: 'sms', SMS_PROVIDER: 'turbosms' };
        expect(() => parseEnv(env)).toThrow(
          /TURBOSMS_TOKEN: is required[\s\S]*TURBOSMS_SMS_SENDER: is required/,
        );
        expect(() => parseEnv({ ...env, ...turbosms })).not.toThrow();
        const viber = { ...turbosms, NOTIFICATION_CHANNELS: 'viber' };
        expect(() => parseEnv(viber)).toThrow(
          /TURBOSMS_VIBER_SENDER: is required/,
        );
        expect(
          parseEnv({
            ...viber,
            TURBOSMS_VIBER_SENDER: 'Flowers',
            TURBOSMS_VIBER_TRANSACTIONAL: 'true',
          }).TURBOSMS_VIBER_TRANSACTIONAL,
        ).toBe(true);
      });

      it('needs STOREFRONT_URL but no mail server in production', () => {
        const env = {
          ...withoutMail,
          ...turbosms,
          NOTIFICATION_CHANNELS: 'sms',
        };
        expect(() => parseEnv(env)).toThrow(/STOREFRONT_URL: is required/);
        expect(() =>
          parseEnv({ ...env, STOREFRONT_URL: 'https://shop.example.com' }),
        ).not.toThrow();
      });
    });

    it('rejects an SMTP_URL that is not smtp(s)', () => {
      expect(() => parseEnv({ SMTP_URL: 'http://mail:25' })).toThrow(
        /SMTP_URL/,
      );
    });
  });

  describe('FISCAL_PROVIDER', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      ...PRODUCTION_S3,
    };

    it('defaults to stub outside production and to none in production', () => {
      expect(parseEnv({}).FISCAL_PROVIDER).toBe('stub');
      expect(parseEnv({ NODE_ENV: 'test' }).FISCAL_PROVIDER).toBe('stub');
      expect(parseEnv(production).FISCAL_PROVIDER).toBe('none');
    });

    it('accepts none and treats an empty value as not set', () => {
      expect(parseEnv({ FISCAL_PROVIDER: 'none' }).FISCAL_PROVIDER).toBe(
        'none',
      );
      expect(parseEnv({ FISCAL_PROVIDER: '' }).FISCAL_PROVIDER).toBe('stub');
    });

    it('refuses stub in production and unknown names', () => {
      expect(() =>
        parseEnv({ ...production, FISCAL_PROVIDER: 'stub' }),
      ).toThrow(/FISCAL_PROVIDER: "stub" is not allowed in production/);
      expect(() => parseEnv({ FISCAL_PROVIDER: 'unknown' })).toThrow(
        /FISCAL_PROVIDER/,
      );
    });
  });

  describe('GEOCODING_PROVIDER', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      ...PRODUCTION_S3,
    };

    it('is the public Photon in development and off in production', () => {
      expect(parseEnv({})).toMatchObject({
        GEOCODING_PROVIDER: 'photon',
        PHOTON_URL: 'https://photon.komoot.io',
      });
      expect(parseEnv(production).GEOCODING_PROVIDER).toBe('none');
    });

    it('needs the address of the server in production', () => {
      const photon = { ...production, GEOCODING_PROVIDER: 'photon' };
      expect(() => parseEnv(photon)).toThrow(/PHOTON_URL: is required/);
      expect(
        parseEnv({ ...photon, PHOTON_URL: 'https://geo.example.com/' })
          .PHOTON_URL,
      ).toBe('https://geo.example.com');
    });
  });

  describe('CAPTCHA_PROVIDER', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      ...PRODUCTION_S3,
    };
    const turnstile = {
      CAPTCHA_PROVIDER: 'turnstile',
      TURNSTILE_SITE_KEY: '0x4AAAAAAAsite',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAAsecret',
    };
    const testKeys = {
      CAPTCHA_PROVIDER: 'turnstile',
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    };

    it('defaults to none outside production; an empty value is not set', () => {
      expect(parseEnv({}).CAPTCHA_PROVIDER).toBe('none');
      expect(parseEnv({ CAPTCHA_PROVIDER: '' }).CAPTCHA_PROVIDER).toBe('none');
      expect(() => parseEnv({ CAPTCHA_PROVIDER: 'recaptcha' })).toThrow(
        /CAPTCHA_PROVIDER/,
      );
    });

    it('must be chosen in production, none included', () => {
      expect(() => parseEnv({ ...production, CAPTCHA_PROVIDER: '' })).toThrow(
        /CAPTCHA_PROVIDER: is required in production/,
      );
      expect(parseEnv(production).CAPTCHA_PROVIDER).toBe('none');
      expect(parseEnv({ ...production, ...turnstile })).toMatchObject(
        turnstile,
      );
    });

    it('requires both Turnstile keys', () => {
      expect(() => parseEnv({ CAPTCHA_PROVIDER: 'turnstile' })).toThrow(
        /TURNSTILE_SITE_KEY: is required[\s\S]*TURNSTILE_SECRET_KEY: is required/,
      );
    });

    it("refuses Cloudflare's test keys in production, without printing them", () => {
      expect(parseEnv(testKeys)).toMatchObject(testKeys);
      expect(() => parseEnv({ ...production, ...testKeys })).toThrow(
        /TURNSTILE_SITE_KEY: is a public test key[\s\S]*TURNSTILE_SECRET_KEY: is a public test key/,
      );
      expect(() => parseEnv({ ...production, ...testKeys })).not.toThrow(
        /1x0000/,
      );
    });
  });

  describe('Checkbox', () => {
    const STORE = '0197a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const pin = { licenseKey: 'LICENSE-SECRET', pinCode: 'PIN-SECRET' };
    const login = {
      licenseKey: 'LICENSE-SECRET',
      login: 'cashier',
      password: 'PASSWORD-SECRET',
    };
    const registers = (value: unknown) => JSON.stringify(value);
    const checkbox = (extra: Record<string, unknown> = {}) => ({
      FISCAL_PROVIDER: 'checkbox',
      PAYMENT_PROVIDERS: 'none',
      CHECKBOX_REGISTERS: registers({ [STORE]: pin }),
      ...extra,
    });

    it('is allowed in production', () => {
      const env = parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: DEVELOPMENT_DATABASE_URL,
        REDIS_URL: DEVELOPMENT_REDIS_URL,
        ...PRODUCTION_S3,
        ...checkbox(),
      });
      expect(env.FISCAL_PROVIDER).toBe('checkbox');
    });

    it('parses registers by PIN code and by login, and lower-cases ids', () => {
      const env = parseEnv(
        checkbox({
          CHECKBOX_REGISTERS: registers({
            [STORE.toUpperCase()]: login,
            online: pin,
          }),
        }),
      );
      expect(env.CHECKBOX_REGISTERS).toEqual({ [STORE]: login, online: pin });
    });

    it('defaults the URL and drops trailing slashes', () => {
      expect(parseEnv(checkbox()).CHECKBOX_API_URL).toBe(
        'https://api.checkbox.ua',
      );
      expect(
        parseEnv(checkbox({ CHECKBOX_API_URL: 'http://localhost:9/' }))
          .CHECKBOX_API_URL,
      ).toBe('http://localhost:9');
    });

    it('requires https in production', () => {
      expect(() =>
        parseEnv({
          NODE_ENV: 'production',
          DATABASE_URL: DEVELOPMENT_DATABASE_URL,
          REDIS_URL: DEVELOPMENT_REDIS_URL,
          ...PRODUCTION_S3,
          ...checkbox({ CHECKBOX_API_URL: 'http://checkbox.example' }),
        }),
      ).toThrow(/CHECKBOX_API_URL: must use https in production/);
    });

    it('treats an empty CHECKBOX_REGISTERS as unset', () => {
      expect(parseEnv({ CHECKBOX_REGISTERS: '' }).CHECKBOX_REGISTERS).toEqual(
        {},
      );
      expect(() => parseEnv(checkbox({ CHECKBOX_REGISTERS: ' ' }))).toThrow(
        /CHECKBOX_REGISTERS: is required with FISCAL_PROVIDER=checkbox/,
      );
    });

    it('parses tax codes: digits become numbers, at most two', () => {
      const codes = (value: string) =>
        parseEnv(checkbox({ CHECKBOX_TAX_CODES: value })).CHECKBOX_TAX_CODES;
      expect(codes('')).toEqual([]);
      expect(codes('8')).toEqual([8]);
      expect(codes('8, A')).toEqual([8, 'A']);
      expect(() => codes('1,2,3')).toThrow(/CHECKBOX_TAX_CODES: at most 2/);
    });

    it('needs at least one register', () => {
      expect(() => parseEnv(checkbox({ CHECKBOX_REGISTERS: '{}' }))).toThrow(
        /CHECKBOX_REGISTERS: is required with FISCAL_PROVIDER=checkbox/,
      );
      expect(() =>
        parseEnv({ FISCAL_PROVIDER: 'checkbox', PAYMENT_PROVIDERS: 'none' }),
      ).toThrow(/CHECKBOX_REGISTERS: is required/);
    });

    it('needs the online register while online payment is on', () => {
      expect(() => parseEnv(checkbox({ PAYMENT_PROVIDERS: 'fake' }))).toThrow(
        /CHECKBOX_REGISTERS: needs the "online" register/,
      );
      expect(
        parseEnv(
          checkbox({
            PAYMENT_PROVIDERS: 'fake',
            CHECKBOX_REGISTERS: registers({ online: pin }),
          }),
        ).CHECKBOX_REGISTERS,
      ).toEqual({ online: pin });
    });

    it('reports invalid registers without echoing the value', () => {
      const message = (value: string) => {
        try {
          parseEnv(checkbox({ CHECKBOX_REGISTERS: value }));
        } catch (error) {
          return (error as Error).message;
        }
        throw new Error('expected parseEnv to throw');
      };
      expect(message('{"licenseKey": SECRET-NOT-JSON')).toMatch(
        /CHECKBOX_REGISTERS: is not valid JSON/,
      );
      expect(message('[1]')).toMatch(
        /CHECKBOX_REGISTERS: must be a JSON object/,
      );
      expect(message(registers({ shop: pin }))).toMatch(
        /CHECKBOX_REGISTERS: a key must be "online" or a store id/,
      );
      const bad = [
        { licenseKey: 'LICENSE-SECRET' },
        { licenseKey: 'LICENSE-SECRET', pinCode: '' },
        { ...pin, login: 'cashier' },
        { licenseKey: 'LICENSE-SECRET', login: 'cashier' },
        { ...pin, extra: 'x' },
        'LICENSE-SECRET',
      ];
      for (const entry of bad) {
        const text = message(registers({ [STORE]: entry }));
        expect(text).toContain(
          `CHECKBOX_REGISTERS.${STORE}: needs licenseKey and pinCode, or licenseKey, login and password`,
        );
        expect(text).not.toContain('SECRET');
      }
    });
  });

  describe('PAYMENT_PROVIDERS', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
      ...PRODUCTION_S3,
    };
    const liqpay = {
      PAYMENT_PROVIDERS: 'liqpay',
      LIQPAY_PUBLIC_KEY: 'pub',
      LIQPAY_PRIVATE_KEY: 'priv',
      API_PUBLIC_URL: 'https://api.example.com/',
      STOREFRONT_URL: 'https://shop.example.com//',
    };

    it('defaults to fake outside production and to none in production', () => {
      expect(parseEnv({}).PAYMENT_PROVIDERS).toEqual(['fake']);
      expect(parseEnv({ NODE_ENV: 'test' }).PAYMENT_PROVIDERS).toEqual([
        'fake',
      ]);
      expect(parseEnv(production).PAYMENT_PROVIDERS).toEqual([]);
    });

    it('parses a list: trimmed, deduplicated, order kept', () => {
      expect(
        parseEnv({ ...liqpay, PAYMENT_PROVIDERS: ' liqpay , fake,liqpay ' })
          .PAYMENT_PROVIDERS,
      ).toEqual(['liqpay', 'fake']);
    });

    it('treats an empty value and none as online payment off', () => {
      expect(parseEnv({ PAYMENT_PROVIDERS: '' }).PAYMENT_PROVIDERS).toEqual([]);
      expect(parseEnv({ PAYMENT_PROVIDERS: 'none' }).PAYMENT_PROVIDERS).toEqual(
        [],
      );
      expect(() => parseEnv({ PAYMENT_PROVIDERS: 'none,fake' })).toThrow(
        /cannot be combined/,
      );
    });

    it('refuses fake in production and unknown names', () => {
      expect(() =>
        parseEnv({ ...production, PAYMENT_PROVIDERS: 'fake' }),
      ).toThrow(/PAYMENT_PROVIDERS: "fake" is not allowed in production/);
      expect(() => parseEnv({ PAYMENT_PROVIDERS: 'stripe' })).toThrow(
        /PAYMENT_PROVIDERS: "stripe"/,
      );
    });

    it('requires the LiqPay keys and, in production, both URLs for liqpay', () => {
      expect(() => parseEnv({ PAYMENT_PROVIDERS: 'liqpay' })).toThrow(
        /LIQPAY_PUBLIC_KEY: is required[\s\S]*LIQPAY_PRIVATE_KEY: is required/,
      );
      expect(() =>
        parseEnv({
          ...production,
          STOREFRONT_URL: undefined,
          PAYMENT_PROVIDERS: 'liqpay',
          LIQPAY_PUBLIC_KEY: 'pub',
          LIQPAY_PRIVATE_KEY: 'priv',
        }),
      ).toThrow(
        /API_PUBLIC_URL: is required[\s\S]*STOREFRONT_URL: is required/,
      );
      const env = parseEnv({ ...production, ...liqpay });
      expect(env).toMatchObject({
        PAYMENT_PROVIDERS: ['liqpay'],
        LIQPAY_SANDBOX: false,
        API_PUBLIC_URL: 'https://api.example.com',
        STOREFRONT_URL: 'https://shop.example.com',
      });
    });

    it('requires the token and, in production, both URLs and https for monobank', () => {
      expect(() => parseEnv({ PAYMENT_PROVIDERS: 'monobank' })).toThrow(
        /MONOBANK_TOKEN: is required when PAYMENT_PROVIDERS has monobank/,
      );
      const monobank = {
        PAYMENT_PROVIDERS: 'monobank',
        MONOBANK_TOKEN: 'token',
      };
      expect(
        parseEnv({ ...monobank, MONOBANK_API_URL: 'http://127.0.0.1:3190/' }),
      ).toMatchObject({
        PAYMENT_PROVIDERS: ['monobank'],
        MONOBANK_TOKEN: 'token',
        MONOBANK_API_URL: 'http://127.0.0.1:3190',
      });
      expect(() =>
        parseEnv({ ...production, STOREFRONT_URL: undefined, ...monobank }),
      ).toThrow(
        /API_PUBLIC_URL: is required[\s\S]*STOREFRONT_URL: is required/,
      );
      expect(() =>
        parseEnv({
          ...production,
          ...monobank,
          API_PUBLIC_URL: 'https://api.example.com',
          STOREFRONT_URL: 'https://shop.example.com',
          MONOBANK_API_URL: 'http://mono.example',
        }),
      ).toThrow(/MONOBANK_API_URL: must use https in production/);
    });

    it('reads MONOBANK_SANDBOX and rejects other values', () => {
      expect(parseEnv({ MONOBANK_SANDBOX: 'true' }).MONOBANK_SANDBOX).toBe(
        true,
      );
      expect(() => parseEnv({ MONOBANK_SANDBOX: 'yes' })).toThrow(
        /MONOBANK_SANDBOX/,
      );
    });

    it('requires the merchant and its key for wayforpay, and refuses the test merchant and http in production', () => {
      expect(() => parseEnv({ PAYMENT_PROVIDERS: 'wayforpay' })).toThrow(
        /WAYFORPAY_MERCHANT_ACCOUNT: is required[\s\S]*WAYFORPAY_SECRET_KEY: is required when PAYMENT_PROVIDERS has wayforpay/,
      );
      const wayforpay = {
        PAYMENT_PROVIDERS: 'wayforpay',
        WAYFORPAY_MERCHANT_ACCOUNT: 'test_merch_n1',
        WAYFORPAY_SECRET_KEY: 'key',
      };
      expect(
        parseEnv({
          ...wayforpay,
          WAYFORPAY_API_URL: 'http://127.0.0.1:3191/api/',
        }),
      ).toMatchObject({
        PAYMENT_PROVIDERS: ['wayforpay'],
        WAYFORPAY_MERCHANT_ACCOUNT: 'test_merch_n1',
        WAYFORPAY_API_URL: 'http://127.0.0.1:3191/api',
      });
      const live = {
        ...production,
        ...wayforpay,
        API_PUBLIC_URL: 'https://api.example.com',
        STOREFRONT_URL: 'https://shop.example.com',
      };
      expect(() => parseEnv(live)).toThrow(
        /WAYFORPAY_MERCHANT_ACCOUNT: is a public test merchant/,
      );
      const own = { ...live, WAYFORPAY_MERCHANT_ACCOUNT: 'shop_example_com' };
      expect(() => parseEnv(own)).not.toThrow();
      expect(() =>
        parseEnv({ ...own, WAYFORPAY_PAY_URL: 'http://pay.example' }),
      ).toThrow(/WAYFORPAY_PAY_URL: must use https in production/);
    });

    it('reads LIQPAY_SANDBOX and rejects other values', () => {
      expect(
        parseEnv({ ...liqpay, LIQPAY_SANDBOX: 'true' }).LIQPAY_SANDBOX,
      ).toBe(true);
      expect(() => parseEnv({ LIQPAY_SANDBOX: 'yes' })).toThrow(
        /LIQPAY_SANDBOX/,
      );
    });
  });

  it('requires the S3 bucket, keys and public URL in production', () => {
    const database = {
      NODE_ENV: 'production',
      DATABASE_URL: DEVELOPMENT_DATABASE_URL,
      REDIS_URL: DEVELOPMENT_REDIS_URL,
    };
    expect(() => parseEnv(database)).toThrow(
      /S3_BUCKET: is required in production[\s\S]*S3_ACCESS_KEY: is required in production[\s\S]*S3_SECRET_KEY: is required in production[\s\S]*S3_PUBLIC_URL: is required in production/,
    );
    expect(() => parseEnv({ ...database, ...PRODUCTION_S3 })).not.toThrow();
  });

  describe('S3', () => {
    it('defaults to the compose.yaml service outside production', () => {
      expect(parseEnv({ NODE_ENV: 'test' })).toMatchObject({
        S3_ENDPOINT: 'http://localhost:9000',
        S3_BUCKET: 'flower-media',
        S3_ACCESS_KEY: 'flower',
        S3_SECRET_KEY: 'flower-secret',
        S3_REGION: 'us-east-1',
      });
    });

    it('builds S3_PUBLIC_URL from the endpoint and bucket', () => {
      expect(
        parseEnv({ S3_ENDPOINT: 'http://s3.local:9100', S3_BUCKET: 'pics' })
          .S3_PUBLIC_URL,
      ).toBe('http://s3.local:9100/pics');
    });

    it('trims trailing slashes of a given S3_PUBLIC_URL', () => {
      expect(
        parseEnv({ S3_PUBLIC_URL: 'https://cdn.example.com/media//' })
          .S3_PUBLIC_URL,
      ).toBe('https://cdn.example.com/media');
    });

    it('uses path style when an endpoint is set unless told otherwise', () => {
      expect(parseEnv({}).S3_FORCE_PATH_STYLE).toBe(true);
      expect(
        parseEnv({ S3_FORCE_PATH_STYLE: 'false' }).S3_FORCE_PATH_STYLE,
      ).toBe(false);
      expect(
        parseEnv({
          NODE_ENV: 'production',
          DATABASE_URL: DEVELOPMENT_DATABASE_URL,
          REDIS_URL: DEVELOPMENT_REDIS_URL,
          ...PRODUCTION_S3,
        }).S3_FORCE_PATH_STYLE,
      ).toBe(false);
      expect(
        parseEnv({
          NODE_ENV: 'production',
          DATABASE_URL: DEVELOPMENT_DATABASE_URL,
          REDIS_URL: DEVELOPMENT_REDIS_URL,
          ...PRODUCTION_S3,
          S3_ENDPOINT: 'https://s3.example.com',
        }).S3_FORCE_PATH_STYLE,
      ).toBe(true);
    });

    it('rejects a bad endpoint or flag', () => {
      expect(() => parseEnv({ S3_ENDPOINT: 'ftp://host' })).toThrow(
        /S3_ENDPOINT/,
      );
      expect(() => parseEnv({ S3_FORCE_PATH_STYLE: 'yes' })).toThrow(
        /S3_FORCE_PATH_STYLE/,
      );
    });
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
      ...PRODUCTION_S3,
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
