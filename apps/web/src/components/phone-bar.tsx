import type { ReactNode } from 'react';

/**
 * The next step of a page on a phone, above the tab bar. The last child of the
 * page: it lies over the content and stops at its end.
 */
export function PhoneBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(64px+env(safe-area-inset-bottom))] z-10 -mx-4 border-t border-line bg-white px-4 py-2.5 shadow-bar md:hidden">
      {children}
    </div>
  );
}

/** The bar of the cart and the checkout: the total and the button. */
export function PhoneTotalBar({
  label,
  total,
  children,
}: {
  label: string;
  total: string;
  children: ReactNode;
}) {
  return (
    <PhoneBar>
      <div className="flex items-center gap-3.5">
        <p className="flex-none">
          <span className="block text-[13px] leading-[1.2] text-stone">
            {label}
          </span>
          <span className="text-xl font-semibold whitespace-nowrap">
            {total}
          </span>
        </p>
        <div className="grid min-w-0 grow">{children}</div>
      </div>
    </PhoneBar>
  );
}
