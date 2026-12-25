import type { ReactNode } from 'react';

/** A message about the whole page: what is wrong, and at best a way out. */
export function Alarm({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 rounded-card bg-rose-tint px-[18px] py-3.5"
    >
      <div className="min-w-0 flex-[1_1_260px]">{children}</div>
      {action}
    </div>
  );
}
