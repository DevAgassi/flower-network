import { useServerFn } from '@tanstack/react-start';
import { type ReactNode, useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  type FieldError,
  MAX_ADDRESS,
  MAX_NAME,
  validateAddress,
  validateRecipient,
} from '#/checkout/checkout-logic';
import { DeliveryMap, type MapPoint } from '#/checkout/delivery-map';
import {
  type AddressBook as Book,
  type SavedAddress,
  type SavedRecipient,
  deleteAddress,
  deleteRecipient,
  saveAddress,
  saveRecipient,
} from './address-book.functions';
import {
  type BookErrorCode,
  addressText,
  withEntry,
} from './address-book-logic';

const inputClass = 'mt-1 w-full max-w-sm rounded border px-3 py-2';
const buttonClass = 'rounded border px-4 py-2 disabled:opacity-40';

interface MapConfig {
  tileUrl: string;
  attribution: string;
}

/** What a refused or failed change shows; `failed` is anything unexpected. */
type BookFailure = Exclude<BookErrorCode, 'signed_out'> | 'failed';

type Refused = { ok: false; error: BookErrorCode };

/** Runs one change at a time and keeps what went wrong; an ended session goes to sign-in. */
function useBookChange(onSignedOut: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<BookFailure | null>(null);

  /**
   * The successful result, or null after a refusal or a failure. `onGone`
   * drops an entry that was already deleted, for example in another tab.
   */
  async function run<T extends { ok: true }>(
    action: () => Promise<T | Refused>,
    onGone?: () => void,
  ): Promise<T | null> {
    if (busy) return null;
    setBusy(true);
    setFailure(null);
    try {
      const result = await action();
      if (result.ok) return result;
      if (result.error === 'signed_out') await onSignedOut();
      else setFailure(result.error);
      if (result.error === 'gone') onGone?.();
    } catch {
      setFailure('failed');
    } finally {
      setBusy(false);
    }
    return null;
  }

  return { busy, failure, run, reset: () => setFailure(null) };
}

/** The saved addresses and recipients on the account page (IAM-06). */
export function AddressBook({
  book,
  center,
  map,
  onSignedOut,
}: {
  book: Book;
  /** Where the map of a new address starts; null without an active store. */
  center: MapPoint | null;
  map: MapConfig;
  onSignedOut: () => Promise<void>;
}) {
  return (
    <>
      <Addresses
        initial={book.addresses}
        center={center}
        map={map}
        onSignedOut={onSignedOut}
      />
      <Recipients initial={book.recipients} onSignedOut={onSignedOut} />
    </>
  );
}

