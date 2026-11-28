import { useRef } from 'react';
import { useTranslations } from 'use-intl';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { slugify } from '#/lib/slugify';

interface NameSlugFieldsProps {
  /** Prefix of the input ids, unique on the page. */
  idPrefix: string;
  name: string;
  slug: string;
  maxName: number;
  maxSlug: number;
  /** Suggest the slug from the name until the user edits the slug by hand. */
  autoSlug: boolean;
  disabled?: boolean;
  onChange: (next: { name: string; slug: string }) => void;
}

/** Name and slug inputs; while the slug is not edited by hand it follows the name (transliterated). */
export function NameSlugFields({
  idPrefix,
  name,
  slug,
  maxName,
  maxSlug,
  autoSlug,
  disabled,
  onChange,
}: NameSlugFieldsProps) {
  const t = useTranslations('common');
  // Emptying the slug hands control back to the name.
  const followName = useRef(autoSlug);

  return (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${idPrefix}-name`}>{t('name')}</Label>
        <Input
          id={`${idPrefix}-name`}
          value={name}
          maxLength={maxName}
          required
          pattern=".*\S.*"
          title={t('notBlank')}
          disabled={disabled}
          onChange={(event) =>
            onChange({
              name: event.target.value,
              slug: followName.current
                ? slugify(event.target.value, maxSlug)
                : slug,
            })
          }
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${idPrefix}-slug`}>{t('slug')}</Label>
        <Input
          id={`${idPrefix}-slug`}
          value={slug}
          maxLength={maxSlug}
          required
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          title={t('slugHint')}
          disabled={disabled}
          onChange={(event) => {
            followName.current = event.target.value === '';
            onChange({ name, slug: event.target.value });
          }}
        />
        <p className="text-muted-foreground text-sm">{t('slugHint')}</p>
      </div>
    </>
  );
}
