import { type ReactNode, useId } from 'react';
import { buttonClass } from '#/components/button-class';

/** The question before something that cannot be undone, in place of its button. */
export function ConfirmAsk({
  text,
  yes,
  no,
  busy,
  error,
  onYes,
  onNo,
}: {
  text: string;
  yes: string;
  no: string;
  busy: boolean;
  /** Why the last try was refused. */
  error?: ReactNode;
  onYes: () => void;
  onNo: () => void;
}) {
  const id = useId();
  return (
    <div
      role="alertdialog"
      aria-labelledby={id}
      className="flex w-full flex-col gap-3"
    >
      <p id={id}>{text}</p>
      {error && (
        <p role="alert" className="text-sm text-berry">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onYes}
          className={`${buttonClass.danger} h-11`}
        >
          {yes}
        </button>
        <button
          type="button"
          onClick={onNo}
          className={`${buttonClass.plain} h-11`}
        >
          {no}
        </button>
      </div>
    </div>
  );
}
