import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';

export type CustomerRecord = ApiSchemas['CustomerRecord'];
export type CustomerPage = {
  items: CustomerRecord[];
  nextCursor: string | null;
};
export type CustomerOrder = ApiSchemas['OrderSummary'];
export type CustomerOrderPage = {
  items: CustomerOrder[];
  nextCursor: string | null;
};

// Validators mirror apps/api/src/customers/customers.contract.ts.
const idSchema = z.uuid();

export const listCustomers = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      q: z.string().trim().min(1).max(100).optional(),
      cursor: idSchema.optional(),
    }),
  )
  .handler(async ({ context, data }): Promise<CustomerPage> => {
    const { data: page, response } = await context.api.GET('/customers', {
      params: { query: data },
    });
    if (page) return page;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One customer, or null when the API answers 404. */
export const getCustomer = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<CustomerRecord | null> => {
      const { data, response } = await context.api.GET('/customers/{id}', {
        params: { path: { id } },
      });
      if (data) return data;
      onUnauthorized(response);
      if (response.status === 404) return null;
      throw new Error(`API responded ${response.status}`);
    },
  );

/** Orders of one customer: placed while signed in, and guest orders with the account's email. */
export const listCustomerOrders = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ customerId: idSchema, cursor: idSchema.optional() }))
  .handler(async ({ context, data }): Promise<CustomerOrderPage> => {
    const { data: page, response } = await context.api.GET('/orders', {
      params: { query: data },
    });
    if (page) return page;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });
