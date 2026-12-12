import { type FormEvent, useState } from 'react';
import { Link, createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import {
  ReturnError,
  refusedOf,
  returnableOf,
} from '#/components/return-error';
import { ReturnForm, type ReturnFormValues } from '#/components/return-form';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { requirePermission } from '#/lib/require-permission';
import type { Failure } from '#/server/failure';
import {
  type ReturnOrder,
  createReturn,
  getOrderForReturn,
} from '#/server/returns.functions';

const ORDER_NUMBER = /^R[0-9]{9}$/;

export const Route = createFileRoute('/_app/_authed/returns/new')({
  validateSearch: z.object({
    orderNumber: z.string().regex(ORDER_NUMBER).optional().catch(undefined),
  }),
  beforeLoad: ({ context }) => requirePermission(context, 'orders:return'),
  component: NewReturn,
});

function NewReturn() {
  const search = Route.useSearch();
  const t = useTranslations('returns.create');
  const common = useTranslations('common');
  const orderStates = useTranslations('pos.orders.states');
  const router = useRouter();
  const lookup = useServerFn(getOrderForReturn);
  const create = useServerFn(createReturn);
  const [number, setNumber] = useState(search.orderNumber ?? '');
  const [order, setOrder] = useState<ReturnOrder | null>(null);
  const [lookupProblem, setLookupProblem] = useState<
    'invalid' | 'unknown' | null
  >(null);
  const [looking, setLooking] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState(false);

  async function find(event: FormEvent) {
    event.preventDefault();
    const value = number.trim().toUpperCase();
    setOrder(null);
    setFailure(null);
    if (!ORDER_NUMBER.test(value)) {
      setLookupProblem('invalid');
      return;
    }
    setLooking(true);
    try {
      const found = await lookup({ data: { number: value } });
      setLookupProblem(found ? null : 'unknown');
      setOrder(found);
    } finally {
      setLooking(false);
    }
  }

  async function onSubmit(values: ReturnFormValues) {
    if (!order) return;
    setPending(true);
    setFailure(null);
    try {
      const result = await create({
        data: {
          orderNumber: order.number,
          reason: values.reason,
          // Optional on create: omitted rather than null.
          note: values.note ?? undefined,
          items: values.items,
        },
      });
      if (result.ok) {
        await router.invalidate();
        await router.navigate({
          to: '/returns/$id',
          params: { id: result.return.id },
        });
      } else {
        setFailure(result);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/returns">{common('back')}</Link>
        </Button>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <form onSubmit={find} className="flex max-w-md items-end gap-2">
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="return-order-number">{t('orderNumber')}</Label>
          <Input
            id="return-order-number"
            placeholder={t('orderNumberPlaceholder')}
            value={number}
            onChange={(event) => setNumber(event.target.value)}
          />
        </div>
        <Button type="submit" disabled={looking}>
          {t('find')}
        </Button>
      </form>
      {lookupProblem && (
        <p role="alert" className="text-destructive text-sm">
          {t(`lookup.${lookupProblem}`)}
        </p>
      )}
      {order && (
        <>
          <p className="text-sm">
            {t('orderFound', {
              number: order.number,
              state: orderStates(order.state),
              lines: order.items.length,
            })}
          </p>
          <ReturnError failure={failure} />
          <ReturnForm
            // A fresh form for every order.
            key={order.number}
            lines={order.items}
            returnable={returnableOf(failure)}
            refused={refusedOf(failure)}
            submitLabel={t('submit')}
            pending={pending}
            onSubmit={onSubmit}
          />
        </>
      )}
    </div>
  );
}
