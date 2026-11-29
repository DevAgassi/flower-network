/** Supplier form text fields → API bodies. An empty optional field is omitted on create and `null` (cleared) on edit. */

export interface SupplierFields {
  name: string;
  taxId: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  note: string;
}

type Saved = {
  [K in keyof SupplierFields]: K extends 'name' ? string : string | null;
};

const OPTIONAL = [
  'taxId',
  'contactName',
  'phone',
  'email',
  'address',
  'note',
] as const;

/** Form values of a saved supplier (null → empty text), or an empty form. */
export function fieldsOf(supplier?: Saved): SupplierFields {
  return {
    name: supplier?.name ?? '',
    taxId: supplier?.taxId ?? '',
    contactName: supplier?.contactName ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    note: supplier?.note ?? '',
  };
}

export function toCreateBody(fields: SupplierFields): {
  name: string;
  taxId?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  note?: string;
} {
  const body: ReturnType<typeof toCreateBody> = { name: fields.name.trim() };
  for (const key of OPTIONAL) {
    const value = fields[key].trim();
    if (value !== '') body[key] = value;
  }
  return body;
}

/** Only the fields that differ from the saved supplier; `{}` when nothing changed. */
export function toChanges(
  fields: SupplierFields,
  saved: Saved,
): { name?: string } & Partial<
  Record<(typeof OPTIONAL)[number], string | null>
> {
  const changes: ReturnType<typeof toChanges> = {};
  const name = fields.name.trim();
  if (name !== saved.name) changes.name = name;
  for (const key of OPTIONAL) {
    const value = fields[key].trim();
    if (value !== (saved[key] ?? ''))
      changes[key] = value === '' ? null : value;
  }
  return changes;
}
