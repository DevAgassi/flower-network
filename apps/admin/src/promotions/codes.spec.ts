import { describe, expect, it } from 'vitest';
import {
  batchRequest,
  codesCsv,
  normalizeCode,
  parseCodeLimit,
  singleCodeRequest,
} from './codes';

describe('normalizeCode', () => {
  it('trims and upper-cases', () => {
    expect(normalizeCode('  spring-10 ')).toBe('SPRING-10');
  });
});

describe('parseCodeLimit', () => {
  it('reads empty as unlimited and rejects bad numbers', () => {
    expect(parseCodeLimit(' ')).toBeUndefined();
    expect(parseCodeLimit('3')).toBe(3);
    expect(parseCodeLimit('0')).toBeNull();
    expect(parseCodeLimit('1.5')).toBeNull();
    expect(parseCodeLimit('-2')).toBeNull();
    expect(parseCodeLimit('abc')).toBeNull();
  });
});

describe('singleCodeRequest', () => {
  it('normalizes the code and adds the limit when given', () => {
    expect(singleCodeRequest({ code: ' spring10 ', usageLimit: '' })).toEqual({
      ok: true,
      request: { code: 'SPRING10' },
    });
    expect(singleCodeRequest({ code: 'a_b-c', usageLimit: '2' })).toEqual({
      ok: true,
      request: { code: 'A_B-C', usageLimit: 2 },
    });
  });

  it('rejects a bad code or limit', () => {
    expect(singleCodeRequest({ code: 'ab', usageLimit: '' })).toEqual({
      ok: false,
      problem: 'code',
    });
    expect(singleCodeRequest({ code: '-abc', usageLimit: '' })).toEqual({
      ok: false,
      problem: 'code',
    });
    expect(singleCodeRequest({ code: 'a'.repeat(33), usageLimit: '' })).toEqual(
      { ok: false, problem: 'code' },
    );
    expect(singleCodeRequest({ code: 'a b c', usageLimit: '' })).toEqual({
      ok: false,
      problem: 'code',
    });
    expect(singleCodeRequest({ code: 'abc', usageLimit: '0' })).toEqual({
      ok: false,
      problem: 'limit',
    });
  });
});

describe('batchRequest', () => {
  it('builds the batch and omits empty options', () => {
    expect(batchRequest({ count: '50', prefix: '', usageLimit: '' })).toEqual({
      ok: true,
      request: { batch: { count: 50 } },
    });
    expect(
      batchRequest({ count: '1000', prefix: ' flyer ', usageLimit: '1' }),
    ).toEqual({
      ok: true,
      request: { batch: { count: 1000, prefix: 'FLYER', usageLimit: 1 } },
    });
  });

  it('rejects a bad count, prefix or limit', () => {
    for (const count of ['0', '1001', '', 'x', '1.5']) {
      expect(batchRequest({ count, prefix: '', usageLimit: '' })).toEqual({
        ok: false,
        problem: 'count',
      });
    }
    expect(
      batchRequest({ count: '1', prefix: 'A'.repeat(11), usageLimit: '' }),
    ).toEqual({ ok: false, problem: 'prefix' });
    expect(batchRequest({ count: '1', prefix: 'A-B', usageLimit: '' })).toEqual(
      { ok: false, problem: 'prefix' },
    );
    expect(batchRequest({ count: '1', prefix: '', usageLimit: '0' })).toEqual({
      ok: false,
      problem: 'limit',
    });
  });
});

describe('codesCsv', () => {
  it('writes a header and one row per code', () => {
    expect(
      codesCsv([
        { code: 'AAA111', usageLimit: 1 },
        { code: 'BBB222', usageLimit: null },
      ]),
    ).toBe('code,usage_limit\r\nAAA111,1\r\nBBB222,\r\n');
  });

  it('is only the header for no codes', () => {
    expect(codesCsv([])).toBe('code,usage_limit\r\n');
  });
});
