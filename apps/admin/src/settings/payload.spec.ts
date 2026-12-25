import { describe, expect, it } from 'vitest';
import type { NetworkSettings } from '#/server/settings.functions';
import { fieldsOf, toBody, toChanges } from './payload';

const SETTINGS: NetworkSettings = {
  currency: 'UAH',
  country: 'UA',
  timeZone: 'Europe/Kyiv',
  defaultLocale: null,
  cashRoundingStep: null,
  posDiscountLimitPercent: 10,
  configuredAt: null,
  currencyLocked: false,
};

describe('toBody', () => {
  it('sends every field, untouched ones too', () => {
    expect(toBody(fieldsOf(SETTINGS))).toEqual({
      currency: 'UAH',
      country: 'UA',
      timeZone: 'Europe/Kyiv',
      defaultLocale: null,
      cashRoundingStep: null,
      posDiscountLimitPercent: 10,
    });
  });
});

describe('toChanges', () => {
  it('is empty for untouched fields', () => {
    expect(toChanges(fieldsOf(SETTINGS), SETTINGS)).toEqual({});
  });

  it('sends only what changed', () => {
    expect(
      toChanges({ ...fieldsOf(SETTINGS), currency: 'GBP' }, SETTINGS),
    ).toEqual({ currency: 'GBP' });
  });

  it('maps "use the app default" to null and back', () => {
    expect(
      toChanges({ ...fieldsOf(SETTINGS), defaultLocale: 'en' }, SETTINGS),
    ).toEqual({ defaultLocale: 'en' });
    const withLocale = { ...SETTINGS, defaultLocale: 'en' };
    expect(
      toChanges({ ...fieldsOf(withLocale), defaultLocale: '' }, withLocale),
    ).toEqual({ defaultLocale: null });
  });

  it('sends the discount limit as a number, 0 too', () => {
    expect(
      toChanges(
        { ...fieldsOf(SETTINGS), posDiscountLimitPercent: '0' },
        SETTINGS,
      ),
    ).toEqual({ posDiscountLimitPercent: 0 });
  });

  it('maps the cash rounding step to a number and "Off" to null', () => {
    expect(
      toChanges({ ...fieldsOf(SETTINGS), cashRoundingStep: '50' }, SETTINGS),
    ).toEqual({ cashRoundingStep: 50 });
    const rounded = { ...SETTINGS, cashRoundingStep: 50 };
    expect(fieldsOf(rounded).cashRoundingStep).toBe('50');
    expect(
      toChanges({ ...fieldsOf(rounded), cashRoundingStep: '' }, rounded),
    ).toEqual({ cashRoundingStep: null });
  });
});
