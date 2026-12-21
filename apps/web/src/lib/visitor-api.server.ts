import { getRequestHeader, getRequestIP } from '@tanstack/react-start/server';
import { type ApiClientOptions, apiClient } from './api.server';
import { forwardedFor } from './forwarded-for';

// Server only. Never re-export from a `*.functions.ts` file.

/**
 * `X-Forwarded-For` for the current visitor's request, or none outside a
 * request (a cache refreshed at startup has no visitor).
 */
function visitorHeaders(): Record<string, string> {
  try {
    const xff = forwardedFor(
      getRequestHeader('x-forwarded-for'),
      getRequestIP(),
    );
    return xff ? { 'X-Forwarded-For': xff } : {};
  } catch {
    // No request context: send nothing, the call still works.
    return {};
  }
}

/**
 * The API client for a call made while serving a visitor's request. Always
 * sends `X-Forwarded-For`, so the API sees (and rate-limits) the visitor's
 * address, not the storefront server's: every visitor would otherwise share
 * one limit. In production the API's `TRUST_PROXY` must list this server.
 * Outside a request it sends no header.
 */
export function visitorApi(options: ApiClientOptions = {}) {
  return apiClient({
    ...options,
    headers: { ...visitorHeaders(), ...(options.headers as object) },
  });
}
