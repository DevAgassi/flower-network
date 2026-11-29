import {
  createSupplierRequestSchema,
  listSuppliersQuerySchema,
  updateSupplierRequestSchema,
} from './procurement.contract.js';

describe('supplier contract', () => {
  it.each(['12345678', '1234567890'])('accepts tax id %s', (taxId) => {
    expect(
      createSupplierRequestSchema.safeParse({ name: 'Roses Ltd', taxId })
        .success,
    ).toBe(true);
  });

  it.each(['1234567', '123456789', '12345678901', '1234567a', '12 345 678'])(
    'rejects tax id %s',
    (taxId) => {
      expect(
        createSupplierRequestSchema.safeParse({ name: 'Roses Ltd', taxId })
          .success,
      ).toBe(false);
    },
  );

  it('needs only a name; trims it and rejects a blank one', () => {
    expect(
      createSupplierRequestSchema.parse({ name: '  Roses Ltd ' }).name,
    ).toBe('Roses Ltd');
    expect(createSupplierRequestSchema.safeParse({ name: '  ' }).success).toBe(
      false,
    );
  });

  it('validates phone and email', () => {
    const ok = {
      name: 'Roses Ltd',
      phone: '+380 44 123 45 67',
      email: ' orders@example.com ',
    };
    expect(createSupplierRequestSchema.parse(ok).email).toBe(
      'orders@example.com',
    );
    expect(
      createSupplierRequestSchema.safeParse({ ...ok, phone: 'call me' })
        .success,
    ).toBe(false);
    expect(
      createSupplierRequestSchema.safeParse({ ...ok, email: 'not-an-email' })
        .success,
    ).toBe(false);
    expect(
      createSupplierRequestSchema.safeParse({
        ...ok,
        email: `${'a'.repeat(250)}@example.com`,
      }).success,
    ).toBe(false);
  });

  it('rejects an empty patch and accepts null to clear a field', () => {
    expect(updateSupplierRequestSchema.safeParse({}).success).toBe(false);
    expect(
      updateSupplierRequestSchema.safeParse({
        taxId: null,
        phone: null,
        email: null,
        note: null,
      }).success,
    ).toBe(true);
    expect(updateSupplierRequestSchema.safeParse({ name: null }).success).toBe(
      false,
    );
    expect(
      updateSupplierRequestSchema.safeParse({ status: 'archived' }).success,
    ).toBe(true);
  });

  it('defaults the page size and rejects a blank search', () => {
    expect(listSuppliersQuerySchema.parse({}).limit).toBe(50);
    expect(listSuppliersQuerySchema.safeParse({ q: ' ' }).success).toBe(false);
  });
});
