import type { ApiSchemas } from '@flower/api-client';
import { visitorApi } from '#/lib/visitor-api.server';

// Server only: the network settings (time zone, currency, default language)
// from the public `GET /settings`, kept in this process for a minute.

export type NetworkSettings = ApiSchemas['Settings'];

const TTL_MS = 60_000;
/** After a failed refresh the last known value is served this long before the API is asked again. */
const RETRY_MS = 5_000;

let cached: { value: NetworkSettings; expiresAt: number } | undefined;
let loading: Promise<NetworkSettings> | undefined;

async function load(): Promise<NetworkSettings> {
  // Shared by every visitor: the refresh is made for whoever misses the cache;
  // outside a request (no visitor) no X-Forwarded-For is sent.
  const api = visitorApi();
  try {
    const { data, response } = await api.GET('/settings');
    if (!data) throw new Error(`API responded ${response.status}`);
    cached = { value: data, expiresAt: Date.now() + TTL_MS };
    return data;
  } catch (error) {
    // A short API outage must not take the storefront down: keep serving the
    // last known settings and retry a little later, so requests do not each
    // wait for a failing API call.
    if (cached) {
      cached.expiresAt = Date.now() + RETRY_MS;
      return cached.value;
    }
    throw error;
  }
}

/** The settings, from the cache while it is fresh. Throws when the API is unreachable and nothing was cached yet. */
export function getNetworkSettings(): Promise<NetworkSettings> {
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.value);
  }
  // One request for concurrent callers.
  loading ??= load().finally(() => {
    loading = undefined;
  });
  return loading;
}
