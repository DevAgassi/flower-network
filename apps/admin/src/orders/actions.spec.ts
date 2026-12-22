import { describe, expect, it } from 'vitest';
import {
  isCancellable,
  isRefundable,
  isReturnable,
  nextStep,
  ORDER_STATES,
  owesMoney,
  type StepInput,
} from './actions';

const order = (input: Partial<Omit<StepInput, 'shipment'>>): StepInput => ({
  state: 'confirmed',
  paymentMethod: 'online',
  paymentState: 'paid',
  shipment: { method: 'pickup' },
  ...input,
});
const courier = (input: Partial<Omit<StepInput, 'shipment'>>): StepInput => ({
  ...order(input),
  shipment: { method: 'courier' },
});

describe('nextStep', () => {
  it('walks a paid pickup order to the handover', () => {
    expect(nextStep(order({ state: 'confirmed' }))).toEqual({
      event: 'start_assembly',
    });
    expect(nextStep(order({ state: 'assembling' }))).toEqual({
      event: 'mark_ready',
    });
    expect(nextStep(order({ state: 'ready_for_pickup' }))).toEqual({
      event: 'complete',
    });
  });

  it('walks a courier order to the delivery', () => {
    expect(nextStep(courier({ state: 'assembling' }))).toEqual({
      event: 'dispatch',
    });
    expect(nextStep(courier({ state: 'in_delivery' }))).toEqual({
      event: 'complete',
    });
  });

  it('confirms a placed order only when it does not wait for an online payment', () => {
    for (const paymentState of ['pending', 'failed'] as const) {
      expect(nextStep(order({ state: 'placed', paymentState }))).toEqual({
        hint: 'awaitingPayment',
      });
    }
    expect(nextStep(order({ state: 'placed' }))).toEqual({ event: 'confirm' });
    expect(
      nextStep(
        order({
          state: 'placed',
          paymentMethod: 'in_store',
          paymentState: 'pending',
        }),
      ),
    ).toEqual({ event: 'confirm' });
  });

  it('sends an unpaid pickup to the counter', () => {
    expect(
      nextStep(
        order({
          state: 'ready_for_pickup',
          paymentMethod: 'in_store',
          paymentState: 'pending',
        }),
      ),
    ).toEqual({ hint: 'payAtCounter' });
  });

  it('completes a partly refunded order, but not one refunded in full', () => {
    expect(
      nextStep(
        courier({ state: 'in_delivery', paymentState: 'partially_refunded' }),
      ),
    ).toEqual({ event: 'complete' });
    for (const state of ['ready_for_pickup', 'in_delivery'] as const) {
      expect(nextStep(order({ state, paymentState: 'refunded' }))).toEqual({
        hint: 'notPaid',
      });
    }
  });

  it('has nothing to do in a final state', () => {
    for (const state of [
      'completed',
      'cancelled',
      'pickup_expired',
      'returned',
    ] as const) {
      expect(nextStep(order({ state }))).toBeNull();
    }
  });
});

describe('isCancellable and isReturnable', () => {
  it('cancels until the goods leave, returns after', () => {
    expect(ORDER_STATES.filter(isCancellable)).toEqual([
      'placed',
      'confirmed',
      'assembling',
      'ready_for_pickup',
    ]);
    expect(ORDER_STATES.filter(isReturnable)).toEqual([
      'in_delivery',
      'completed',
    ]);
  });
});

describe('isRefundable', () => {
  const none = {
    return: null,
    order_cancelled: null,
    overpayment: null,
    compensation: null,
  };

  it('needs a payment with something left for some reason', () => {
    expect(isRefundable([])).toBe(false);
    expect(isRefundable([{ limits: none }])).toBe(false);
    expect(isRefundable([{ limits: { ...none, compensation: '0' } }])).toBe(
      false,
    );
    expect(
      isRefundable([
        { limits: none },
        { limits: { ...none, order_cancelled: '100' } },
      ]),
    ).toBe(true);
  });
});

describe('owesMoney', () => {
  it('is a closed order whose payment has not gone back in full', () => {
    const paid = { paymentTotal: '1000', refundTotal: '400' };
    expect(owesMoney({ state: 'cancelled', ...paid })).toBe(true);
    expect(owesMoney({ state: 'pickup_expired', ...paid })).toBe(true);
    expect(owesMoney({ state: 'completed', ...paid })).toBe(false);
    expect(
      owesMoney({
        state: 'cancelled',
        paymentTotal: '1000',
        refundTotal: '1000',
      }),
    ).toBe(false);
    expect(
      owesMoney({ state: 'cancelled', paymentTotal: '0', refundTotal: '0' }),
    ).toBe(false);
  });
});
