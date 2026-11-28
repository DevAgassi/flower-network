// Pure helpers for the session cookie and X-Forwarded-For. No framework imports,
// so they are unit-tested directly.

/** Absolute session lifetime of the API (docs/modules/identity/sessions.md): the cookie never outlives it. */
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/** `__Host-` forces Secure, Path=/ and no Domain; it needs HTTPS, so only in production. */
export function sessionCookieName(nodeEnv: string): string {
  return nodeEnv === 'production' ? '__Host-session' : 'session';
}

export function sessionCookieOptions(nodeEnv: string) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: nodeEnv === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

/**
 * X-Forwarded-For to send to the API: the incoming chain plus the address this
 * server received the request from (standard proxy behaviour). The API picks the
 * client address from it using its TRUST_PROXY list, so a value forged by the
 * browser is never trusted on its own.
 */
export function forwardedFor(
  incoming: string | undefined,
  peer: string | undefined,
): string | undefined {
  const chain = (incoming ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (peer) chain.push(peer);
  return chain.length ? chain.join(', ') : undefined;
}
