import { Registry } from '@prometheus-io/client';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../config/app-config.module.js';
import type { Database } from '../database/database.module.js';
import { LedgerReconciliation } from './ledger-reconciliation.service.js';

/** A database whose "last completed run" query answers from `answers`, one per call. */
function fakeDb(answers: (() => Promise<unknown[]>)[]): Database {
  const limit = vi.fn(() => answers.shift()!());
  const chain = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit,
  };
  return { select: () => chain } as unknown as Database;
}

const config = (relay: 'on' | 'off') =>
  ({ get: () => relay }) as unknown as AppConfigService;

const run = {
  id: '0193a0a0-0000-7000-8000-000000000001',
  status: 'mismatch',
  checks: [
    { name: 'stock_equals_ledger', violations: 2, samples: [] },
    { name: 'qty_after_chain', violations: 0, samples: [] },
    { name: 'not_a_ledger_check', violations: 9, samples: [] },
  ],
  error: null,
  startedAt: new Date('2026-12-13T04:00:00Z'),
  finishedAt: new Date('2026-12-13T04:00:05Z'),
};

describe('LedgerReconciliation metrics', () => {
  it('exports the last completed run and only known checks as labels', async () => {
    const registry = new Registry();
    const service = new LedgerReconciliation(
      fakeDb([async () => [run]]),
      config('on'),
      registry,
    );
    service.onModuleInit();
    const text = await registry.metrics();
    expect(text).toContain(
      'inventory_ledger_mismatches{check="stock_equals_ledger"} 2',
    );
    expect(text).toContain(
      'inventory_ledger_mismatches{check="qty_after_chain"} 0',
    );
    expect(text).not.toContain('not_a_ledger_check');
    expect(text).toContain(
      'inventory_ledger_reconciliation_last_completed_timestamp_seconds 1797134405',
    );
    expect(text).toContain(
      'inventory_ledger_reconciliations_total{result="skipped"} 0',
    );
  });

  it('keeps the last values when the database cannot be read', async () => {
    const registry = new Registry();
    const service = new LedgerReconciliation(
      fakeDb([
        async () => [run],
        () => Promise.reject(new Error('connection refused')),
      ]),
      config('on'),
      registry,
    );
    service.onModuleInit();
    await registry.metrics();
    const text = await registry.metrics();
    expect(text).toContain(
      'inventory_ledger_mismatches{check="stock_equals_ledger"} 2',
    );
    expect(text).toContain(
      'inventory_ledger_reconciliation_last_completed_timestamp_seconds 1797134405',
    );
  });

  it('registers no gauges where the relay is off', async () => {
    const registry = new Registry();
    const service = new LedgerReconciliation(
      fakeDb([]),
      config('off'),
      registry,
    );
    service.onModuleInit();
    const text = await registry.metrics();
    expect(text).not.toContain('inventory_ledger_mismatches');
    expect(await service.run()).toBeNull();
  });
});
