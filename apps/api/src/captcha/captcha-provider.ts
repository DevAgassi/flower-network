/** What a captcha service says about a visitor's token. */
export type CaptchaVerdict = 'passed' | 'rejected';

/**
 * A captcha service (IAM-04). The browser widget gives the visitor a one-time
 * token; the provider checks it with the service.
 */
export interface CaptchaProvider {
  readonly name: 'turnstile';
  /** Public key the browser widget is rendered with. */
  readonly siteKey: string;
  /**
   * Checks a token and spends it. Every answer about the token itself is a
   * verdict. Throws only when the service gave none (unreachable, its own
   * error, our key refused): a visitor must not be able to cause that,
   * because the caller then lets the request through. The message holds no
   * secret and no token.
   */
  verify(token: string): Promise<CaptchaVerdict>;
}

/** The configured `CaptchaProvider`, or null with `CAPTCHA_PROVIDER=none`. */
export const CAPTCHA_PROVIDER = Symbol('CAPTCHA_PROVIDER');
