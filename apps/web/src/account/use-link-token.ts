import { type RefObject, useEffect, useRef, useState } from 'react';

/**
 * The token of a one-time link from the fragment of the address, which is
 * then removed from the address bar. A ref, because nothing renders from it.
 * `missing` is true, after mount, when the address has no token.
 */
export function useLinkToken(): {
  token: RefObject<string | null>;
  missing: boolean;
} {
  const token = useRef<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    // Already read: effects run twice in development (StrictMode), and the
    // first run removed the fragment from the address bar.
    if (token.current) return;
    const fromHash = window.location.hash.replace(/^#/, '');
    if (!fromHash) {
      // The fragment exists only in the browser, so this state cannot come
      // from the server render: set it once after mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMissing(true);
      return;
    }
    token.current = fromHash;
    window.history.replaceState(
      null,
      '',
      window.location.pathname + window.location.search,
    );
  }, []);

  return { token, missing };
}
