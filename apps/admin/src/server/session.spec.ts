import { describe, expect, it } from 'vitest';
import {
  SESSION_MAX_AGE_SECONDS,
  forwardedFor,
  sessionCookieName,
  sessionCookieOptions,
} from './session';

describe('sessionCookieName', () => {
  it('uses the __Host- prefix only in production', () => {
    expect(sessionCookieName('production')).toBe('__Host-session');
    expect(sessionCookieName('development')).toBe('session');
    expect(sessionCookieName('test')).toBe('session');
  });
});

describe('sessionCookieOptions', () => {
  it('is httpOnly, strict, site-wide and lives as long as the API session', () => {
    expect(sessionCookieOptions('production')).toEqual({
      httpOnly: true,
      sameSite: 'strict',
      secure: true,
      path: '/',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    expect(SESSION_MAX_AGE_SECONDS).toBe(604_800);
  });

  it('is not Secure outside production (no HTTPS locally)', () => {
    expect(sessionCookieOptions('development').secure).toBe(false);
    expect(sessionCookieOptions('development').httpOnly).toBe(true);
  });
});

describe('forwardedFor', () => {
  it('appends the peer to the incoming chain', () => {
    expect(forwardedFor('203.0.113.7, 10.0.0.2', '10.0.0.3')).toBe(
      '203.0.113.7, 10.0.0.2, 10.0.0.3',
    );
  });

  it('starts a chain with the peer when there is no incoming header', () => {
    expect(forwardedFor(undefined, '203.0.113.7')).toBe('203.0.113.7');
    expect(forwardedFor('', '203.0.113.7')).toBe('203.0.113.7');
  });

  it('keeps the incoming chain when the peer is unknown', () => {
    expect(forwardedFor(' 203.0.113.7 ,, ', undefined)).toBe('203.0.113.7');
  });

  it('is undefined when there is nothing to forward', () => {
    expect(forwardedFor(undefined, undefined)).toBeUndefined();
    expect(forwardedFor(' , ', undefined)).toBeUndefined();
  });
});
