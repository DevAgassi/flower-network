import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import {
  CustomerAuthentication,
  CustomerGuard,
  OptionalCustomerGuard,
} from './customer.guard.js';
import type { CustomerSessionStore } from './customer-session.store.js';
import type { CustomersService } from './customers.service.js';

const TOKEN = 'a'.repeat(43);

function contextOf(headers: Record<string, string>) {
  const request = { headers } as unknown as Request;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { request, context };
}

describe('customer guards', () => {
  const sessions = { resolve: vi.fn() };
  const customers = { find: vi.fn() };
  const auth = new CustomerAuthentication(
    sessions as unknown as CustomerSessionStore,
    customers as unknown as CustomersService,
  );
  const guard = new CustomerGuard(auth);
  const optional = new OptionalCustomerGuard(auth);

  beforeEach(() => {
    sessions.resolve.mockReset();
    customers.find.mockReset();
  });

  it('sets the customer for a valid token', async () => {
    sessions.resolve.mockResolvedValue({ customerId: 'c1' });
    // The unverified contact phone must not reach the other modules.
    customers.find.mockResolvedValue({
      id: 'c1',
      email: null,
      verifiedPhone: '+380671234567',
      phone: '050 765 43 21',
    });
    const { request, context } = contextOf({ 'x-customer-token': TOKEN });

    expect(await guard.canActivate(context)).toBe(true);
    expect(request.customer).toEqual({
      id: 'c1',
      email: null,
      verifiedPhone: '+380671234567',
    });
    expect(request.customerToken).toBe(TOKEN);
    expect(sessions.resolve).toHaveBeenCalledWith(TOKEN);
  });

  it('answers 401 without the header, even with a staff bearer token', async () => {
    const { context } = contextOf({ authorization: `Bearer ${TOKEN}` });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(sessions.resolve).not.toHaveBeenCalled();
  });

  it('answers 401 for a malformed token without touching Redis', async () => {
    const { context } = contextOf({ 'x-customer-token': 'short' });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(sessions.resolve).not.toHaveBeenCalled();
  });

  it('answers 401 for an ended session', async () => {
    sessions.resolve.mockResolvedValue(null);
    const { context } = contextOf({ 'x-customer-token': TOKEN });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('answers 401 when the customer was deleted', async () => {
    sessions.resolve.mockResolvedValue({ customerId: 'gone' });
    customers.find.mockResolvedValue(undefined);
    const { context } = contextOf({ 'x-customer-token': TOKEN });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('the optional guard lets a guest through without a customer', async () => {
    for (const headers of [
      {} as Record<string, string>,
      { 'x-customer-token': 'bad' },
    ]) {
      const { request, context } = contextOf(headers);
      expect(await optional.canActivate(context)).toBe(true);
      expect(request.customer).toBeUndefined();
    }
    sessions.resolve.mockResolvedValue(null);
    const { request, context } = contextOf({ 'x-customer-token': TOKEN });
    expect(await optional.canActivate(context)).toBe(true);
    expect(request.customer).toBeUndefined();
  });

  it('the optional guard sets the customer of a valid token', async () => {
    sessions.resolve.mockResolvedValue({ customerId: 'c1' });
    customers.find.mockResolvedValue({ id: 'c1', email: 'a@example.com' });
    const { request, context } = contextOf({ 'x-customer-token': TOKEN });
    await optional.canActivate(context);
    expect(request.customer?.id).toBe('c1');
  });
});
