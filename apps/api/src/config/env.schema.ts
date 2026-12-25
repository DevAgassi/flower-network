import { isIP } from 'node:net';
import { exactLocale, parseLocaleList } from '@flower/i18n';
import { z } from 'zod';

/** Matches the PostgreSQL service in compose.yaml (development only). */
export const DEVELOPMENT_DATABASE_URL =
  'postgres://flower:flower@localhost:5433/flower';

/** Matches the Redis service in compose.yaml (development and tests only). */
export const DEVELOPMENT_REDIS_URL = 'redis://localhost:6379';

/** OTLP/HTTP endpoint of Jaeger in compose.yaml (development only). */
export const DEVELOPMENT_OTLP_ENDPOINT = 'http://localhost:4318';

/** Mailpit in compose.yaml: catches every mail (development and tests only). */
export const DEVELOPMENT_SMTP_URL = 'smtp://localhost:1025';
export const DEVELOPMENT_MAIL_FROM = 'Flower Network <no-reply@localhost>';

/** The S3 service in compose.yaml (development and tests only). */
export const DEVELOPMENT_S3 = {
  endpoint: 'http://localhost:9000',
  bucket: 'flower-media',
  accessKey: 'flower',
  secretKey: 'flower-secret',
} as const;

/** Helper services of compose.yaml on the monitoring page (development and tests only). */
export const DEVELOPMENT_MONITORING = {
  PROMETHEUS_URL: 'http://localhost:9090',
  GRAFANA_URL: 'http://localhost:3030',
  JAEGER_URL: 'http://localhost:16686',
  MAILPIT_URL: 'http://localhost:8025',
  PGADMIN_URL: 'http://localhost:5051',
  S3_CONSOLE_URL: 'http://localhost:9001/rustfs/console/',
  GRAFANA_ADMIN_USER: 'admin',
  GRAFANA_ADMIN_PASSWORD: 'admin',
} as const;

export const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
] as const;

/** Empty values (`FOO=` in .env) count as "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

/** Payment providers the API can run (ADR-4). */
export const PAYMENT_PROVIDER_NAMES = [
  'fake',
  'liqpay',
  'monobank',
  'wayforpay',
] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDER_NAMES)[number];

/** Fiscal providers the API can run (FSC-01); `none` records nothing. */
export const FISCAL_PROVIDER_NAMES = ['none', 'stub', 'checkbox'] as const;
export type FiscalProviderName = (typeof FISCAL_PROVIDER_NAMES)[number];

/** Captcha services of the customer sign-in (IAM-04); `none` = no captcha. */
export const CAPTCHA_PROVIDER_NAMES = ['none', 'turnstile'] as const;

/** Services of the address search in the delivery forms; `none` = no search. */
export const GEOCODING_PROVIDER_NAMES = ['none', 'photon'] as const;

/** The public server: fine for development, no promises for a shop. */
const PUBLIC_PHOTON_URL = 'https://photon.komoot.io';

/**
 * Cloudflare's public test keys (`1x000…`, `2x000…`, `3x000…`): their answer
 * is fixed, whatever the token.
 */
const TURNSTILE_TEST_KEY = /^[123]x0{20}/;

/**
 * WayForPay's shared test merchants (`test_merch_n1` …). Their secret key is
 * in its public documentation, so anyone could sign a paid order with it.
 */
const WAYFORPAY_TEST_MERCHANT = /^test_merch/i;

/**
 * Credentials of one Checkbox register (FSC-03): its licence key and its
 * cashier's PIN code, or login and password.
 */
export type CheckboxRegisterConfig =
  | { licenseKey: string; pinCode: string }
  | { licenseKey: string; login: string; password: string };

/** Key of the online register in `CHECKBOX_REGISTERS`. */
export const CHECKBOX_ONLINE_KEY = 'online';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REGISTER_PROBLEM =
  'needs licenseKey and pinCode, or licenseKey, login and password';

