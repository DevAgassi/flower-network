import { assertCanSeed } from './guards.js';

describe('assertCanSeed', () => {
  it('always refuses production, even with --reset and an empty database', () => {
    expect(() =>
      assertCanSeed({ nodeEnv: 'production', filledTables: [], reset: true }),
    ).toThrow(/NODE_ENV=production/);
  });

  it('refuses a non-empty database without --reset and says what to do', () => {
    expect(() =>
      assertCanSeed({
        nodeEnv: 'development',
        filledTables: ['locations', 'products'],
        reset: false,
      }),
    ).toThrow(/locations, products[\s\S]*--reset[\s\S]*--database/);
  });

  it('allows a non-empty database with --reset', () => {
    expect(() =>
      assertCanSeed({
        nodeEnv: 'development',
        filledTables: ['locations'],
        reset: true,
      }),
    ).not.toThrow();
  });

  it('refuses to open payments at monobank and WayForPay', () => {
    const input = { nodeEnv: 'development', filledTables: [], reset: true };
    for (const defaultPaymentProvider of ['monobank', 'wayforpay']) {
      expect(() => assertCanSeed({ ...input, defaultPaymentProvider })).toThrow(
        /PAYMENT_PROVIDERS=fake/,
      );
    }
    expect(() =>
      assertCanSeed({ ...input, defaultPaymentProvider: 'liqpay' }),
    ).not.toThrow();
  });

  it('refuses while scheduled jobs run on the database, even with --reset', () => {
    expect(() =>
      assertCanSeed({
        nodeEnv: 'development',
        filledTables: [],
        reset: true,
        jobsRunning: true,
      }),
    ).toThrow(/Stop it/);
  });

  it('allows an empty database', () => {
    expect(() =>
      assertCanSeed({ nodeEnv: undefined, filledTables: [], reset: false }),
    ).not.toThrow();
  });
});
