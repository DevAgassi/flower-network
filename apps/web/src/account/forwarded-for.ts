/**
 * X-Forwarded-For to send to the API: the incoming chain plus the address this
 * server received the request from (standard proxy behaviour). The API picks
 * the client address from it using its TRUST_PROXY list, so a value forged by
 * the browser is never trusted on its own. Same helper as the admin's
 * `server/session.ts`; the apps share no runtime package for it yet.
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
