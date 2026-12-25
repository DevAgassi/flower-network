import { Inject, Injectable, Logger } from '@nestjs/common';
import { Counter, Registry } from '@prometheus-io/client';
import { SettingsService } from '../settings/settings.service.js';
import {
  type FoundAddress,
  GEOCODER,
  type Geocoder,
  type GeoPoint,
} from './geocoder.js';

/** Suggestions shown under the field. */
const MAX_SUGGESTIONS = 5;

/** After this many failures in a row the service is left alone for a while. */
const FAILURES_TO_PAUSE = 3;
const PAUSE_MS = 30_000;

/** Metric of the requests; a singleton, so it registers once. */
@Injectable()
export class GeocodingMetrics {
  readonly requests: Counter<'operation' | 'result'>;

  constructor(registry: Registry) {
    this.requests = new Counter({
      name: 'geocoding_requests_total',
      help: 'Requests to the address search service by operation and result; paused = not sent after failures',
      labelNames: ['operation', 'result'],
      registers: [registry],
    });
  }
}

/**
 * Address search of the delivery forms. It is a help and never a condition:
 * without an answer both methods return null, and the customer types the
 * address and places the pin by hand. Addresses are never logged.
 */
@Injectable()
export class Geocoding {
  private readonly logger = new Logger(Geocoding.name);
  private failures = 0;
  private pausedUntil = 0;

  constructor(
    @Inject(GEOCODER) private readonly geocoder: Geocoder | null,
    private readonly settings: SettingsService,
    private readonly metrics: GeocodingMetrics,
  ) {}

  /** Addresses of the network's country; null without an answer. */
  async search(text: string, near?: GeoPoint): Promise<FoundAddress[] | null> {
    const { geocoder } = this;
    if (!geocoder) return null;
    const { country } = await this.settings.get();
    const answer = await this.ask('search', () =>
      geocoder.search(text, { country, near }),
    );
    return answer && answer.value.slice(0, MAX_SUGGESTIONS);
  }

  /** `address: null` when nothing is close; null without an answer. */
  async reverse(
    point: GeoPoint,
  ): Promise<{ address: FoundAddress | null } | null> {
    const { geocoder } = this;
    if (!geocoder) return null;
    const answer = await this.ask('reverse', () => geocoder.reverse(point));
    return answer && { address: answer.value };
  }

  /** Wrapped, because null is a valid answer of `reverse`. */
  private async ask<T>(
    operation: 'search' | 'reverse',
    request: () => Promise<T>,
  ): Promise<{ value: T } | null> {
    if (Date.now() < this.pausedUntil) {
      this.metrics.requests.inc({ operation, result: 'paused' });
      return null;
    }
    try {
      const value = await request();
      this.failures = 0;
      this.metrics.requests.inc({ operation, result: 'answered' });
      return { value };
    } catch (error) {
      this.metrics.requests.inc({ operation, result: 'failed' });
      if (++this.failures >= FAILURES_TO_PAUSE) {
        this.failures = 0;
        this.pausedUntil = Date.now() + PAUSE_MS;
        this.logger.warn(
          `Address search is paused for ${PAUSE_MS / 1000} s: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
      return null;
    }
  }
}
