import { exactLocale, isCashRoundingStep } from '@flower/i18n';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { MoneySourceRegistry } from './money-source.registry.js';
import { type Settings, settings } from './settings.schema.js';

export const CURRENCY_LOCKED = 'currency_locked';

export interface SettingsChanges {
  currency?: string;
  country?: string;
  timeZone?: string;
  defaultLocale?: string | null;
  cashRoundingStep?: number | null;
  posDiscountLimitPercent?: number;
}

export interface SettingsView extends Settings {
  currencyLocked: boolean;
}

/**
 * Resolves a requested default locale against the deployed LOCALES: null stays
 * null, a match is returned as spelled in LOCALES, anything else is an error.
 */
export function resolveDefaultLocale(
  value: string | null,
  locales: readonly string[],
): string | null {
  if (value === null) return null;
  const stored = exactLocale(value, locales);
  if (stored === undefined) {
    throw new BadRequestException(
      `Unsupported locale; supported: ${locales.join(', ')}`,
    );
  }
  return stored;
}

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfigService,
    private readonly moneySources: MoneySourceRegistry,
  ) {}

  /** The network settings, for other modules and `GET /settings`. */
  async get(): Promise<SettingsView> {
    return {
      ...(await this.read()),
      currencyLocked: await this.moneySources.hasMoney(),
    };
  }

  /**
   * The settings row alone, without the costly `currencyLocked` check; on
   * `tx` when given, so a caller inside a transaction needs no second
   * connection from the pool.
   */
  async read(tx?: Transaction): Promise<Settings> {
    const [row] = await (tx ?? this.db).select().from(settings).limit(1);
    if (!row) throw new Error('The settings row is missing (migration?)');
    return row;
  }

  async update(
    changes: SettingsChanges,
    userId: string,
  ): Promise<SettingsView> {
    const defaultLocale =
      changes.defaultLocale === undefined
        ? undefined
        : resolveDefaultLocale(
            changes.defaultLocale,
            this.config.get('LOCALES', { infer: true }),
          );
    await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(settings).for('update').limit(1);
      if (!current) throw new Error('The settings row is missing (migration?)');
      if (
        changes.currency !== undefined &&
        changes.currency !== current.currency &&
        (await this.moneySources.hasMoney())
      ) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: CURRENCY_LOCKED,
          message:
            'The currency cannot be changed after money has been recorded',
        });
      }
      const currency = changes.currency ?? current.currency;
      const cashRoundingStep =
        changes.cashRoundingStep === undefined
          ? current.cashRoundingStep
          : changes.cashRoundingStep;
      if (
        cashRoundingStep !== null &&
        !isCashRoundingStep(cashRoundingStep, currency)
      ) {
        throw new BadRequestException(
          `Cash rounding step ${cashRoundingStep} does not fit ${currency}: it must divide one major unit and be above 1`,
        );
      }
      const now = new Date();
      await tx
        .update(settings)
        .set({
          ...(changes.currency !== undefined && { currency: changes.currency }),
          ...(changes.country !== undefined && { country: changes.country }),
          ...(changes.timeZone !== undefined && { timeZone: changes.timeZone }),
          ...(defaultLocale !== undefined && { defaultLocale }),
          ...(changes.cashRoundingStep !== undefined && {
            cashRoundingStep: changes.cashRoundingStep,
          }),
          ...(changes.posDiscountLimitPercent !== undefined && {
            posDiscountLimitPercent: changes.posDiscountLimitPercent,
          }),
          configuredAt: current.configuredAt ?? now,
          updatedAt: now,
          updatedBy: userId,
        })
        .where(eq(settings.id, current.id));
    });
    return this.get();
  }
}