/** The register's credentials when the entry is valid, else null. */
function checkboxRegisterConfig(value: unknown): CheckboxRegisterConfig | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const entry = value as Record<string, unknown>;
  const keys = Object.keys(entry).sort().join(',');
  const text = (key: string): string | null => {
    const v = entry[key];
    return typeof v === 'string' && v.length > 0 ? v : null;
  };
  const licenseKey = text('licenseKey');
  if (!licenseKey) return null;
  if (keys === 'licenseKey,pinCode') {
    const pinCode = text('pinCode');
    return pinCode ? { licenseKey, pinCode } : null;
  }
  if (keys === 'licenseKey,login,password') {
    const login = text('login');
    const password = text('password');
    return login && password ? { licenseKey, login, password } : null;
  }
  return null;
}

/**
 * CHECKBOX_REGISTERS: JSON object, key `online` or a store id, value the
 * register's credentials. Issues never repeat the value (it holds secrets).
 */
function parseCheckboxRegisters(
  value: string | undefined,
  ctx: z.RefinementCtx,
): Record<string, CheckboxRegisterConfig> {
  // Set but empty (compose, CI) counts as unset, like the other variables.
  if (value === undefined || value.trim() === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'is not valid JSON' });
    return z.NEVER;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    ctx.addIssue({
      code: 'custom',
      message: 'must be a JSON object of register key to credentials',
    });
    return z.NEVER;
  }
  const registers: Record<string, CheckboxRegisterConfig> = {};
  let valid = true;
  for (const [rawKey, entry] of Object.entries(parsed)) {
    const key = rawKey === CHECKBOX_ONLINE_KEY ? rawKey : rawKey.toLowerCase();
    if (key !== CHECKBOX_ONLINE_KEY && !UUID_PATTERN.test(key)) {
      ctx.addIssue({
        code: 'custom',
        message: 'a key must be "online" or a store id (UUID)',
      });
      valid = false;
      continue;
    }
    const config = checkboxRegisterConfig(entry);
    if (!config) {
      ctx.addIssue({ code: 'custom', path: [key], message: REGISTER_PROBLEM });
      valid = false;
      continue;
    }
    registers[key] = config;
  }
  return valid ? registers : z.NEVER;
}

/**
 * CHECKBOX_TAX_CODES: at most two comma-separated tax codes of the receipt
 * goods; digits only = a number, anything else stays text.
 */
