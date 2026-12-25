import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { loadTurnstile } from './turnstile';

/** A widget that gives neither a token nor an error for this long has failed. */
const SILENCE_MS = 20_000;

export interface CaptchaState {
  /** The form may be sent: there is a token, or no captcha is needed. */
  ready: boolean;
  token: string | undefined;
  /** Asks for a new token. Call it after every submit: a token works once. */
  renew: () => void;
  /** The widget with its messages; null when no captcha is needed. */
  widget: ReactNode;
}

/**
 * The captcha of a form (IAM-04); `siteKey` null = none. The Cloudflare
 * script is loaded only when a page uses this hook with a key.
 */
export function useCaptcha(
  siteKey: string | null,
  locale: string,
): CaptchaState {
  const t = useTranslations('account.signIn.captcha');
  const container = useRef<HTMLDivElement>(null);
  const reset = useRef<(() => void) | null>(null);
  const [token, setToken] = useState<string | undefined>();
  const [failed, setFailed] = useState(false);
  /** Bumped to build the widget again after a failure. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const fail = () => {
      clearTimeout(silence);
      if (cancelled) return;
      setToken(undefined);
      setFailed(true);
    };
    /** The widget works on a token now; saying nothing for long is a failure. */
    const expectToken = () => {
      clearTimeout(silence);
      silence = setTimeout(fail, SILENCE_MS);
    };
    loadTurnstile()
      .then((api) => {
        if (cancelled || !container.current) return;
        // Before `render`, which may already call back.
        expectToken();
        const id = api.render(container.current, {
          sitekey: siteKey,
          language: locale.toLowerCase(),
          callback: (value) => {
            clearTimeout(silence);
            if (cancelled) return;
            setToken(value);
            setFailed(false);
          },
          'before-interactive-callback': () => clearTimeout(silence),
          // The widget gets a new token by itself after an expiry.
          'expired-callback': () => {
            if (cancelled) return;
            setToken(undefined);
            expectToken();
          },
          // The visitor did not answer in time; the widget asks again.
          'timeout-callback': () => {
            if (!cancelled) setToken(undefined);
          },
          'unsupported-callback': fail,
          'error-callback': () => {
            fail();
            return true;
          },
        });
        if (id === undefined) {
          fail();
          return;
        }
        reset.current = () => {
          expectToken();
          api.reset(id);
        };
        destroy = () => api.remove(id);
      })
      .catch(fail);
    return () => {
      cancelled = true;
      clearTimeout(silence);
      reset.current = null;
      destroy?.();
    };
  }, [siteKey, locale, attempt]);

  return {
    ready: !siteKey || token !== undefined,
    token,
    renew: () => {
      setToken(undefined);
      reset.current?.();
    },
    widget: siteKey && (
      <div className="flex flex-col gap-2">
        <div ref={container} />
        {failed ? (
          <p role="alert" className="text-berry">
            {t('failed')}{' '}
            <button
              type="button"
              className="text-action"
              onClick={() => {
                setFailed(false);
                setToken(undefined);
                setAttempt((n) => n + 1);
              }}
            >
              {t('retry')}
            </button>
          </p>
        ) : (
          token === undefined && (
            <p role="status" className="text-sm text-stone">
              {t('checking')}
            </p>
          )
        )}
      </div>
    ),
  };
}
