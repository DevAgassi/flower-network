import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { Textarea } from '#/components/ui/textarea';
import type { ApiError } from '#/server/failure';
import { type SupplierFields, fieldsOf } from '#/suppliers/payload';
import type { Supplier } from '#/server/suppliers.functions';

interface SupplierFormProps {
  /** Existing supplier (edit) or nothing (create). */
  supplier?: Supplier;
  submitLabel: string;
  error: ApiError | null;
  pending: boolean;
  /** Without `procurement:manage` the form is read-only. */
  readOnly?: boolean;
  /** Edit mode: Save stays disabled while this says there is nothing to save. */
  isPristine?: (fields: SupplierFields) => boolean;
  onSubmit: (fields: SupplierFields) => void;
}

/** Fields shared by "add supplier" and "edit supplier". The API repeats every check. */
export function SupplierForm({
  supplier,
  submitLabel,
  error,
  pending,
  readOnly = false,
  isPristine,
  onSubmit,
}: SupplierFormProps) {
  const t = useTranslations('suppliers.form');
  const common = useTranslations('common');
  const [fields, setFields] = useState<SupplierFields>(() =>
    fieldsOf(supplier),
  );

  function set(key: keyof SupplierFields, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(fields);
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      <FormError error={error} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="supplier-name">{t('name')}</Label>
        <Input
          id="supplier-name"
          value={fields.name}
          maxLength={200}
          required
          readOnly={readOnly}
          pattern=".*\S.*"
          title={common('notBlank')}
          onChange={(event) => set('name', event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="supplier-tax-id">{t('taxId')}</Label>
        <Input
          id="supplier-tax-id"
          inputMode="numeric"
          value={fields.taxId}
          maxLength={10}
          readOnly={readOnly}
          pattern="([0-9]{8}|[0-9]{10})?"
          title={t('taxIdHint')}
          onChange={(event) => set('taxId', event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('taxIdHint')}</p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="supplier-contact">{t('contactName')}</Label>
        <Input
          id="supplier-contact"
          value={fields.contactName}
          maxLength={200}
          readOnly={readOnly}
          onChange={(event) => set('contactName', event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="supplier-phone">{t('phone')}</Label>
        <Input
          id="supplier-phone"
          type="tel"
          value={fields.phone}
          maxLength={31}
          readOnly={readOnly}
          pattern="(\+?[0-9 \(\)\-]{5,31})?"
          title={t('phoneHint')}
          onChange={(event) => set('phone', event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('phoneHint')}</p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="supplier-email">{t('email')}</Label>
        <Input
          id="supplier-email"
          type="email"
          value={fields.email}
          maxLength={254}
          readOnly={readOnly}
          onChange={(event) => set('email', event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="supplier-address">{t('address')}</Label>
        <Input
          id="supplier-address"
          value={fields.address}
          maxLength={500}
          readOnly={readOnly}
          onChange={(event) => set('address', event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="supplier-note">{t('note')}</Label>
        <Textarea
          id="supplier-note"
          value={fields.note}
          maxLength={2000}
          readOnly={readOnly}
          onChange={(event) => set('note', event.target.value)}
        />
      </div>
      {!readOnly && (
        <div>
          <Button
            type="submit"
            disabled={pending || (isPristine?.(fields) ?? false)}
          >
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}