function parseCheckboxTaxCodes(
  value: string | undefined,
  ctx: z.RefinementCtx,
): (number | string)[] {
  const items = (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (items.length > 2) {
    ctx.addIssue({ code: 'custom', message: 'at most 2 codes are allowed' });
    return z.NEVER;
  }
  return items.map((item) => (/^\d+$/.test(item) ? Number(item) : item));
}

/** Notification channels the API can run (ADR-5). */
export const NOTIFICATION_CHANNEL_NAMES = ['email', 'sms', 'viber'] as const;
export type NotificationChannelName =
  (typeof NOTIFICATION_CHANNEL_NAMES)[number];

/** Providers of the `sms` and `viber` channels (NTF-03). */
export const SMS_PROVIDER_NAMES = ['fake', 'turbosms'] as const;

/** Express `trust proxy` keywords accepted in TRUST_PROXY. */
const TRUST_PROXY_KEYWORDS = ['loopback', 'linklocal', 'uniquelocal'];

/** Why a TRUST_PROXY item is invalid, or undefined when it is fine. */
function trustProxyItemProblem(item: string): string | undefined {
  // Node accepts IPv6 zone ids (fe80::1%eth0); Express' proxy-addr does not.
  if (item.includes('%')) {
    return `"${item}": IPv6 zone ids are not accepted`;
  }
  if (TRUST_PROXY_KEYWORDS.includes(item) || isIP(item)) return undefined;
  const [address, prefix, ...rest] = item.split('/');
  const family = isIP(address ?? '');
  if (family && prefix !== undefined && rest.length === 0) {
    const max = family === 4 ? 32 : 128;
    // /0 trusts every address, so any client could forge X-Forwarded-For.
    if (
      /^\d{1,3}$/.test(prefix) &&
      Number(prefix) >= 1 &&
      Number(prefix) <= max
    ) {
      return undefined;
    }
    return `"${item}": the prefix of an IPv${family} subnet must be 1-${max} (/0 would trust every client)`;
  }
  if (/^\d+$/.test(item) || item === 'true' || item === 'false') {
    return `"${item}": hop counts and true/false are not accepted because they trust a header any client can forge; list proxy addresses, subnets or loopback/linklocal/uniquelocal`;
  }
  return `"${item}": expected loopback, linklocal, uniquelocal, an IP address or a subnet like 10.0.0.0/8`;
}

/**
 * TRUST_PROXY: `off`, or a comma-separated list of proxies whose
 * X-Forwarded-For the API believes. Returns undefined when not set.
 */
function parseTrustProxy(
  value: string | undefined,
  ctx: z.RefinementCtx,
): string[] | false | undefined {
  if (value === undefined) return undefined;
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (items.length === 0) return undefined;
  if (items.length === 1 && items[0] === 'off') return false;
  const problems = items
    .map((item) =>
      item === 'off'
        ? '"off" cannot be combined with other values'
        : trustProxyItemProblem(item),
    )
    .filter((problem) => problem !== undefined);
  if (problems.length) {
    for (const message of problems) ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  }
  return [...new Set(items)];
}

/**
 * PAYMENT_PROVIDERS: comma-separated provider names, the first is the
 * default; empty or `none` = online payment off. Returns undefined when not
 * set (the default depends on the mode).
 */
function parsePaymentProviders(
  value: string | undefined,
  ctx: z.RefinementCtx,
): PaymentProviderName[] | undefined {
  if (value === undefined) return undefined;
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (items.length === 0 || (items.length === 1 && items[0] === 'none')) {
    return [];
  }
  const names = PAYMENT_PROVIDER_NAMES as readonly string[];
  const problems = items
    .map((item) =>
      item === 'none'
        ? '"none" cannot be combined with other values'
        : names.includes(item)
          ? undefined
          : `"${item}": expected ${names.join(', ')} or none`,
    )
    .filter((problem) => problem !== undefined);
  if (problems.length) {
    for (const message of problems) ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  }
  return [...new Set(items)] as PaymentProviderName[];
}

/**
 * NOTIFICATION_CHANNELS: comma-separated channel names in the order they are
 * tried; empty or `none` = notifications off. Returns undefined when not
 * set (the default is `email`).
 */
function parseNotificationChannels(
  value: string | undefined,
  ctx: z.RefinementCtx,
): NotificationChannelName[] | undefined {
  if (value === undefined) return undefined;
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (items.length === 0 || (items.length === 1 && items[0] === 'none')) {
    return [];
  }
  const names = NOTIFICATION_CHANNEL_NAMES as readonly string[];
  const problems = items
    .map((item) =>
      item === 'none'
        ? '"none" cannot be combined with other values'
        : names.includes(item)
          ? undefined
          : `"${item}": expected ${names.join(', ')} or none`,
    )
    .filter((problem) => problem !== undefined);
  if (problems.length) {
    for (const message of problems) ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  }
  return [...new Set(items)] as NotificationChannelName[];
}

/**
 * Environment of the API. Every variable the app reads is declared here;
 * the app does not start when validation fails.
 */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: optional(z.coerce.number().int().min(1).max(65535)).transform(
      (v) => v ?? 3001,
    ),
    DATABASE_URL: optional(z.url({ protocol: /^postgres(ql)?$/ })),
    // Sessions, login limits; later BullMQ.
    REDIS_URL: optional(z.url({ protocol: /^rediss?$/ })),
    DATABASE_POOL_MAX: optional(
      z.coerce.number().int().min(1).max(100),
    ).transform((v) => v ?? 10),
    // 'off' on API-only instances when separate worker processes publish
    // outbox messages; the worker itself refuses to start with 'off'.
    OUTBOX_RELAY: optional(z.enum(['on', 'off'])).transform((v) => v ?? 'on'),
    // Limits of the public API routes (PLT-22). 'off' only outside production
    // (e2e tests, load tests on a staging copy); refused in production.
    RATE_LIMITS: optional(z.enum(['on', 'off'])).transform((v) => v ?? 'on'),
    // Port of the API's /metrics server: off the public PORT, so only the
    // internal network (Prometheus) reaches it.
    API_METRICS_PORT: optional(
      z.coerce.number().int().min(1).max(65535),
    ).transform((v) => v ?? 9465),
    // Default depends on the mode: 'silent' under Vitest, otherwise 'info'.
    LOG_LEVEL: optional(z.enum(LOG_LEVELS)),
    // Payment providers (ADR-4), comma-separated, the first is the default.
    // Default depends on the mode: 'fake' outside production, none (online
    // payment off) in production; empty or 'none' = off; 'fake' is refused
    // in production. An empty value is "off", not "not set".
    PAYMENT_PROVIDERS: z.string().optional().transform(parsePaymentProviders),
    LIQPAY_PUBLIC_KEY: optional(z.string().min(1)),
    LIQPAY_PRIVATE_KEY: optional(z.string().min(1)),
    // 'true' adds `sandbox: 1` to checkouts and counts the `sandbox` status as paid.
    LIQPAY_SANDBOX: optional(z.enum(['true', 'false'])),
    // Merchant token of monobank acquiring (PAY-04).
    MONOBANK_TOKEN: optional(z.string().min(1)),
    // 'true' lets a test token open invoices, which are paid without real money.
    MONOBANK_SANDBOX: optional(z.enum(['true', 'false'])),
    // Changed only to use a local fake monobank (`pnpm --filter @flower/api monobank:fake`).
    MONOBANK_API_URL: optional(z.url({ protocol: /^https?$/ })),
    // Merchant login and secret key of WayForPay (PAY-05). The public test
    // merchant is refused in production.
    WAYFORPAY_MERCHANT_ACCOUNT: optional(z.string().min(1)),
    WAYFORPAY_SECRET_KEY: optional(z.string().min(1)),
    // Changed only to use a local fake (`pnpm --filter @flower/api wayforpay:fake`).
    WAYFORPAY_API_URL: optional(z.url({ protocol: /^https?$/ })),
    WAYFORPAY_PAY_URL: optional(z.url({ protocol: /^https?$/ })),
    // Fiscal provider of the counter's cash register (FSC-01). Default 'stub'
    // outside production and 'none' (nothing recorded) in production; 'stub'
    // is refused in production.
    FISCAL_PROVIDER: optional(z.enum(FISCAL_PROVIDER_NAMES)),
    // Checkbox PRRO (FSC-03), used with FISCAL_PROVIDER=checkbox. The registers
    // hold secrets: no issue message repeats the value.
    CHECKBOX_API_URL: optional(z.url({ protocol: /^https?$/ })),
    CHECKBOX_REGISTERS: z.string().optional().transform(parseCheckboxRegisters),
    CHECKBOX_TAX_CODES: z.string().optional().transform(parseCheckboxTaxCodes),
    // Notification channels (ADR-5), comma-separated: a message goes over the
    // first one that can reach the customer. Default `email`; empty or 'none' =
    // notifications off.
    NOTIFICATION_CHANNELS: z
      .string()
      .optional()
      .transform(parseNotificationChannels),
    // SMTP server and sender of the email channel. Outside production they
    // default to Mailpit of compose.yaml; required in production with `email`.
    SMTP_URL: optional(z.url({ protocol: /^smtps?$/ })),
    MAIL_FROM: optional(z.string().min(3).max(300)),
    // Provider of the sms and viber channels (NTF-03). Default outside
    // production: 'fake', which puts the messages into Mailpit; refused in
    // production. The senders are the names registered with TurboSMS.
    SMS_PROVIDER: optional(z.enum(SMS_PROVIDER_NAMES)),
    TURBOSMS_TOKEN: optional(z.string().min(1)),
    TURBOSMS_SMS_SENDER: optional(z.string().min(1).max(25)),
    TURBOSMS_VIBER_SENDER: optional(z.string().min(1).max(25)),
    // 'true' after the Viber templates are registered with TurboSMS.
    TURBOSMS_VIBER_TRANSACTIONAL: optional(z.enum(['true', 'false'])),
    // Sign-in links to phones of the whole network per hour (IAM-05): the
    // fuse of the SMS budget.
    PHONE_LINKS_PER_HOUR: optional(
      z.coerce.number().int().min(1).max(100_000),
    ).transform((v) => v ?? 200),
    // Captcha of the customer sign-in (IAM-04). Default 'none' outside
    // production; required in production, also when it is 'none', so a missing
    // captcha is a decision. Turnstile's test keys are refused in production.
    CAPTCHA_PROVIDER: optional(z.enum(CAPTCHA_PROVIDER_NAMES)),
    TURNSTILE_SITE_KEY: optional(z.string().min(1)),
    TURNSTILE_SECRET_KEY: optional(z.string().min(1)),
    // Address search of the delivery forms. Default 'photon' on its public
    // server outside production and 'none' in production, where 'photon'
    // needs PHOTON_URL: the public server gives no promises to a shop.
    GEOCODING_PROVIDER: optional(z.enum(GEOCODING_PROVIDER_NAMES)),
    PHOTON_URL: optional(z.url({ protocol: /^https?$/ })),
    // Public base URL of this API (webhook `server_url`) and of the storefront
    // (return page). Default outside production: the local dev servers.
    API_PUBLIC_URL: optional(z.url({ protocol: /^https?$/ })),
    STOREFRONT_URL: optional(z.url({ protocol: /^https?$/ })),
    // Where traces are sent (OTLP/HTTP). Not set outside development = tracing off.
    OTEL_EXPORTER_OTLP_ENDPOINT: optional(z.url({ protocol: /^https?$/ })),
    // Port of the worker's /metrics server (the API's: API_METRICS_PORT).
    METRICS_PORT: optional(z.coerce.number().int().min(1).max(65535)).transform(
      (v) => v ?? 9464,
    ),
    // Supported UI locales (BCP 47, comma-separated) and the fallback one.
    LOCALES: optional(z.string()).transform((value, ctx) => {
      try {
        return parseLocaleList(value ?? 'en,uk');
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          message: error instanceof Error ? error.message : String(error),
        });
        return z.NEVER;
      }
    }),
    DEFAULT_LOCALE: optional(z.string()).transform((v) => v ?? 'en'),
    // Proxies whose X-Forwarded-For is trusted for request.ip (login limits).
    // Default: loopback outside production, none in production.
    TRUST_PROXY: optional(z.string()).transform(parseTrustProxy),
    // Object storage for media (any S3-compatible service). Not set outside
    // production = the S3 service of compose.yaml.
    S3_ENDPOINT: optional(z.url({ protocol: /^https?$/ })),
    S3_REGION: optional(z.string().min(1)).transform((v) => v ?? 'us-east-1'),
    S3_BUCKET: optional(z.string().min(3).max(63)),
    S3_ACCESS_KEY: optional(z.string().min(1)),
    S3_SECRET_KEY: optional(z.string().min(1)),
    // Bucket in the path (http://host/bucket/key) instead of the host name;
    // RustFS and MinIO need it. Default: on when S3_ENDPOINT is set.
    S3_FORCE_PATH_STYLE: optional(z.enum(['true', 'false'])),
    // Base URL that serves media objects anonymously (bucket URL or a CDN).
    S3_PUBLIC_URL: optional(z.url({ protocol: /^https?$/ })),
    // Services of the monitoring page (PLT-23), as the API reaches them.
    // Default outside production: compose.yaml. Not set in production = the
    // service is not shown.
    PROMETHEUS_URL: optional(z.url({ protocol: /^https?$/ })),
    GRAFANA_URL: optional(z.url({ protocol: /^https?$/ })),
    JAEGER_URL: optional(z.url({ protocol: /^https?$/ })),
    MAILPIT_URL: optional(z.url({ protocol: /^https?$/ })),
    PGADMIN_URL: optional(z.url({ protocol: /^https?$/ })),
    // Web console of the object storage: a link only, never called.
    S3_CONSOLE_URL: optional(z.url({ protocol: /^https?$/ })),
    // Sign-in of the local Grafana, shown on the monitoring page.
    GRAFANA_ADMIN_USER: optional(z.string().min(1)),
    GRAFANA_ADMIN_PASSWORD: optional(z.string().min(1)),
  })
  .superRefine((env, ctx) => {
    if (!exactLocale(env.DEFAULT_LOCALE, env.LOCALES)) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEFAULT_LOCALE'],
        message: `must be one of LOCALES (${env.LOCALES.join(', ')})`,
      });
    }
    const credentials = {
      liqpay: ['LIQPAY_PUBLIC_KEY', 'LIQPAY_PRIVATE_KEY'],
      monobank: ['MONOBANK_TOKEN'],
      wayforpay: ['WAYFORPAY_MERCHANT_ACCOUNT', 'WAYFORPAY_SECRET_KEY'],
    } as const;
    const redirecting = (['liqpay', 'monobank', 'wayforpay'] as const).filter(
      (name) => env.PAYMENT_PROVIDERS?.includes(name),
    );
    for (const name of redirecting) {
      for (const key of credentials[name]) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `is required when PAYMENT_PROVIDERS has ${name}`,
          });
        }
      }
    }
    // The provider calls the API and sends the customer back to the shop.
    // Outside production the URLs default to the local dev servers.
    for (const key of ['API_PUBLIC_URL', 'STOREFRONT_URL'] as const) {
      if (redirecting[0] && env.NODE_ENV === 'production' && !env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `is required in production when PAYMENT_PROVIDERS has ${redirecting[0]}`,
        });
      }
    }
    const channels = env.NOTIFICATION_CHANNELS ?? ['email'];
    if (channels.includes('sms') || channels.includes('viber')) {
      if (env.NODE_ENV === 'production' && env.SMS_PROVIDER !== 'turbosms') {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_PROVIDER'],
          message:
            env.SMS_PROVIDER === 'fake'
              ? '"fake" is not allowed in production'
              : 'is required in production when NOTIFICATION_CHANNELS has sms or viber',
        });
      }
      if (env.SMS_PROVIDER === 'turbosms') {
        // The viber channel falls back to SMS, so it needs both senders.
        for (const key of [
          'TURBOSMS_TOKEN',
          'TURBOSMS_SMS_SENDER',
          ...(channels.includes('viber')
            ? (['TURBOSMS_VIBER_SENDER'] as const)
            : []),
        ] as const) {
          if (!env[key]) {
            ctx.addIssue({
              code: 'custom',
              path: [key],
              message:
                key === 'TURBOSMS_VIBER_SENDER'
                  ? 'is required with SMS_PROVIDER=turbosms when NOTIFICATION_CHANNELS has viber'
                  : 'is required with SMS_PROVIDER=turbosms',
            });
          }
        }
      }
    }
    if (env.CAPTCHA_PROVIDER === 'turnstile') {
      for (const key of [
        'TURNSTILE_SITE_KEY',
        'TURNSTILE_SECRET_KEY',
      ] as const) {
        const value = env[key];
        if (!value) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required with CAPTCHA_PROVIDER=turnstile',
          });
        } else if (
          env.NODE_ENV === 'production' &&
          TURNSTILE_TEST_KEY.test(value)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is a public test key, not allowed in production',
          });
        }
      }
    }
    // Keys and tokens travel with the requests, and customers pay on the page.
    for (const key of [
      'CHECKBOX_API_URL',
      'MONOBANK_API_URL',
      'WAYFORPAY_API_URL',
      'WAYFORPAY_PAY_URL',
    ] as const) {
      if (env.NODE_ENV === 'production' && env[key]?.startsWith('http:')) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'must use https in production',
        });
      }
    }
    if (env.FISCAL_PROVIDER === 'checkbox') {
      const paymentProviders =
        env.PAYMENT_PROVIDERS ??
        (env.NODE_ENV === 'production' ? [] : ['fake']);
      if (Object.keys(env.CHECKBOX_REGISTERS).length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['CHECKBOX_REGISTERS'],
          message:
            'is required with FISCAL_PROVIDER=checkbox (at least one register)',
        });
      } else if (
        paymentProviders.length > 0 &&
        !(CHECKBOX_ONLINE_KEY in env.CHECKBOX_REGISTERS)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['CHECKBOX_REGISTERS'],
          message: `needs the "${CHECKBOX_ONLINE_KEY}" register when PAYMENT_PROVIDERS is not empty`,
        });
      }
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.GEOCODING_PROVIDER === 'photon' && !env.PHOTON_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['PHOTON_URL'],
        message: 'is required in production with GEOCODING_PROVIDER=photon',
      });
    }
    if (channels.length > 0 && !env.STOREFRONT_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['STOREFRONT_URL'],
        message:
          'is required in production when NOTIFICATION_CHANNELS is not empty: messages link to the order',
      });
    }
    if (channels.includes('email')) {
      for (const key of ['SMTP_URL', 'MAIL_FROM'] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message:
              'is required in production when NOTIFICATION_CHANNELS has email (the default)',
          });
        }
      }
    }
    if (env.PAYMENT_PROVIDERS?.includes('fake')) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDERS'],
        message: '"fake" is not allowed in production',
      });
    }
    if (WAYFORPAY_TEST_MERCHANT.test(env.WAYFORPAY_MERCHANT_ACCOUNT ?? '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['WAYFORPAY_MERCHANT_ACCOUNT'],
        message: 'is a public test merchant, not allowed in production',
      });
    }
    if (env.RATE_LIMITS === 'off') {
      ctx.addIssue({
        code: 'custom',
        path: ['RATE_LIMITS'],
        message: '"off" is not allowed in production',
      });
    }
    if (env.FISCAL_PROVIDER === 'stub') {
      ctx.addIssue({
        code: 'custom',
        path: ['FISCAL_PROVIDER'],
        message:
          '"stub" is not allowed in production: its numbers are not fiscal numbers',
      });
    }
    if (!env.CAPTCHA_PROVIDER) {
      ctx.addIssue({
        code: 'custom',
        path: ['CAPTCHA_PROVIDER'],
        message:
          'is required in production: turnstile, or none to run without a captcha',
      });
    }
    for (const key of [
      'DATABASE_URL',
      'REDIS_URL',
      'S3_BUCKET',
      'S3_ACCESS_KEY',
      'S3_SECRET_KEY',
      'S3_PUBLIC_URL',
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'is required in production',
        });
      }
    }
  })
  .transform((env) => {
    const dev = env.NODE_ENV !== 'production';
    const s3Endpoint =
      env.S3_ENDPOINT ?? (dev ? DEVELOPMENT_S3.endpoint : undefined);
    const s3Bucket = env.S3_BUCKET ?? DEVELOPMENT_S3.bucket;
    const monitoringUrl = (key: keyof typeof DEVELOPMENT_MONITORING) =>
      (env[key] ?? (dev ? DEVELOPMENT_MONITORING[key] : undefined))?.replace(
        /\/+$/,
        '',
      );
    return {
      ...env,
      DEFAULT_LOCALE:
        exactLocale(env.DEFAULT_LOCALE, env.LOCALES) ?? env.DEFAULT_LOCALE,
      DATABASE_URL: env.DATABASE_URL ?? DEVELOPMENT_DATABASE_URL,
      REDIS_URL: env.REDIS_URL ?? DEVELOPMENT_REDIS_URL,
      TRUST_PROXY:
        env.TRUST_PROXY ??
        (env.NODE_ENV === 'production' ? (false as const) : ['loopback']),
      PAYMENT_PROVIDERS:
        env.PAYMENT_PROVIDERS ??
        (dev ? ['fake' as const] : ([] as PaymentProviderName[])),
      FISCAL_PROVIDER:
        env.FISCAL_PROVIDER ??
        (dev ? ('stub' as const) : ('none' as FiscalProviderName)),
      NOTIFICATION_CHANNELS:
        env.NOTIFICATION_CHANNELS ?? (['email'] as NotificationChannelName[]),
      // Required in production (superRefine), so the fallbacks are development only.
      CAPTCHA_PROVIDER: env.CAPTCHA_PROVIDER ?? ('none' as const),
      GEOCODING_PROVIDER:
        env.GEOCODING_PROVIDER ??
        (dev ? ('photon' as const) : ('none' as const)),
      PHOTON_URL: (env.PHOTON_URL ?? PUBLIC_PHOTON_URL).replace(/\/+$/, ''),
      SMTP_URL: env.SMTP_URL ?? DEVELOPMENT_SMTP_URL,
      MAIL_FROM: env.MAIL_FROM ?? DEVELOPMENT_MAIL_FROM,
      // Required in production with a phone channel (superRefine).
      SMS_PROVIDER: env.SMS_PROVIDER ?? ('fake' as const),
      TURBOSMS_VIBER_TRANSACTIONAL: env.TURBOSMS_VIBER_TRANSACTIONAL === 'true',
      LIQPAY_SANDBOX: env.LIQPAY_SANDBOX === 'true',
      MONOBANK_SANDBOX: env.MONOBANK_SANDBOX === 'true',
      MONOBANK_API_URL: (
        env.MONOBANK_API_URL ?? 'https://api.monobank.ua'
      ).replace(/\/+$/, ''),
      WAYFORPAY_API_URL: (
        env.WAYFORPAY_API_URL ?? 'https://api.wayforpay.com/api'
      ).replace(/\/+$/, ''),
      WAYFORPAY_PAY_URL: (
        env.WAYFORPAY_PAY_URL ?? 'https://secure.wayforpay.com/pay'
      ).replace(/\/+$/, ''),
      CHECKBOX_API_URL: (
        env.CHECKBOX_API_URL ?? 'https://api.checkbox.ua'
      ).replace(/\/+$/, ''),
      API_PUBLIC_URL: (
        env.API_PUBLIC_URL ?? (dev ? 'http://localhost:3001' : '')
      ).replace(/\/+$/, ''),
      STOREFRONT_URL: (
        env.STOREFRONT_URL ?? (dev ? 'http://localhost:3000' : '')
      ).replace(/\/+$/, ''),
      LOG_LEVEL: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
      OTEL_EXPORTER_OTLP_ENDPOINT:
        env.OTEL_EXPORTER_OTLP_ENDPOINT ??
        (env.NODE_ENV === 'development'
          ? DEVELOPMENT_OTLP_ENDPOINT
          : undefined),
      S3_ENDPOINT: s3Endpoint,
      S3_BUCKET: s3Bucket,
      S3_ACCESS_KEY: env.S3_ACCESS_KEY ?? DEVELOPMENT_S3.accessKey,
      S3_SECRET_KEY: env.S3_SECRET_KEY ?? DEVELOPMENT_S3.secretKey,
      S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE
        ? env.S3_FORCE_PATH_STYLE === 'true'
        : s3Endpoint !== undefined,
      // Required in production (superRefine), so the fallback is development only.
      S3_PUBLIC_URL: (
        env.S3_PUBLIC_URL ??
        `${s3Endpoint ?? DEVELOPMENT_S3.endpoint}/${s3Bucket}`
      ).replace(/\/+$/, ''),
      PROMETHEUS_URL: monitoringUrl('PROMETHEUS_URL'),
      GRAFANA_URL: monitoringUrl('GRAFANA_URL'),
      JAEGER_URL: monitoringUrl('JAEGER_URL'),
      MAILPIT_URL: monitoringUrl('MAILPIT_URL'),
      PGADMIN_URL: monitoringUrl('PGADMIN_URL'),
      // A page address: its trailing slash matters.
      S3_CONSOLE_URL:
        env.S3_CONSOLE_URL ??
        (dev ? DEVELOPMENT_MONITORING.S3_CONSOLE_URL : undefined),
      GRAFANA_ADMIN_USER:
        env.GRAFANA_ADMIN_USER ??
        (dev ? DEVELOPMENT_MONITORING.GRAFANA_ADMIN_USER : undefined),
      GRAFANA_ADMIN_PASSWORD:
        env.GRAFANA_ADMIN_PASSWORD ??
        (dev ? DEVELOPMENT_MONITORING.GRAFANA_ADMIN_PASSWORD : undefined),
    };
  });

export type Env = z.output<typeof envSchema>;

/** Validates raw variables; throws one error listing every problem. */
export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (result.success) return result.data;
  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${problems}`);
}
