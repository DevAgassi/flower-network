/** Mirrors `COUPON_CODE_PATTERN`, `MAX_CODE_BATCH` and the batch prefix of apps/api/src/pricing/promotions.contract.ts. */
export const COUPON_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
export const PREFIX_PATTERN = /^[A-Z0-9]{0,10}$/;
export const MAX_CODE_BATCH = 1000;

/** What the API stores: trimmed and upper case. */
export function normalizeCode(text: string): string {
  return text.trim().toUpperCase();
}

const WHOLE = /^[0-9]+$/;

/** Empty = unlimited (`undefined`); otherwise a whole number >= 1; `null` when it is neither. */
export function parseCodeLimit(text: string): number | undefined | null {
  const value = text.trim();
  if (value === '') return undefined;
  if (!WHOLE.test(value)) return null;
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit >= 1 ? limit : null;
}

export type CodeProblem = 'code' | 'limit' | 'count' | 'prefix';

export type SingleCodeRequest = { code: string; usageLimit?: number };
export type BatchRequest = {
  batch: { count: number; prefix?: string; usageLimit?: number };
};

/** The request to add one code, or what is wrong with the input. */
export function singleCodeRequest(input: {
  code: string;
  usageLimit: string;
}):
  | { ok: true; request: SingleCodeRequest }
  | { ok: false; problem: CodeProblem } {
  const code = normalizeCode(input.code);
  if (!COUPON_CODE_PATTERN.test(code)) return { ok: false, problem: 'code' };
  const limit = parseCodeLimit(input.usageLimit);
  if (limit === null) return { ok: false, problem: 'limit' };
  return {
    ok: true,
    request: limit === undefined ? { code } : { code, usageLimit: limit },
  };
}

/** The request to generate a batch, or what is wrong with the input. */
export function batchRequest(input: {
  count: string;
  prefix: string;
  usageLimit: string;
}): { ok: true; request: BatchRequest } | { ok: false; problem: CodeProblem } {
  const countText = input.count.trim();
  const count = WHOLE.test(countText) ? Number(countText) : 0;
  if (count < 1 || count > MAX_CODE_BATCH) {
    return { ok: false, problem: 'count' };
  }
  const prefix = normalizeCode(input.prefix);
  if (!PREFIX_PATTERN.test(prefix)) return { ok: false, problem: 'prefix' };
  const limit = parseCodeLimit(input.usageLimit);
  if (limit === null) return { ok: false, problem: 'limit' };
  return {
    ok: true,
    request: {
      batch: {
        count,
        ...(prefix === '' ? {} : { prefix }),
        ...(limit === undefined ? {} : { usageLimit: limit }),
      },
    },
  };
}

/** CSV of codes: a header and one row per code (code, usage limit; empty = unlimited). Rows end with CRLF. */
export function codesCsv(
  codes: readonly { code: string; usageLimit: number | null }[],
): string {
  const rows = codes.map(
    ({ code, usageLimit }) => `${code},${usageLimit ?? ''}`,
  );
  return ['code,usage_limit', ...rows].join('\r\n') + '\r\n';
}
