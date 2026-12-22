// Loads Cloudflare Turnstile in the browser (IAM-04).

/** Cloudflare forbids hosting a copy or a proxy of this file. */
const SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** A script that takes longer counts as failed. */
export const SCRIPT_TIMEOUT_MS = 20_000;

/** The part of `window.turnstile` the sign-in page uses. */
export interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      language: string;
      callback: (token: string) => void;
      /** The visitor is asked to do something; no answer is no failure. */
      'before-interactive-callback': () => void;
      'expired-callback': () => void;
      'timeout-callback': () => void;
      'unsupported-callback': () => void;
      /** Returning true tells the widget the error is handled. */
      'error-callback': () => boolean;
    },
  ): string | undefined;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

let loading: Promise<TurnstileApi> | undefined;

/**
 * The Turnstile API; the script is added once per page. Rejects when it
 * cannot be loaded (offline, a content blocker) or hangs, and the next call
 * tries again.
 */
export function loadTurnstile(): Promise<TurnstileApi> {
  loading ??= addScript().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

function addScript(): Promise<TurnstileApi> {
  // A script that timed out may still have arrived later.
  const late = turnstileApi();
  if (late) return Promise.resolve(late);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error('Turnstile could not be loaded'));
    };
    const timer = setTimeout(fail, SCRIPT_TIMEOUT_MS);
    script.src = SCRIPT_URL;
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      const api = turnstileApi();
      // A content blocker may answer with an empty script.
      if (!api) return fail();
      clearTimeout(timer);
      resolve(api);
    };
    document.head.append(script);
  });
}

function turnstileApi(): TurnstileApi | undefined {
  return (window as { turnstile?: TurnstileApi }).turnstile;
}
