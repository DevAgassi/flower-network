import { createMiddleware, createStart } from '@tanstack/react-start';
import {
  setResponseHeader,
  setResponseStatus,
} from '@tanstack/react-start/server';
import {
  RETRY_AFTER_SECONDS,
  isApiRateLimited,
  isApiUnavailable,
} from '#/lib/api.server';

/**
 * Runs around every server function. An error that leaves a function because
 * the API is unavailable turns the response into `503` + `Retry-After`; one
 * because the API rate-limited the visitor (`ApiRateLimitedError`) into `429`
 * + the API's `Retry-After`. During SSR this overrides the router's `500`. The status is set here and not where
 * the API call fails, so a failure that a caller handles (the `/` redirect
 * falling back to DEFAULT_LOCALE) keeps its own status.
 */
const apiUnavailableMiddleware = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    try {
      return await next();
    } catch (error) {
      if (isApiUnavailable(error)) {
        setResponseStatus(503);
        setResponseHeader('Retry-After', String(RETRY_AFTER_SECONDS));
      } else if (isApiRateLimited(error)) {
        setResponseStatus(429);
        setResponseHeader('Retry-After', String(error.retryAfterSeconds));
      }
      throw error;
    }
  },
);

export const startInstance = createStart(() => ({
  functionMiddleware: [apiUnavailableMiddleware],
}));
