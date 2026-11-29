import { useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import type { ApiError, Failure, Shortage } from '#/server/failure';

/** What a document server function answers: success (with whatever data) or a typed failure. */
export type DocumentResult = { ok: true } | Failure;

interface Options<A extends string, V> {
  /** Saves the whole draft (the form's values). */
  save?: (values: V) => Promise<DocumentResult>;
  /** Calls behind the action names (post, cancel, ship, ...). */
  actions?: Partial<Record<A, () => Promise<DocumentResult>>>;
}

/**
 * State and wiring shared by the detail pages of the stock documents: busy
 * flag, last error with its short lines, "saved" note and which action's
 * confirm dialog is open. After a success, or a 409 saying the document is no
 * longer a draft or changed status, the router reloads the document.
 */
export function useDocumentActions<A extends string, V = never>({
  save,
  actions = {},
}: Options<A, V>) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [shortages, setShortages] = useState<Shortage[]>([]);
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState<A | null>(null);

  /** Saves the draft: `saved` on success; a draft that is no longer one reloads. */
  async function onSave(values: V) {
    if (!save) return;
    setSaved(false);
    setPending(true);
    setError(null);
    setShortages([]);
    try {
      const result = await save(values);
      if (result.ok) {
        setSaved(true);
        await router.invalidate();
      } else {
        setError(result.error);
        if (result.error === 'documentNotDraft') await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  /**
   * Runs an action by name, or a call the page builds itself (one that takes
   * arguments). Closes the dialog; also after a 409 the page reloads, to show
   * what the document became meanwhile.
   */
  async function run(action: A | (() => Promise<DocumentResult>)) {
    const call = typeof action === 'string' ? actions[action] : action;
    if (!call) return;
    setPending(true);
    setError(null);
    setShortages([]);
    try {
      const result = await call();
      setConfirm(null);
      setSaved(false);
      if (!result.ok) {
        setError(result.error);
        setShortages(result.shortages ?? []);
      }
      if (
        result.ok ||
        result.error === 'documentNotDraft' ||
        result.error === 'documentStatusChanged'
      ) {
        await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  /** Opens the confirm dialog of an action, clearing the last error. */
  function ask(action: A) {
    setError(null);
    setShortages([]);
    setConfirm(action);
  }

  function close() {
    setConfirm(null);
  }

  return {
    pending,
    error,
    shortages,
    saved,
    confirm,
    save: onSave,
    run,
    ask,
    close,
  };
}
