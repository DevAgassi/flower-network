import { describe, expect, it } from 'vitest';
import { fieldsOf, toChanges, toCreateBody } from './payload';

const saved = {
  name: 'Roses Ltd',
  taxId: '12345678',
  contactName: null,
  phone: '+380 44 123 45 67',
  email: null,
  address: null,
  note: null,
};

describe('toCreateBody', () => {
  it('trims and omits empty optional fields', () => {
    expect(
      toCreateBody({
        ...fieldsOf(),
        name: '  Roses  ',
        phone: ' ',
        taxId: '12345678',
      }),
    ).toEqual({ name: 'Roses', taxId: '12345678' });
  });
});

describe('toChanges', () => {
  it('is empty for an untouched form', () => {
    expect(toChanges(fieldsOf(saved), saved)).toEqual({});
  });

  it('ignores surrounding spaces', () => {
    expect(
      toChanges({ ...fieldsOf(saved), name: ' Roses Ltd ' }, saved),
    ).toEqual({});
  });

  it('sends only changed fields', () => {
    expect(
      toChanges({ ...fieldsOf(saved), name: 'Tulips', note: 'Fridays' }, saved),
    ).toEqual({ name: 'Tulips', note: 'Fridays' });
  });

  it('turns an emptied optional field into null', () => {
    expect(toChanges({ ...fieldsOf(saved), taxId: '' }, saved)).toEqual({
      taxId: null,
    });
  });
});
