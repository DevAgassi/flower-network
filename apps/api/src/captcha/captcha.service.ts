import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { Counter, Registry } from '@prometheus-io/client';
import { CAPTCHA_PROVIDER, type CaptchaProvider } from './captcha-provider.js';

/** One log line per this many milliseconds while the service fails. */
const FAILURE_LOG_INTERVAL_MS = 60_000;

/** Metric of the checks; a singleton, so it registers once. */
@Injectable()
export class CaptchaMetrics {
  readonly checks: Counter<'result'>;

  constructor(registry: Registry) {
    this.checks = new Counter({
      name: 'captcha_checks_total',
      help: 'Captcha checks by result; unavailable = let through unchecked',
      labelNames: ['result'],
      registers: [registry],
    });
  }
}

/** Tells people from scripts on public forms (IAM-04). */
@Injectable()
export class Captcha {
  private readonly logger = new Logger(Captcha.name);
  private lastFailureLog = -Infinity;

  constructor(
    @Inject(CAPTCHA_PROVIDER) private readonly provider: CaptchaProvider | null,
    private readonly metrics: CaptchaMetrics,
  ) {}

  /** What the browser needs to show the widget. */
  widget(): { provider: 'none' | 'turnstile'; siteKey: string | null } {
    return {
      provider: this.provider?.name ?? 'none',
      siteKey: this.provider?.siteKey ?? null,
    };
  }

  /**
   * Throws `403` unless the token passes; does nothing when the captcha is
   * off. The token is spent, so call it after every check that can refuse
   * the request without side effects.
   *
   * When the service gives no verdict the request goes through: the rate
   * limits still hold, and nobody could sign in during an outage of a third
   * party. A missing token is refused in any case.
   */
  async assertHuman(token: string | undefined): Promise<void> {
    if (!this.provider) return;
    let result: 'passed' | 'rejected' | 'unavailable' = 'rejected';
    if (token) {
      try {
        result = await this.provider.verify(token);
      } catch (error) {
        result = 'unavailable';
        this.logFailure(error);
      }
    }
    this.metrics.checks.inc({ result });
    if (result === 'rejected') {
      throw new ForbiddenException('Captcha check failed');
    }
  }

  private logFailure(error: unknown): void {
    const now = Date.now();
    if (now - this.lastFailureLog < FAILURE_LOG_INTERVAL_MS) return;
    this.lastFailureLog = now;
    this.logger.error(
      `Captcha not checked, requests go through: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
}
