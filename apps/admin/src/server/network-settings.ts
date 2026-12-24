import type { ApiSchemas } from '@flower/api-client';
import { requestApi } from './api';

// Server only: the network settings (currency, time zone…) as the API reports
// them, kept in this process for a minute. Other instances catch up within
// that minute; this instance drops its copy after the owner saves.

export type NetworkSettings = ApiSchemas['Settings'];

const TTL_MS = 60_000;
/** After a failed refresh the last known value is served this long before the API is asked again. */
const RETRY_MS = 5_000;

let cached: { value: NetworkSettings; expiresAt: number } | undefined;
let loading: Promise<NetworkSettings> | undefined;
/** Bumped by `dropSettingsCache()`: a load started before the drop must not store its older answer. */
let generation = 0;

async function load(): Promise<NetworkSettings> {
  const started = generation;
  try {
    const { data, response } = await requestApi().GET('/settings');
    if (!data) throw new Error(`API responded ${response.status}`);
    if (started === generation) {
      // Settings nobody has confirmed yet are asked for every time: an old
      // "not confirmed" would send the owner back into the setup (PLT-18).
      const ttl = data.configuredAt === null ? 0 : TTL_MS;
      cached = { value: data, expiresAt: Date.now() + ttl };
    }
    return data;
  } catch (error) {
    // A short API outage must not take the admin (login page included) down:
    // keep serving the last known settings and retry a little later.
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

/** Forgets the cached settings: the next read asks the API. */
export function dropSettingsCache(): void {
  generation += 1;
  cached = undefined;
  loading = undefined;
}
