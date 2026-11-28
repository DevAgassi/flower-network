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
  type OptionType,
  type OptionValue,
  createOptionType,
  createOptionValue,
  updateOptionType,
  updateOptionValue,
} from '#/server/option-types.functions';

/** What the dialog edits: a type, or a value (of `optionType` when new). */
export type OptionTarget =
  | { kind: 'type'; optionType?: OptionType }
  | { kind: 'value'; optionType: OptionType; optionValue?: OptionValue };

interface OptionDialogProps {
  open: boolean;
  target: OptionTarget;
  onClose: () => void;
  /** Called after a successful save, before the dialog closes. */
  onSaved: () => Promise<void>;
}

/** Create or edit an option type or one of its values: name, slug (suggested from the name on create), position. */
export function OptionDialog({
  open,
  target,
  onClose,
  onSaved,
}: OptionDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        {/* Mounted only while open: every opening starts from the saved values. */}
        <OptionForm target={target} onClose={onClose} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  );
}

function OptionForm({
  target,
  onClose,
  onSaved,
}: Omit<OptionDialogProps, 'open'>) {
  const types = useTranslations('options.typeForm');
  const values = useTranslations('options.valueForm');
  const t = target.kind === 'type' ? types : values;
  const common = useTranslations('common');
  const createType = useServerFn(createOptionType);
  const updateType = useServerFn(updateOptionType);
  const createValue = useServerFn(createOptionValue);
  const updateValue = useServerFn(updateOptionValue);
  const existing =
    target.kind === 'type' ? target.optionType : target.optionValue;
  const [name, setName] = useState(existing?.name ?? '');
  const [slug, setSlug] = useState(existing?.slug ?? '');
  const [position, setPosition] = useState(String(existing?.position ?? 0));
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
      let result;
      if (target.kind === 'type') {
        result = target.optionType
          ? await updateType({ data: { id: target.optionType.id, ...body } })
          : await createType({ data: body });
      } else {
        result = target.optionValue
          ? await updateValue({ data: { id: target.optionValue.id, ...body } })
          : await createValue({
              data: { optionTypeId: target.optionType.id, ...body },
            });
      }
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
          {existing ? t('editTitle') : t('createTitle')}
        </DialogTitle>
      </DialogHeader>
      <FormError error={error} />
      <NameSlugFields
        idPrefix="option"
        name={name}
        slug={slug}
        maxName={100}
        maxSlug={100}
        autoSlug={existing === undefined}
        onChange={(next) => {
          setName(next.name);
          setSlug(next.slug);
        }}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="option-position">{t('position')}</Label>
        <Input
          id="option-position"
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
