import type { ComponentProps, ReactNode } from 'react';

/** One of a few large choices: the whole box is the label of a radio button. */
export function ChoiceBox({
  title,
  note,
  right,
  icon,
  ...input
}: {
  title: string;
  note?: ReactNode;
  /** The price of the choice. */
  right?: ReactNode;
  icon?: ReactNode;
} & Omit<ComponentProps<'input'>, 'className' | 'type' | 'title'>) {
  return (
    <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-control border border-line bg-white px-4 py-3.5 has-checked:border-blue has-checked:inset-ring has-checked:inset-ring-blue has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue has-disabled:cursor-default has-disabled:bg-mist">
      <input
        {...input}
        type="radio"
        className="radio-dot mt-0.5 focus-visible:outline-none"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-medium">
          {icon && (
            <span className="flex flex-none text-blue *:size-5">{icon}</span>
          )}
          <span className="min-w-0">{title}</span>
        </span>
        {note && (
          <span className="mt-0.5 block text-sm text-stone">{note}</span>
        )}
      </span>
      {right && (
        <span className="flex-none font-medium whitespace-nowrap">{right}</span>
      )}
    </label>
  );
}

/** A small value to press, a delivery time for example. */
export function Pill({
  chosen,
  className = '',
  ...button
}: { chosen: boolean } & ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...button}
      aria-pressed={chosen}
      className={`h-11 flex-none rounded-control border border-line bg-white px-3.5 text-[15px] whitespace-nowrap disabled:bg-mist disabled:text-stone disabled:line-through aria-pressed:border-blue aria-pressed:inset-ring aria-pressed:inset-ring-blue ${className}`}
    />
  );
}
