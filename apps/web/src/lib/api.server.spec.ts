import { describe, expect, it, vi } from 'vitest';

vi.mock('#/env.server', () => ({
  getServerEnv: () => ({ API_URL: 'http://api.test' }),
}));

import {
  ApiRateLimitedError,
  ApiUnavailableError,
  RETRY_AFTER_SECONDS,
  apiClient,
  apiFailure,
  isApiRateLimited,
  isApiUnavailable,
} from './api.server';

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// A real fetch holds its request while in flight; the fake must too, or the
// request and its signal can be garbage-collected before the abort fires.
const inFlight: Request[] = [];

/** A fetch that never answers but rejects when its request is aborted. */
const hangingFetch = (request: Request) =>
  new Promise<Response>((_, reject) => {
    inFlight.push(request);
    // Like a real fetch: an already aborted request rejects at once.
    if (request.signal.aborted) reject(request.signal.reason);
    request.signal.addEventListener('abort', () =>
      reject(request.signal.reason),
    );
  });

describe('apiClient', () => {
  it('returns the data of a 200', async () => {
    const api = apiClient({ fetch: async () => json(200, { ok: true }) });
    const { data } = await api.GET('/health' as never);
    expect(data).toEqual({ ok: true });
  });

  it('throws ApiUnavailableError on a network error', async () => {
    const api = apiClient({
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    const error = await api.GET('/health' as never).catch((e: unknown) => e);
    expect(isApiUnavailable(error)).toBe(true);
    expect((error as ApiUnavailableError).message).toContain('GET /health');
    expect((error as ApiUnavailableError).cause).toBeInstanceOf(TypeError);
  });

  it.each([502, 503, 504])(
    'throws ApiUnavailableError on %i',
    async (status) => {
      const api = apiClient({ fetch: async () => json(status) });
      await expect(api.GET('/health' as never)).rejects.toBeInstanceOf(
        ApiUnavailableError,
      );
    },
  );

  it('returns a 500 normally', async () => {
    const api = apiClient({ fetch: async () => json(500, { message: 'bug' }) });
    const { data, error, response } = await api.GET('/health' as never);
    expect(data).toBeUndefined();
    expect(error).toEqual({ message: 'bug' });
    expect(response.status).toBe(500);
  });

  it('aborts a GET slower than the timeout', async () => {
    const api = apiClient({ timeoutMs: 20, fetch: hangingFetch });
    await expect(api.GET('/health' as never)).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('aborts a HEAD slower than the timeout', async () => {
    const api = apiClient({ timeoutMs: 20, fetch: hangingFetch });
    await expect(api.HEAD('/health' as never)).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('aborts a GET whose body stalls after the headers', async () => {
    const api = apiClient({
      timeoutMs: 20,
      fetch: async (request: Request) => {
        inFlight.push(request);
        // Headers now, a body that never ends until the request is aborted.
        const body = new ReadableStream<Uint8Array>({
          start(stream) {
            stream.enqueue(new TextEncoder().encode('{"ok":'));
            request.signal.addEventListener('abort', () =>
              stream.error(request.signal.reason),
            );
          },
        });
        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const error = await api.GET('/health' as never).catch((e: unknown) => e);
    expect(isApiUnavailable(error)).toBe(true);
    expect((error as Error).message).toContain('timed out reading the answer');
  });

  it('does not abort a GET that finished before the timeout', async () => {
    const api = apiClient({
      timeoutMs: 20,
      fetch: async () => json(200, { ok: true }),
    });
    const { data } = await api.GET('/health' as never);
    // Past the timeout: a timer left running must not break anything.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(data).toEqual({ ok: true });
  });

  it('rethrows the caller abort, not ApiUnavailableError', async () => {
    const caller = new AbortController();
    const api = apiClient({ timeoutMs: 1_000, fetch: hangingFetch });
    const pending = api
      .GET('/health' as never, { signal: caller.signal } as never)
      .catch((e: unknown) => e);
    caller.abort(new Error('visitor left'));
    const error = await pending;
    expect(isApiUnavailable(error)).toBe(false);
    expect((error as Error).message).toBe('visitor left');
  });

  it('returns a 504 to a POST as it is', async () => {
    const api = apiClient({ fetch: async () => json(504, { message: 'gw' }) });
    const { error, response } = await api.POST(
      '/orders' as never,
      { body: {} } as never,
    );
    expect(response.status).toBe(504);
    expect(error).toEqual({ message: 'gw' });
  });

  it('throws ApiRateLimitedError with the API Retry-After on a 429 to a GET', async () => {
    const api = apiClient({
      fetch: async () =>
        new Response('{}', { status: 429, headers: { 'Retry-After': '42' } }),
    });
    const error = await api.GET('/settings' as never).catch((e: unknown) => e);
    expect(isApiRateLimited(error)).toBe(true);
    expect((error as ApiRateLimitedError).retryAfterSeconds).toBe(42);
    expect(isApiUnavailable(error)).toBe(false);
  });

  it('falls back to the default Retry-After when the 429 has none', async () => {
    const api = apiClient({ fetch: async () => json(429) });
    const error = await api.GET('/settings' as never).catch((e: unknown) => e);
    expect((error as ApiRateLimitedError).retryAfterSeconds).toBe(
      RETRY_AFTER_SECONDS,
    );
  });

  it('returns a 429 to a POST as it is', async () => {
    const api = apiClient({
      fetch: async () => json(429, { message: 'slow' }),
    });
    const { error, response } = await api.POST(
      '/customer-auth/link' as never,
      { body: {} } as never,
    );
    expect(response.status).toBe(429);
    expect(error).toEqual({ message: 'slow' });
  });

  it('does not abort a POST', async () => {
    const api = apiClient({
      timeoutMs: 20,
      fetch: async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return json(200, { done: true });
      },
    });
    const { data } = await api.POST('/orders' as never, { body: {} } as never);
    expect(data).toEqual({ done: true });
  });
});

describe('apiFailure', () => {
  it('is an ApiRateLimitedError for a 429 and a plain error otherwise', () => {
    const limited = apiFailure('/cart', 429);
    expect(limited).toBeInstanceOf(ApiRateLimitedError);
    expect((limited as ApiRateLimitedError).retryAfterSeconds).toBe(
      RETRY_AFTER_SECONDS,
    );
    const other = apiFailure('/cart', 500);
    expect(isApiRateLimited(other)).toBe(false);
    expect(other.message).toBe('API /cart responded 500');
  });
});
