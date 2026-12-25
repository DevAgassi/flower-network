import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

// Parts shared by the sections (STF-06). Rules of a section, so any page can
// use it: everything comes through props, the props are plain data, nothing
// is loaded or read from the route here, and an empty section renders nothing.

/** A page of the storefront: a path with the locale (`/uk/products`) and its search params. */
export interface PageLink {
  /** Or an address outside the storefront: `https:`, `mailto:`, `tel:`. */
  path: string;
  search?: Record<string, string>;
  hash?: string;
}

export interface LabelledLink extends PageLink {
  label: string;
}

export interface SectionPhoto {
  url: string;
  width: number;
  height: number;
  /** Null or absent when the photo adds nothing to the text next to it. */
  alt?: string | null;
}

/** The coloured surface behind a photo, or in its place. */
export type Tone = 'sky' | 'love' | 'birthday';

export const toneClass: Record<Tone, string> = {
  sky: 'bg-tone-sky',
  love: 'bg-tone-love',
  birthday: 'bg-tone-birthday',
};

/** The sections of a page, one under another at the distance of the design. */
export function PageSections({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-14 md:gap-24">{children}</div>;
}

/** A link of a section: its address is data, so it is not checked against the routes. */
export function SectionLink({
  link,
  className,
  children,
  ...rest
}: {
  link: PageLink;
  className?: string;
  children: ReactNode;
  'aria-label'?: string;
}) {
  if (!link.path.startsWith('/')) {
    return (
      <a href={link.path} className={className} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link
      to={link.path as string}
      search={link.search as never}
      hash={link.hash}
      className={className}
      {...rest}
    >
      {children}
    </Link>
  );
}

/** The heading row of a section with an optional link on the right. */
export function SectionHeading({
  title,
  link,
}: {
  title: string;
  link?: LabelledLink;
}) {
  return (
    <div className="mb-5 flex items-baseline justify-between gap-4">
      <h2 className="section-title min-w-0">{title}</h2>
      {link && (
        <SectionLink link={link} className="flex-none text-blue">
          {link.label}
        </SectionLink>
      )}
    </div>
  );
}

/** A photo that fills its box, which gives the size, the tone and the corners. */
export function CoverPhoto({
  photo,
  eager = false,
}: {
  photo: SectionPhoto;
  /** For the first screen: loads at once instead of on scroll. */
  eager?: boolean;
}) {
  return (
    <img
      src={photo.url}
      alt={photo.alt ?? ''}
      width={photo.width}
      height={photo.height}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      className="absolute inset-0 block size-full object-cover"
    />
  );
}
