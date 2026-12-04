import { describe, expect, it } from 'vitest';
import { forwardedFor } from './forwarded-for';

describe('forwardedFor', () => {
  it('appends the peer to the incoming chain', () => {
    expect(forwardedFor('203.0.113.7, 10.0.0.2', '10.0.0.3')).toBe(
      '203.0.113.7, 10.0.0.2, 10.0.0.3',
    );
  });

  it('uses the peer alone without an incoming chain', () => {
    expect(forwardedFor(undefined, '203.0.113.7')).toBe('203.0.113.7');
    expect(forwardedFor('', '203.0.113.7')).toBe('203.0.113.7');
  });

  it('keeps the incoming chain when the peer is unknown', () => {
    expect(forwardedFor(' 203.0.113.7 ,, ', undefined)).toBe('203.0.113.7');
  });

  it('gives nothing when both are missing', () => {
    expect(forwardedFor(undefined, undefined)).toBeUndefined();
  });
});
