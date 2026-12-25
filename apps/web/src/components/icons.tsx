import type { ReactNode } from 'react';

// Line icons drawn in the storefront design (24 px, 1.7 px stroke). They are
// decorative: the control around an icon carries the name.

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function HomeIcon() {
  return (
    <Icon>
      <path d="M4 11L12 4.5L20 11V18.5C20 19.3 19.3 20 18.5 20H5.5C4.7 20 4 19.3 4 18.5Z" />
      <path d="M9.5 20V14.5H14.5V20" />
    </Icon>
  );
}

export function FlowerIcon() {
  return (
    <Icon>
      {[0, 72, 144, 216, 288].map((angle) => (
        <ellipse
          key={angle}
          cx="12"
          cy="5.4"
          rx="2.3"
          ry="2.7"
          transform={`rotate(${angle} 12 9)`}
        />
      ))}
      <circle cx="12" cy="9" r="1.5" />
      <path d="M12 14.6V21.5M12 19.5C14.2 19.5 16 18.4 16.6 16.4M12 20.5C9.8 20.5 8.2 19.6 7.4 17.8" />
    </Icon>
  );
}

export function SearchIcon() {
  return (
    <Icon>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16L20.5 20.5" />
    </Icon>
  );
}

export function PinIcon() {
  return (
    <Icon>
      <path d="M12 21C12 21 5 14.6 5 10A7 7 0 0 1 19 10C19 14.6 12 21 12 21Z" />
      <circle cx="12" cy="10" r="2.6" />
    </Icon>
  );
}

export function BagIcon() {
  return (
    <Icon>
      <path d="M5.5 8.5H18.5L19.5 19C19.5 19.8 18.9 20.5 18 20.5H6C5.1 20.5 4.5 19.8 4.5 19Z" />
      <path d="M8.5 11V7.5A3.5 3.5 0 0 1 15.5 7.5V11" />
    </Icon>
  );
}

export function PersonIcon() {
  return (
    <Icon>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.8 20C5.4 16.6 8.3 14.8 12 14.8C15.7 14.8 18.6 16.6 19.2 20" />
    </Icon>
  );
}

export function CatalogIcon() {
  return (
    <Icon>
      <rect x="4" y="4" width="6.5" height="6.5" rx="2" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="2" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="2" />
      <circle cx="16.75" cy="16.75" r="3.25" />
    </Icon>
  );
}

export function MailIcon() {
  return (
    <Icon>
      <path d="M4 6H20V18H4Z" />
      <path d="M4 7L12 13L20 7" />
    </Icon>
  );
}

export function VanIcon() {
  return (
    <Icon>
      <path d="M3 6.5H14V16.5H3ZM14 10H18L21 13V16.5H14Z" />
      <circle cx="7" cy="17.5" r="2" />
      <circle cx="17.5" cy="17.5" r="2" />
    </Icon>
  );
}

// The small icons of the design: 20 px, 1.8 px stroke.
function SmallIcon({ d, className }: { d: string; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={d} />
    </svg>
  );
}

export function ArrowIcon() {
  return <SmallIcon d="M4 10H16M11 5L16 10L11 15" className="flex-none" />;
}

export function ChevronIcon({ className }: { className?: string }) {
  return <SmallIcon d="M5 7.5L10 12.5L15 7.5" className={className} />;
}

export function PreviousIcon() {
  return <SmallIcon d="M12.5 4L6.5 10L12.5 16" />;
}

export function NextIcon() {
  return <SmallIcon d="M7.5 4L13.5 10L7.5 16" />;
}

export function SmallCloseIcon({ className }: { className?: string }) {
  return (
    <SmallIcon d="M4.5 4.5L15.5 15.5M15.5 4.5L4.5 15.5" className={className} />
  );
}

export function FilterIcon() {
  return <SmallIcon d="M3 5.5H17M5.5 10H14.5M8.3 14.5H11.7" />;
}

export function CheckIcon({ className }: { className?: string }) {
  return <SmallIcon d="M4 10.5L8.3 14.8L16 6" className={className} />;
}

export function ExpandIcon() {
  return <SmallIcon d="M12 3H17V8M8 17H3V12M17 3L11.5 8.5M3 17L8.5 11.5" />;
}

export function PlayIcon() {
  return <SmallIcon d="M6 3.5L16 10L6 16.5Z" className="fill-current" />;
}

export function CloseIcon() {
  return (
    <Icon>
      <path d="M6 6L18 18M18 6L6 18" />
    </Icon>
  );
}
