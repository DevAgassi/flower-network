import { BadRequestException } from '@nestjs/common';
import { toMoney } from '../openapi/money.contract.js';
import {
  type AnalyticsFiguresDto,
  DEFAULT_DASHBOARD_DAYS,
  MAX_DASHBOARD_DAYS,
} from './analytics.contract.js';

/**
 * Pure helpers of the owner dashboard (ANL-03): the period and the figures.
 * Business dates are plain `YYYY-MM-DD` strings; date arithmetic runs on UTC
 * midnights, so it never meets a daylight-saving shift.
 */

const DAY_MS = 86_400_000;

function toEpochDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function fromEpochDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromEpochDay(toEpochDay(date) + days);
}

/** Every date from `from` to `to`, both included, oldest first. */
export function eachDate(from: string, to: string): string[] {
  const first = toEpochDay(from);
  const count = toEpochDay(to) - first + 1;
  return Array.from({ length: Math.max(count, 0) }, (_, i) =>
    fromEpochDay(first + i),
  );
}

/**
 * Earliest and latest business date a request may name: a valid ISO date
 * outside them (year 0, 9999-12-31 + 1 day) would fail in PostgreSQL.
 */
export const MIN_BUSINESS_DATE = '2000-01-01';
export const MAX_BUSINESS_DATE = '2099-12-31';

/**
 * The period of a request: `to` defaults to today, `from` to
 * `DEFAULT_DASHBOARD_DAYS - 1` days before `to`. `400` when a date is
 * outside `MIN_BUSINESS_DATE`..`MAX_BUSINESS_DATE`, `from` is after `to` or
 * the period is longer than `MAX_DASHBOARD_DAYS`.
 */
export function resolvePeriod(
  query: { from?: string; to?: string },
  today: string,
): { from: string; to: string } {
  const to = query.to ?? today;
  const from = query.from ?? addDays(to, -(DEFAULT_DASHBOARD_DAYS - 1));
  // ISO dates compare correctly as strings.
  for (const date of [from, to]) {
    if (date < MIN_BUSINESS_DATE || date > MAX_BUSINESS_DATE) {
      throw new BadRequestException(
        `Dates must be between ${MIN_BUSINESS_DATE} and ${MAX_BUSINESS_DATE}`,
      );
    }
  }
  const days = toEpochDay(to) - toEpochDay(from) + 1;
  if (days < 1) {
    throw new BadRequestException('`from` must not be after `to`');
  }
  if (days > MAX_DASHBOARD_DAYS) {
    throw new BadRequestException(
      `The period must not be longer than ${MAX_DASHBOARD_DAYS} days`,
    );
  }
  return { from, to };
}

/** Raw sums of one group (a day, a store or the whole period). */
export interface FigureSums {
  ordersCount: bigint;
  itemsQty: bigint;
  goodsRevenue: bigint;
  shippingRevenue: bigint;
  cost: bigint;
  returnsCount: bigint;
  returnedValue: bigint;
  returnedCost: bigint;
  wasteQty: bigint;
  wasteCost: bigint;
}

export function emptySums(): FigureSums {
  return {
    ordersCount: 0n,
    itemsQty: 0n,
    goodsRevenue: 0n,
    shippingRevenue: 0n,
    cost: 0n,
    returnsCount: 0n,
    returnedValue: 0n,
    returnedCost: 0n,
    wasteQty: 0n,
    wasteCost: 0n,
  };
}

/** Adds `part` into `into`, field by field. */
export function addSums(into: FigureSums, part: Partial<FigureSums>): void {
  for (const key of Object.keys(part) as (keyof FigureSums)[]) {
    into[key] += part[key] ?? 0n;
  }
}

/**
 * Sums plus the derived figures (docs/modules/analytics/README.md):
 * net revenue = goods revenue - returned value, cost of sales = cost -
 * returned cost, margin = net revenue - cost of sales. Shipping and waste
 * stay apart.
 */
export function toFigures(sums: FigureSums): AnalyticsFiguresDto {
  const netRevenue = sums.goodsRevenue - sums.returnedValue;
  const costOfSales = sums.cost - sums.returnedCost;
  return {
    ordersCount: Number(sums.ordersCount),
    itemsQty: Number(sums.itemsQty),
    goodsRevenue: toMoney(sums.goodsRevenue),
    shippingRevenue: toMoney(sums.shippingRevenue),
    cost: toMoney(sums.cost),
    returnsCount: Number(sums.returnsCount),
    returnedValue: toMoney(sums.returnedValue),
    returnedCost: toMoney(sums.returnedCost),
    wasteQty: Number(sums.wasteQty),
    wasteCost: toMoney(sums.wasteCost),
    netRevenue: toMoney(netRevenue),
    costOfSales: toMoney(costOfSales),
    margin: toMoney(netRevenue - costOfSales),
  };
}

/** `ageHours / qty` rounded half up to one decimal; 0 without pieces. */
export function averageAge(ageHours: bigint, qty: bigint): number {
  if (qty <= 0n) return 0;
  return Number((ageHours * 20n + qty) / (2n * qty)) / 10;
}
