import { useServerFn } from '@tanstack/react-start';
import {
  type ComponentProps,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';
import { TextField } from '#/components/form-field';
import { fieldText, pinEffect, searchText } from './address-search';
import {
  type FoundAddress,
  findAddressAt,
  suggestAddresses,
} from './address-search.functions';
import { MAX_ADDRESS } from './checkout-logic';
import type { MapPoint } from './map-area';
import { PointField } from './point-field';

function samePoint(a: MapPoint | null, b: MapPoint): boolean {
  return a?.latitude === b.latitude && a.longitude === b.longitude;
}

/** The pause after the last letter before a search. */
const PAUSE_MS = 350;

/**
 * The delivery address and its pin. Typing suggests addresses, and a chosen
 * one moves the pin; a pin placed by the customer fills in the address. Both
 * stay plain fields: without the search they are filled in by hand.
 */
export function AddressPicker({
  address,
  onAddressChange,
  error,
  name,
  point,
  onPointChange,
  stores,
  ...pointField
}: {
  address: string;
  onAddressChange: (address: string) => void;
  error?: string | null;
  name?: string;
  point: MapPoint | null;
  onPointChange: (point: MapPoint) => void;
} & Omit<ComponentProps<typeof PointField>, 'onChange'>) {
  const t = useTranslations('checkout');
  const suggest = useServerFn(suggestAddresses);
  const findAt = useServerFn(findAddressAt);
  const listId = useId();

  /** Null while there is nothing to show; empty when nothing was found. */
  const [found, setFound] = useState<FoundAddress[] | null>(null);
  const [active, setActive] = useState(-1);
  /** The address at the pin that differs from the typed one. */
  const [offer, setOffer] = useState<{
    found: FoundAddress;
    at: MapPoint;
  } | null>(null);
  /** The text of a chosen street, until the customer adds the house. */
  const [streetText, setStreetText] = useState<string | null>(null);

  /** The house in the field that came from the search. */
  const house = useRef<string | null>(null);
  /** A text of the search that the pin may still replace. */
  const draft = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Only the answer to the latest request counts, of either kind.
  const latest = useRef(0);
  const current = useRef({ address, point });
  useEffect(() => {
    current.current = { address, point };
  });
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      latest.current++;
    },
    [],
  );

  const open = found !== null && found.length > 0;

  function close() {
    clearTimeout(timer.current);
    latest.current++;
    setFound(null);
    setActive(-1);
  }

  function type(text: string) {
    close();
    setOffer(null);
    onAddressChange(text);
    const wanted = searchText(text, house.current);
    if (!wanted) return;
    const id = latest.current;
    timer.current = setTimeout(() => {
      suggest({ data: { text: wanted, near: point ?? stores[0] } }).then(
        (answer) => {
          if (id === latest.current && answer.available) {
            setFound(answer.addresses);
          }
        },
        // The search only helps: the address is typed by hand.
        () => undefined,
      );
    }, PAUSE_MS);
  }

  /** Writes a found address; `byPin` lets the next pin replace it. */
  function write(next: FoundAddress, byPin: boolean) {
    const text = fieldText(next);
    const isHouse = next.precision === 'house';
    house.current = isHouse ? text : null;
    draft.current = byPin || !isHouse ? text : null;
    setStreetText(isHouse ? null : text);
    setOffer(null);
    onAddressChange(text);
  }

  function choose(next: FoundAddress) {
    close();
    write(next, false);
    onPointChange({ latitude: next.latitude, longitude: next.longitude });
  }

  function movePin(at: MapPoint) {
    close();
    setOffer(null);
    onPointChange(at);
    const id = latest.current;
    findAt({ data: { latitude: at.latitude, longitude: at.longitude } }).then(
      ({ address: next }) => {
        const now = current.current;
        // Meanwhile a saved address may have been picked.
        if (id !== latest.current || !next) return;
        if (!samePoint(now.point, at)) return;
        const effect = pinEffect(now.address, draft.current, next);
        if (effect === 'fill') write(next, true);
        if (effect === 'offer') setOffer({ found: next, at });
      },
      () => undefined,
    );
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter and arrows inside an input method belong to it.
    if (!open || event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      // -1 is the field itself, between the last and the first option.
      const places = found.length + 1;
      setActive((at) => ((at + 1 + step + places) % places) - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && found[active]) {
      event.preventDefault();
      choose(found[active]);
    }
  }

  // A saved address may have been picked since: it has a point of its own.
  const offered =
    offer &&
    samePoint(point, offer.at) &&
    pinEffect(address, null, offer.found) === 'offer' &&
    offer.found;

  return (
    <>
      <div className="relative">
        <TextField
          label={t('address')}
          error={error}
          name={name}
          value={address}
          onChange={(event) => type(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={close}
          maxLength={MAX_ADDRESS}
          // The browser's own list would cover the suggestions.
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={
            open && active >= 0 ? `${listId}-${active}` : undefined
          }
          hint={
            address === streetText
              ? t('addressStreet')
              : found?.length === 0
                ? t('addressNotFound')
                : undefined
          }
        />
        {open && (
          <ul
            id={listId}
            role="listbox"
            aria-label={t('addressSuggestions')}
            className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-control border border-line bg-white shadow-md"
          >
            {found.map((entry, index) => (
              <li
                key={entry.address}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                // Keeps the focus in the field, whose blur closes the list.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(entry)}
                className={`flex min-h-11 cursor-pointer items-center px-3.5 py-2 break-words hover:bg-mist ${index === active ? 'bg-mist' : ''}`}
              >
                {entry.address}
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="sr-only">
          {open && t('addressFound', { count: found.length })}
        </p>
      </div>
      <PointField
        {...pointField}
        stores={stores}
        point={point}
        onChange={movePin}
      />
      {offered && (
        <p role="status" className="text-sm">
          {t('addressAtPin', { address: offered.address })}{' '}
          <button
            type="button"
            onClick={() => write(offered, true)}
            className="text-action min-h-11 text-sm"
          >
            {t('useAddress')}
          </button>
        </p>
      )}
    </>
  );
}
