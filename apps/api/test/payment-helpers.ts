import request from 'supertest';
import type { App } from 'supertest/types.js';

/**
 * Adds the payment method a checkout would send: courier orders must be paid
 * online, pickup orders are paid in the store (confirmed at placement). An
 * explicit `paymentMethod` in `body` wins.
 */
export function withPayment<T extends { shipment?: unknown }>(
  body: T,
): T & { paymentMethod?: 'online' | 'in_store' } {
  const method = (body.shipment as { method?: string } | undefined)?.method;
  return {
    ...(method === undefined
      ? {}
      : { paymentMethod: method === 'courier' ? 'online' : 'in_store' }),
    ...body,
  } as T & { paymentMethod?: 'online' | 'in_store' };
}

/**
 * Pays an online order through the guest endpoint (the fake provider
 * completes it at once, which also confirms the order).
 */
export function payOrder(server: App, orderToken: string) {
  return request(server)
    .post('/orders/guest/payments')
    .set('X-Order-Token', orderToken);
}
