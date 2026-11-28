import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { subtreeIds } from '#/catalog/tree';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import type { ApiError } from '#/server/failure';
import {
  type Taxon,
  createTaxon,
  updateTaxon,
} from '#/server/taxonomies.functions';

/** Select values cannot be empty: this stands for "top level". */
const TOP = '__top__';

interface TaxonDialogProps {
  open: boolean;
  taxonomyId: string;
  /** Every taxon of the taxonomy, in API (tree) order. */
  taxons: Taxon[];
  /** Taxon to edit; nothing creates a new one. */
  taxon?: Taxon;
  /** Parent preselected for a new taxon (add child); nothing is top level. */
  parentId?: string;
  onClose: () => void;
  /** Called after a successful save, before the dialog closes. */
  onSaved: () => Promise<void>;
}

/** Create or edit a taxon: name, slug, parent (never itself or its own descendants), position. */
export function TaxonDialog({ open, onClose, ...props }: TaxonDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        {/* Mounted only while open: every opening starts from the taxon's values. */}
        <TaxonForm onClose={onClose} {...props} />
      </DialogContent>
    </Dialog>
  );
}

function TaxonForm({
  taxonomyId,
  taxons,
  taxon,
  parentId,
  onClose,
  onSaved,
}: Omit<TaxonDialogProps, 'open'>) {
  const t = useTranslations('categories.taxonForm');
  const common = useTranslations('common');
  const create = useServerFn(createTaxon);
  const update = useServerFn(updateTaxon);
  const [name, setName] = useState(taxon?.name ?? '');
  const [slug, setSlug] = useState(taxon?.slug ?? '');
  const [parent, setParent] = useState(
    taxon ? (taxon.parentId ?? TOP) : (parentId ?? TOP),
  );
  const [position, setPosition] = useState(String(taxon?.position ?? 0));
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  // A taxon cannot move under itself or one of its descendants.
  const excluded = new Set(taxon ? subtreeIds(taxons, taxon.id) : []);
  const parents = taxons.filter(({ id }) => !excluded.has(id));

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
      const result = taxon
        ? await update({
            data: {
              id: taxon.id,
              ...body,
              parentId: parent === TOP ? null : parent,
            },
          })
        : await create({
            data: {
              taxonomyId,
              ...body,
              parentId: parent === TOP ? undefined : parent,
            },
          });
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
        <DialogTitle>{taxon ? t('editTitle') : t('createTitle')}</DialogTitle>
      </DialogHeader>
      <FormError error={error} />
      <NameSlugFields
        idPrefix="taxon"
        name={name}
        slug={slug}
        maxName={100}
        maxSlug={100}
        autoSlug={taxon === undefined}
        onChange={(next) => {
          setName(next.name);
          setSlug(next.slug);
        }}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="taxon-parent">{t('parent')}</Label>
        <Select value={parent} onValueChange={setParent}>
          <SelectTrigger id="taxon-parent" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TOP}>{t('topLevel')}</SelectItem>
            {parents.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {' '.repeat(candidate.depth - 1)}
                {candidate.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="taxon-position">{t('position')}</Label>
        <Input
          id="taxon-position"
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
