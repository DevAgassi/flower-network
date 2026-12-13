/** Pure helpers of the fiscal screens: filter values, the filter -> search mapping, state badge variants. */
import type {
  FiscalDocumentKind,
  FiscalDocumentState,
  FiscalRegister,
} from '#/server/fiscal.functions';

export const FISCAL_KINDS = [
  'shift_open',
  'sale',
  'return',
  'cash_in',
  'cash_out',
  'shift_close',
] as const satisfies readonly FiscalDocumentKind[];

export const FISCAL_STATES = [
  'pending',
  'registered',
  'failed',
] as const satisfies readonly FiscalDocumentState[];

export const FISCAL_REGISTERS = [
  'counter',
  'online',
] as const satisfies readonly FiscalRegister[];

export const STATE_VARIANTS = {
  pending: 'outline',
  registered: 'secondary',
  failed: 'destructive',
} as const satisfies Record<
  FiscalDocumentState,
  'default' | 'outline' | 'secondary' | 'destructive'
>;

export interface FiscalSearch {
  locationId?: string | undefined;
  cashShiftId?: string | undefined;
  onlineShiftId?: string | undefined;
  register?: FiscalRegister | undefined;
  orderId?: string | undefined;
  state?: FiscalDocumentState | undefined;
  kind?: FiscalDocumentKind | undefined;
}

/** The select value (`'all'` or a concrete one) as a search value: `undefined` for "all" and unknown values. */
export function pickFilter<T extends string>(
  value: string,
  allowed: readonly T[],
): T | undefined {
  return (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/** Whether any filter narrows the list. */
export function hasFilters(search: FiscalSearch): boolean {
  return (
    search.locationId !== undefined ||
    search.cashShiftId !== undefined ||
    search.onlineShiftId !== undefined ||
    search.register !== undefined ||
    search.orderId !== undefined ||
    search.state !== undefined ||
    search.kind !== undefined
  );
}

/** The same filters without the shift and order (the "clear" action of the active filters). */
export function withoutScope(search: FiscalSearch): FiscalSearch {
  return {
    ...search,
    cashShiftId: undefined,
    onlineShiftId: undefined,
    orderId: undefined,
  };
}

/** Whether a pending document shows its attempt counter and last error. */
export function showsRetryInfo(document: {
  state: FiscalDocumentState;
  attempts: number;
  lastError: string | null;
}): boolean {
  return (
    document.state === 'pending' &&
    (document.attempts > 0 || document.lastError !== null)
  );
}
