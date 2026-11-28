import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Tells Express which proxies to believe: `request.ip` becomes the client
 * address from X-Forwarded-For when the request came through a listed hop,
 * and a header from any other peer is ignored. `false` always uses the socket.
 */
export function applyTrustProxy(
  app: NestExpressApplication,
  value: string[] | false,
): void {
  app.set('trust proxy', value);
}