function Addresses({
  initial,
  center,
  map,
  onSignedOut,
}: {
  initial: SavedAddress[];
  center: MapPoint | null;
  map: MapConfig;
  onSignedOut: () => Promise<void>;
}) {
  const t = useTranslations('account.book');
  const [entries, setEntries] = useState(initial);
  /** The entry in the form: an id, `new`, or null when no form is open. */
  const [editing, setEditing] = useState<string | null>(null);
  const change = useBookChange(onSignedOut);
  const save = useServerFn(saveAddress);
  const remove = useServerFn(deleteAddress);

  const open = (id: string | null) => {
    change.reset();
    setEditing(id);
  };

  const drop = (id: string) => {
    setEntries((list) => list.filter((e) => e.id !== id));
    setEditing((current) => (current === id ? null : current));
  };

  const form = (entry: SavedAddress | null, start: MapPoint) => (
    <AddressForm
      key={entry?.id ?? 'new'}
      entry={entry}
      center={start}
      map={map}
      busy={change.busy}
      onCancel={() => open(null)}
      onSave={async (values) => {
        const saved = await change.run(
          () => save({ data: { ...values, id: entry?.id } }),
          () => entry && drop(entry.id),
        );
        if (!saved) return;
        setEntries((list) => withEntry(list, saved.entry));
        setEditing(null);
      }}
    />
  );

  return (
    <section aria-labelledby="saved-addresses">
      <h2 id="saved-addresses" className="mt-6 text-xl font-semibold">
        {t('addresses')}
      </h2>
      <Failure failure={change.failure} />
      {entries.length === 0 && <p className="mt-2">{t('noAddresses')}</p>}
      <ul className="mt-2 divide-y">
        {entries.map((entry) => (
          <li key={entry.id} className="py-2">
            {editing === entry.id ? (
              form(entry, entry)
            ) : (
              <EntryRow
                text={addressText(entry)}
                busy={change.busy}
                onEdit={() => open(entry.id)}
                onDelete={async () => {
                  const done = await change.run(() =>
                    remove({ data: { id: entry.id } }),
                  );
                  if (done) drop(entry.id);
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {center &&
        (editing === 'new' ? (
          form(null, center)
        ) : (
          <button
            type="button"
            onClick={() => open('new')}
            className={`mt-2 ${buttonClass}`}
          >
            {t('addAddress')}
          </button>
        ))}
    </section>
  );
}

function AddressForm({
  entry,
  center,
  map,
  busy,
  onSave,
  onCancel,
}: {
  entry: SavedAddress | null;
  center: MapPoint;
  map: MapConfig;
  busy: boolean;
  onSave: (values: {
    label: string;
    address: string;
    latitude: number;
    longitude: number;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations('account.book');
  const tc = useTranslations('checkout');
  const [label, setLabel] = useState(entry?.label ?? '');
  const [address, setAddress] = useState(entry?.address ?? '');
  const [point, setPoint] = useState<MapPoint | null>(
    entry && { latitude: entry.latitude, longitude: entry.longitude },
  );
  const [errors, setErrors] = useState<ReturnType<typeof validateAddress>>({});

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validateAddress({ address, point });
    setErrors(found);
    if (Object.keys(found).length > 0 || !point) return;
    await onSave({ label, address, ...point });
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="mt-2">
      <label className="block">
        {t('label')}
        <input
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          maxLength={100}
          className={inputClass}
        />
      </label>
      <label className="mt-3 block">
        {tc('address')}
        <textarea
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          maxLength={MAX_ADDRESS}
          rows={2}
          autoComplete="street-address"
          className={inputClass}
        />
        <FieldMessage error={errors.address} />
      </label>
      <p className="mt-3 mb-2 text-sm text-neutral-600">{tc('mapHint')}</p>
      <DeliveryMap
        center={center}
        point={point}
        onPointChange={setPoint}
        tileUrl={map.tileUrl}
        attribution={map.attribution}
        label={tc('mapLabel')}
      />
      {errors.point && (
        <span role="alert" className="text-sm text-red-700">
          {tc('pointRequired')}
        </span>
      )}
      <FormButtons busy={busy} onCancel={onCancel} />
    </form>
  );
}

function Recipients({
  initial,
  onSignedOut,
}: {
  initial: SavedRecipient[];
  onSignedOut: () => Promise<void>;
}) {
  const t = useTranslations('account.book');
  const [entries, setEntries] = useState(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const change = useBookChange(onSignedOut);
  const save = useServerFn(saveRecipient);
  const remove = useServerFn(deleteRecipient);

  const open = (id: string | null) => {
    change.reset();
    setEditing(id);
  };

  const drop = (id: string) => {
    setEntries((list) => list.filter((e) => e.id !== id));
    setEditing((current) => (current === id ? null : current));
  };

  const form = (entry: SavedRecipient | null) => (
    <RecipientForm
      key={entry?.id ?? 'new'}
      entry={entry}
      busy={change.busy}
      onCancel={() => open(null)}
      onSave={async (values) => {
        const saved = await change.run(
          () => save({ data: { ...values, id: entry?.id } }),
          () => entry && drop(entry.id),
        );
        if (!saved) return;
        setEntries((list) => withEntry(list, saved.entry));
        setEditing(null);
      }}
    />
  );

  return (
    <section aria-labelledby="saved-recipients">
      <h2 id="saved-recipients" className="mt-6 text-xl font-semibold">
        {t('recipients')}
      </h2>
      <Failure failure={change.failure} />
      {entries.length === 0 && <p className="mt-2">{t('noRecipients')}</p>}
      <ul className="mt-2 divide-y">
        {entries.map((entry) => (
          <li key={entry.id} className="py-2">
            {editing === entry.id ? (
              form(entry)
            ) : (
              <EntryRow
                text={`${entry.name}, ${entry.phone}`}
                busy={change.busy}
                onEdit={() => open(entry.id)}
                onDelete={async () => {
                  const done = await change.run(() =>
                    remove({ data: { id: entry.id } }),
                  );
                  if (done) drop(entry.id);
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {editing === 'new' ? (
        form(null)
      ) : (
        <button
          type="button"
          onClick={() => open('new')}
          className={`mt-2 ${buttonClass}`}
        >
          {t('addRecipient')}
        </button>
      )}
    </section>
  );
}

function RecipientForm({
  entry,
  busy,
  onSave,
  onCancel,
}: {
  entry: SavedRecipient | null;
  busy: boolean;
  onSave: (values: { name: string; phone: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const tc = useTranslations('checkout');
  const [name, setName] = useState(entry?.name ?? '');
  const [phone, setPhone] = useState(entry?.phone ?? '');
  const [errors, setErrors] = useState<ReturnType<typeof validateRecipient>>(
    {},
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = validateRecipient({ name, phone });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await onSave({ name, phone });
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="mt-2">
      <label className="block">
        {tc('recipientName')}
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={MAX_NAME}
          className={inputClass}
        />
        <FieldMessage error={errors.name} />
      </label>
      <label className="mt-3 block">
        {tc('recipientPhone')}
        <input
          type="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          maxLength={31}
          className={inputClass}
        />
        <FieldMessage error={errors.phone} />
      </label>
      <FormButtons busy={busy} onCancel={onCancel} />
    </form>
  );
}

function EntryRow({
  text,
  busy,
  onEdit,
  onDelete,
}: {
  text: string;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => Promise<void>;
}) {
  const t = useTranslations('account.book');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>{text}</span>
      <span className="flex gap-3">
        <button
          type="button"
          onClick={onEdit}
          disabled={busy}
          aria-label={t('editEntry', { entry: text })}
          className="underline disabled:opacity-40"
        >
          {t('edit')}
        </button>
        <button
          type="button"
          onClick={() => void onDelete()}
          disabled={busy}
          aria-label={t('deleteEntry', { entry: text })}
          className="text-red-700 underline disabled:opacity-40"
        >
          {t('delete')}
        </button>
      </span>
    </div>
  );
}

function FormButtons({
  busy,
  onCancel,
}: {
  busy: boolean;
  onCancel: () => void;
}) {
  const t = useTranslations('account.book');
  return (
    <div className="mt-3 flex gap-3">
      <button
        type="submit"
        disabled={busy}
        className="rounded bg-neutral-900 px-4 py-2 text-white disabled:opacity-40"
      >
        {t('save')}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className={buttonClass}
      >
        {t('cancel')}
      </button>
    </div>
  );
}

function FieldMessage({ error }: { error?: FieldError }): ReactNode {
  const t = useTranslations('checkout');
  return error ? (
    <span role="alert" className="text-sm text-red-700">
      {t(`fieldErrors.${error}`)}
    </span>
  ) : null;
}

function Failure({ failure }: { failure: BookFailure | null }): ReactNode {
  const t = useTranslations('account.book');
  return failure ? (
    <p role="alert" className="mt-2 text-red-700">
      {t(`errors.${failure}`)}
    </p>
  ) : null;
}

/**
 * "Save to my account" next to the checkout fields (IAM-06). Apart from
 * placing the order, so a failed save never fails an order; an ended session
 * is a message here, not a redirect that would lose the form.
 */
export function SaveToAccount({
  onSave,
}: {
  /** Saves the fields; null when they are not valid yet (they show why). */
  onSave: () => Promise<{ ok: true } | Refused | null>;
}) {
  const t = useTranslations('account.book');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<BookErrorCode | 'failed' | null>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const result = await onSave();
      if (result && !result.ok) setFailure(result.error);
    } catch {
      setFailure('failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => void save()}
        disabled={busy}
        className="underline disabled:opacity-40"
      >
        {t('saveToAccount')}
      </button>
      {failure && (
        <span role="alert" className="ml-3 text-sm text-red-700">
          {t(`errors.${failure}`)}
        </span>
      )}
    </div>
  );
}
