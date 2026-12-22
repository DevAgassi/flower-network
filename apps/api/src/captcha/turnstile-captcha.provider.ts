import type { CaptchaProvider, CaptchaVerdict } from './captcha-provider.js';

const SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** A visitor waits for the answer, so the wait is short. */
const REQUEST_TIMEOUT_MS = 5_000;

/**
 * Error codes that say nothing about the token: Cloudflare's own failure or a
 * problem with our key. Every other code, also an unknown one, rejects the
 * token, so a crafted token can never look like an outage.
 */
const SERVICE_ERROR_CODES = new Set([
  'internal-error',
  'missing-input-secret',
  'invalid-input-secret',
]);

export interface TurnstileOptions {
  siteKey: string;
  secretKey: string;
  /** Replaceable in tests. */
  fetch?: typeof fetch;
}

/**
 * Cloudflare Turnstile. A token lives 5 minutes and works once. The visitor's
 * address is not sent: it is optional, and a visitor who reaches Cloudflare
 * over IPv6 and us over IPv4 would look like two clients.
 */
export class TurnstileCaptchaProvider implements CaptchaProvider {
  readonly name = 'turnstile';
  readonly siteKey: string;
  private readonly secretKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: TurnstileOptions) {
    this.siteKey = options.siteKey;
    this.secretKey = options.secretKey;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async verify(token: string): Promise<CaptchaVerdict> {
    let status: number;
    let body: unknown;
    try {
      const response = await this.fetchImpl(SITEVERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret: this.secretKey, response: token }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = response.status;
      const text = await response.text();
      body = parseJson(text);
    } catch (error) {
      throw new Error(`Turnstile is unreachable: ${failureName(error)}`);
    }
    if (status >= 500 || typeof body !== 'object' || body === null) {
      throw new Error(`Turnstile answered ${status} without a verdict`);
    }

    // The status is not used below: a refused key is a 400 with error codes,
    // a rejected token is a 200.
    const answer = body as { success?: unknown; 'error-codes'?: unknown };
    if (answer.success === true) return 'passed';
    if (answer.success !== false) {
      throw new Error(`Turnstile answered ${status} without a verdict`);
    }
    const codes = Array.isArray(answer['error-codes'])
      ? answer['error-codes']
      : [];
    const serviceError = codes.find((code) => SERVICE_ERROR_CODES.has(code));
    if (serviceError) {
      throw new Error(`Turnstile did not check the token: ${serviceError}`);
    }
    return 'rejected';
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A short reason without the request: `TimeoutError`, `ECONNREFUSED` … */
function failureName(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : error.name;
}
