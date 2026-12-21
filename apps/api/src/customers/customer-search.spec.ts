import { describe, expect, it } from 'vitest';
import { phoneDigits } from './customer-search.js';

describe('phoneDigits', () => {
  it('keeps only the digits, whatever the spacing', () => {
    expect(phoneDigits('050 000')).toBe('050000');
    expect(phoneDigits('+380 (50) 000')).toBe('38050000');
  });

  it('is null below three digits', () => {
    expect(phoneDigits('ab12')).toBeNull();
    expect(phoneDigits('')).toBeNull();
  });
});
