/**
 * The buttons of the storefront design, as class names, because a
 * button is a `<button>` in one place and a `<Link>` in another. Height and
 * width belong to the place.
 */
const base =
  'inline-flex items-center justify-center rounded-control px-4 disabled:opacity-50';

export const buttonClass = {
  /** Buy: one per screen. */
  buy: `${base} bg-rose text-[17px] font-semibold text-white shadow-buy hover:text-white`,
  /** The same button when something has to be put right first. */
  buyOff: `${base} bg-line text-[17px] font-semibold text-stone disabled:opacity-100`,
  /** Add to cart on a card, the catalog button. */
  soft: `${base} bg-sky-deep text-[15px] font-medium text-ink shadow-sm hover:text-ink`,
  /** Any second action. */
  plain: `${base} border border-line bg-white text-[15px] text-ink shadow-sm hover:text-ink`,
  /** The confirmed step of something that cannot be undone. */
  danger: `${base} border border-berry bg-white text-[15px] text-berry shadow-sm hover:text-berry`,
} as const;
