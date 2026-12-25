import { useServerFn } from '@tanstack/react-start';
import { type ReactNode, useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  type FieldError,
  MAX_ADDRESS,
  MAX_NAME,
  validateAddress,
  validateRecipient,
} from '#/checkout/checkout-logic';
import type { MapPoint } from '#/checkout/delivery-map';
import { PointField } from '#/checkout/point-field';
import { buttonClass } from '#/components/button-class';
import { TextField } from '#/components/form-field';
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

/** The saved addresses and recipients on the account page (IAM-06): two cards. */
export function AddressBook({
  book,
  center,
  map,
  className,
  onSignedOut,
}: {
  book: Book;
  /** Where the map of a new address starts; null without an active store. */
  center: MapPoint | null;
  map: MapConfig;
  /** The place of the cards on the page. */
  className: string;
  onSignedOut: () => Promise<void>;
}) {
  return (
    <>
      <Addresses
        initial={book.addresses}
        center={center}
        map={map}
        className={className}
        onSignedOut={onSignedOut}
      />
      <Recipients
        initial={book.recipients}
        className={className}
        onSignedOut={onSignedOut}
      />
    </>
  );
}

/** The card of one list, the same for both kinds of entries. */
function BookCard<T extends { id: string }>({
  title,
  empty,
  add,
  entries,
  editing,
  busy,
  failure,
  className,
  textOf,
  form,
  onOpen,
  onDelete,
}: {
  title: string;
  /** Said instead of an empty list. */
  empty: string;
  /** The text of the button for a new entry; null when none can be added. */
  add: string | null;
  entries: T[];
  /** The entry in the form: an id, `new`, or null when no form is open. */
  editing: string | null;
  busy: boolean;
  failure: BookFailure | null;
  className: string;
  /** `full` names the entry in the labels of its buttons. */
  textOf: (entry: T) => { name: string; note?: string; full: string };
  form: (entry: T | null) => ReactNode;
  onOpen: (id: string) => void;
  onDelete: (entry: T) => void;
}) {
  const t = useTranslations('account.book');
  const id = useId();
  return (
    <section aria-labelledby={id} className={`white-card ${className}`}>
      <h2 id={id} className="card-title">
        {title}
      </h2>
      {failure && (
        <p role="alert" className="mt-2 text-berry">
          {t(`errors.${failure}`)}
        </p>
      )}
      {entries.length === 0 && editing !== 'new' && (
        <p className="mt-2 text-stone">{empty}</p>
      )}
      <ul className="mt-1.5 divide-y divide-line empty:hidden">
        {entries.map((entry) => {
          if (editing === entry.id) {
            return (
              <li key={entry.id} className="py-4">
                {form(entry)}
              </li>
            );
          }
          const { name, note, full } = textOf(entry);
          return (
            <li
              key={entry.id}
              className="flex flex-wrap items-center gap-x-4 py-2.5"
            >
              <div className="min-w-0 flex-[1_1_200px]">
                <p className="font-medium break-words">{name}</p>
                {note && (
                  <p className="text-sm break-words text-stone">{note}</p>
                )}
              </div>
              <div className="flex gap-4">
                <button
                  type="button"
                  onClick={() => onOpen(entry.id)}
                  disabled={busy}
                  aria-label={t('editEntry', { entry: full })}
                  className="text-action min-h-11"
                >
                  {t('edit')}
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(entry)}
                  disabled={busy}
                  aria-label={t('deleteEntry', { entry: full })}
                  className="text-action min-h-11 text-stone"
                >
                  {t('delete')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {add !== null &&
        (editing === 'new' ? (
          <div className="mt-3">{form(null)}</div>
        ) : (
          <button
            type="button"
            onClick={() => onOpen('new')}
            className={`${buttonClass.soft} mt-3 h-11`}
          >
            {add}
          </button>
        ))}
    </section>
  );
}

function Addresses({
  initial,
  center,
  map,
  className,
  onSignedOut,
}: {
  initial: SavedAddress[];
  center: MapPoint | null;
  map: MapConfig;
  className: string;
  onSignedOut: () => Promise<void>;
}) {
  const t = useTranslations('account.book');
  const [entries, setEntries] = useState(initial);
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

  return (
    <BookCard
      title={t('addresses')}
      empty={t('noAddresses')}
      add={center && t('addAddress')}
      entries={entries}
      editing={editing}
      busy={change.busy}
      failure={change.failure}
      className={className}
      textOf={(entry) => ({
        name: entry.label ?? entry.address,
        note: entry.label ? entry.address : undefined,
        full: addressText(entry),
      })}
      form={(entry) => {
        const start = entry ?? center;
        return (
          start && (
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
          )
        );
      }}
      onOpen={open}
      onDelete={async ({ id }) => {
        const done = await change.run(() => remove({ data: { id } }));
        if (done) drop(id);
      }}
    />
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
  const fieldError = useFieldError();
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
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-3.5"
    >
      <TextField
        label={t('label')}
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        maxLength={100}
      />
      <TextField
        label={tc('address')}
        error={fieldError(errors.address)}
        value={address}
        onChange={(event) => setAddress(event.target.value)}
        maxLength={MAX_ADDRESS}
        autoComplete="street-address"
      />
      <PointField
        center={center}
        point={point}
        onChange={setPoint}
        map={map}
        missing={errors.point !== undefined && !point}
      />
      <FormButtons busy={busy} onCancel={onCancel} />
    </form>
  );
}

function Recipients({
  initial,
  className,
  onSignedOut,
}: {
  initial: SavedRecipient[];
  className: string;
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

  return (
    <BookCard
      title={t('recipients')}
      empty={t('noRecipients')}
      add={t('addRecipient')}
      entries={entries}
      editing={editing}
      busy={change.busy}
      failure={change.failure}
      className={className}
      textOf={({ name, phone }) => ({
        name,
        note: phone,
        full: `${name}, ${phone}`,
      })}
      form={(entry) => (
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
      )}
      onOpen={open}
      onDelete={async ({ id }) => {
        const done = await change.run(() => remove({ data: { id } }));
        if (done) drop(id);
      }}
    />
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
  const fieldError = useFieldError();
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
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-3.5"
    >
      <div className="grid gap-3.5 md:grid-cols-2">
        <TextField
          label={tc('recipientName')}
          error={fieldError(errors.name)}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="off"
          maxLength={MAX_NAME}
        />
        <TextField
          label={tc('recipientPhone')}
          error={fieldError(errors.phone)}
          type="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          autoComplete="off"
          maxLength={31}
        />
      </div>
      <FormButtons busy={busy} onCancel={onCancel} />
    </form>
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
    <div className="flex gap-2">
      <button
        type="submit"
        disabled={busy}
        className={`${buttonClass.soft} h-11 min-w-[120px]`}
      >
        {t('save')}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className={`${buttonClass.plain} h-11`}
      >
        {t('cancel')}
      </button>
    </div>
  );
}

/** The text of a field error; the checkout has the same fields. */
function useFieldError() {
  const t = useTranslations('checkout');
  return (error: FieldError | undefined) => error && t(`fieldErrors.${error}`);
}
