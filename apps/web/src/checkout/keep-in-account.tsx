import { useTranslations } from 'use-intl';
import { MAX_SAVED_ENTRIES } from '#/account/address-book-logic';
import { Tick } from '#/components/form-field';

/**
 * "Save to my account" under the fields of an address or a recipient (IAM-06).
 * The entry is saved with the order; one that is already there says so.
 */
export function KeepInAccount({
  saved,
  count,
  checked,
  onChange,
}: {
  /** The fields hold an entry of the account. */
  saved: boolean;
  /** How many entries of the kind the account has. */
  count: number;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations('account.book');
  if (saved || count >= MAX_SAVED_ENTRIES) {
    return (
      <p className="text-sm text-stone">
        {saved ? t('inAccount') : t('errors.full')}
      </p>
    );
  }
  return (
    <Tick
      label={t('saveToAccount')}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}
