import { type ApiClient, createApiClient } from '@flower/api-client';
import { getServerEnv } from '#/env.server';

// Server only: the one place the web server builds its API client. Never
// re-export from a `*.functions.ts` file.

/** The API could not be reached: connection failure, a read timeout or a 502/503/504 to a read. */
export class ApiUnavailableError extends Error {
  override name = 'ApiUnavailableError';
}

/** A read (GET/HEAD) whose answer, body included, takes longer is aborted. Writes are never aborted. */
export const API_READ_TIMEOUT_MS = 10_000;
/** Value of the `Retry-After` header of a 503 answer. */
export const RETRY_AFTER_SECONDS = 30;

const READ_METHODS = new Set(['GET', 'HEAD']);
const UNAVAILABLE_STATUSES = new Set([502, 503, 504]);

export type ApiClientOptions = NonNullable<
  Parameters<typeof createApiClient>[1]
> & {
  /** Read timeout; tests lower it. */
  timeoutMs?: number;
};

/** A read in flight: its timer and whether the timer fired. */
interface PendingRead {
  timedOut: boolean;
  /** Stops the timer and detaches from the caller's signal. */
  release: () => void;
}

export function isApiUnavailable(error: unknown): error is ApiUnavailableError {
  return error instanceof ApiUnavailableError;
}

/**
 * Typed API client of the web server (`API_URL`). Failures to reach the API
 * throw `ApiUnavailableError`: a network failure, a read that does not finish
 * within the timeout, or a 502/503/504 to a read. A write that gets a
 * 502/503/504 is returned as it is: the API may have done the work, so the
 * caller decides. A request the caller aborted rethrows the caller's error.
 */
export function apiClient(options: ApiClientOptions = {}): ApiClient {
  const { timeoutMs = API_READ_TIMEOUT_MS, ...clientOptions } = options;
  const client = createApiClient(getServerEnv().API_URL, clientOptions);
  // openapi-fetch hands the request returned by `onRequest` to `onError` and
  // `onResponse`, so it keys the read's state.
  const reads = new WeakMap<Request, PendingRead>();

  const describe = (request: Request) =>
    `API ${request.method} ${new URL(request.url).pathname}`;

  client.use({
    onRequest({ request }) {
      if (!READ_METHODS.has(request.method)) return;
      // One controller, kept reachable by its timer: a signal that only other
      // signals refer to (`AbortSignal.timeout`, `AbortSignal.any`) can be
      // garbage-collected before it fires.
      const controller = new AbortController();
      const caller = request.signal;
      const onCallerAbort = () => controller.abort(caller.reason);
      const timer = setTimeout(() => {
        read.timedOut = true;
        controller.abort(new Error(`API read timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      // The timer does not keep the process alive.
      timer.unref();
      const read: PendingRead = {
        timedOut: false,
        release: () => {
          clearTimeout(timer);
          caller.removeEventListener('abort', onCallerAbort);
        },
      };
      if (caller.aborted) onCallerAbort();
      else caller.addEventListener('abort', onCallerAbort, { once: true });
      const timed = new Request(request, { signal: controller.signal });
      reads.set(timed, read);
      return timed;
    },

    onError({ error, request }) {
      const read = reads.get(request);
      read?.release();
      // Aborted by the caller, not by our timer: not an outage. Returning
      // nothing makes openapi-fetch rethrow the original error.
      if (request.signal.aborted && !read?.timedOut) return;
      throw new ApiUnavailableError(
        `${describe(request)} ${read?.timedOut ? 'timed out' : 'is unreachable'}`,
        { cause: error },
      );
    },

    async onResponse({ request, response }) {
      const read = reads.get(request);
      // Writes are returned as they are, whatever the status.
      if (!read) return;
      try {
        if (UNAVAILABLE_STATUSES.has(response.status)) {
          await response.body?.cancel().catch(() => undefined);
          throw new ApiUnavailableError(
            `${describe(request)} responded ${response.status}`,
          );
        }
        if (response.body === null) return;
        // The body is read here, under the same timeout: openapi-fetch reads
        // it outside its error handling, so a body that stalls after the
        // headers would surface as a bare AbortError (a 500), not an outage.
        let body: ArrayBuffer;
        try {
          body = await response.arrayBuffer();
        } catch (error) {
          if (request.signal.aborted && !read.timedOut) throw error;
          throw new ApiUnavailableError(
            `${describe(request)} ${read.timedOut ? 'timed out' : 'failed'} reading the answer`,
            { cause: error },
          );
        }
        return new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } finally {
        read.release();
      }
    },
  });
  return client;
}
