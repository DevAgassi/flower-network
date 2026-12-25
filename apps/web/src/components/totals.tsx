import type { ReactNode } from 'react';

export interface TotalsRow {
  id: string;
  label: string;
  value: ReactNode;
  /** Takes money off: shown in the colour of a discount. */
  discount?: boolean;
}

/** The sums of a cart or an order, the total at the end. */
export function Totals({
  rows,
  label,
  total,
}: {
  rows: TotalsRow[];
  label: string;
  total: string;
}) {
  return (
    <dl className="flex flex-col gap-2">
      {rows.map((row) => (
        <div key={row.id} className="flex justify-between gap-4">
          <dt className="min-w-0 break-words text-stone">{row.label}</dt>
          <dd
            className={`flex-none whitespace-nowrap ${row.discount ? 'text-berry' : ''}`}
          >
            {row.value}
          </dd>
        </div>
      ))}
      <div className="mt-1.5 flex items-baseline justify-between gap-4 border-t border-line pt-3.5">
        <dt className="font-semibold">{label}</dt>
        <dd className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em] whitespace-nowrap">
          {total}
        </dd>
      </div>
    </dl>
  );
}
