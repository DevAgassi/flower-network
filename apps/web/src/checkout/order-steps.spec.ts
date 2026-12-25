import { describe, expect, it } from 'vitest';
import { type OrderState, orderSteps, paymentMatters } from './order-steps';

const history = (...states: OrderState[]) =>
  states.map((state, i) => ({ state, at: `2026-05-04T0${i}:00:00Z` }));
const shape = (...args: Parameters<typeof orderSteps>) =>
  orderSteps(...args).map(({ state, phase }) => `${state}:${phase}`);

describe('orderSteps', () => {
  it('shows the way ahead of a new order, by its method', () => {
    expect(shape(history('placed'), 'pickup')).toEqual([
      'placed:now',
      'confirmed:next',
      'assembling:next',
      'ready_for_pickup:next',
      'completed:next',
    ]);
    expect(shape(history('placed'), 'courier')).toContain('in_delivery:next');
  });

  it('keeps the times of the steps behind', () => {
    const steps = orderSteps(history('placed', 'confirmed'), 'courier');
    expect(steps.map((s) => s.at)).toEqual([
      '2026-05-04T00:00:00Z',
      '2026-05-04T01:00:00Z',
      null,
      null,
      null,
    ]);
  });

  it('has nothing ahead of an order that is over', () => {
    expect(shape(history('placed', 'completed'), 'pickup')).toEqual([
      'placed:done',
      'completed:done',
    ]);
    expect(
      shape(history('placed', 'confirmed', 'cancelled'), 'pickup'),
    ).toEqual(['placed:done', 'confirmed:done', 'cancelled:now']);
  });
});

describe('paymentMatters', () => {
  it('leaves out a payment that a closed order does not wait for', () => {
    expect(paymentMatters({ state: 'placed', paymentState: 'pending' })).toBe(
      true,
    );
    expect(
      paymentMatters({ state: 'cancelled', paymentState: 'pending' }),
    ).toBe(false);
    expect(
      paymentMatters({ state: 'cancelled', paymentState: 'refunded' }),
    ).toBe(true);
  });
});
