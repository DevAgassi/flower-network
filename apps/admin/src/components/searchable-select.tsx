import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';

export interface SelectOption {
  value: string;
  label: string;
}

interface SearchableSelectProps {
  id: string;
  label: string;
  hint?: string;
  options: readonly SelectOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Shown under the field, e.g. why it is disabled. */
  note?: string;
}

/**
 * A long list with a search box: typing narrows the options (by label or
 * value, case-insensitive); the chosen option always stays in the list.
 */
export function SearchableSelect({
  id,
  label,
  hint,
  options,
  value,
  onChange,
  disabled = false,
  note,
}: SearchableSelectProps) {
  const t = useTranslations('settings');
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? options.filter(
        (o) =>
          o.value === value ||
          o.label.toLowerCase().includes(needle) ||
          o.value.toLowerCase().includes(needle),
      )
    : options;
  const noMatches = needle !== '' && shown.every((o) => o.value === value);

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
      <Input
        type="search"
        value={query}
        disabled={disabled}
        placeholder={t('search')}
        aria-label={`${label}: ${t('search')}`}
        onChange={(event) => setQuery(event.target.value)}
      />
      <select
        id={id}
        size={5}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="border-input bg-background focus-visible:ring-ring/50 rounded-md border px-2 py-1 text-sm shadow-xs outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {shown.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {noMatches && (
        <p className="text-muted-foreground text-sm">{t('noMatches')}</p>
      )}
      {note && <p className="text-muted-foreground text-sm">{note}</p>}
    </div>
  );
}
