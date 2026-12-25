import type { ComponentProps } from 'react';
import { ChevronIcon } from './icons';

/** A native select with the look of a text field. */
export function SelectBox({
  className = '',
  ...props
}: ComponentProps<'select'>) {
  return (
    <span className="relative block min-w-0">
      <select
        {...props}
        className={`form-field appearance-none pr-10 text-ellipsis ${className}`}
      />
      <ChevronIcon className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-stone" />
    </span>
  );
}
