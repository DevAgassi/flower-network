import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { NameSlugFields } from '#/components/name-slug-fields';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import type { ApiError } from '#/server/failure';
import {
  type Taxonomy,
  createTaxonomy,
  updateTaxonomy,
} from '#/server/taxonomies.functions';

interface TaxonomyDialogProps {
  open: boolean;
  /** Taxonomy to edit; nothing creates a new one. */
  taxonomy?: Taxonomy;
  onClose: () => void;
  /** Called after a successful save, before the dialog closes. */
  onSaved: () => Promise<void>;
}

/** Create or edit a taxonomy: name, slug (suggested from the name on create), position. */
export function TaxonomyDialog({
  open,
  taxonomy,
  onClose,
  onSaved,
}: TaxonomyDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        {/* Mounted only while open: every opening starts from the taxonomy's values. */}
        <TaxonomyForm taxonomy={taxonomy} onClose={onClose} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  );
}

function TaxonomyForm({
  taxonomy,
  onClose,
  onSaved,
}: Omit<TaxonomyDialogProps, 'open'>) {
  const t = useTranslations('categories.taxonomyForm');
  const common = useTranslations('common');
  const create = useServerFn(createTaxonomy);
  const update = useServerFn(updateTaxonomy);
  const [name, setName] = useState(taxonomy?.name ?? '');
  const [slug, setSlug] = useState(taxonomy?.slug ?? '');
  const [position, setPosition] = useState(String(taxonomy?.position ?? 0));
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const body = {
      name: name.trim(),
      slug: slug.trim(),
      position: Number(position),
    };
    try {
      const result = taxonomy
        ? await update({ data: { id: taxonomy.id, ...body } })
        : await create({ data: body });
      if (result.ok) {
        await onSaved();
        onClose();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>
          {taxonomy ? t('editTitle') : t('createTitle')}
        </DialogTitle>
      </DialogHeader>
      <FormError error={error} />
      <NameSlugFields
        idPrefix="taxonomy"
        name={name}
        slug={slug}
        maxName={100}
        maxSlug={100}
        autoSlug={taxonomy === undefined}
        onChange={(next) => {
          setName(next.name);
          setSlug(next.slug);
        }}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="taxonomy-position">{t('position')}</Label>
        <Input
          id="taxonomy-position"
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          step={1}
          value={position}
          required
          onChange={(event) => setPosition(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {common('save')}
        </Button>
      </DialogFooter>
    </form>
  );
}
