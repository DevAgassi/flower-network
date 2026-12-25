import type { ReactNode } from 'react';

/** The one card of a page with a single thing to do: signing in, a link from a message. */
export function SmallCard({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mx-auto flex max-w-[460px] flex-col gap-[18px] rounded-card bg-white p-5 shadow-md md:my-6 md:p-8">
      {icon && (
        <span className="flex size-16 items-center justify-center rounded-full bg-sky-deep text-blue *:size-[30px]">
          {icon}
        </span>
      )}
      <h1 className="page-title">{title}</h1>
      {children}
    </section>
  );
}
