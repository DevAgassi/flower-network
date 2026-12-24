import { useState } from 'react';
import { MAX_LINE_QTY } from '#/cart/cart-logic';
import { type AddStatus, useAddToCart } from '#/cart/use-add-to-cart';

export interface Buy {
  qty: number;
  setQty: (value: number) => void;
  /** The result for the chosen variant; that of another one is not shown. */
  status: AddStatus;
  error: string | null;
  /** A request is on its way, whichever variant it is for. */
  busy: boolean;
  add: () => void;
}

/** The quantity and the purchase, shared by the card and the bar of a phone. */
export function useBuy(locale: string, variantId: string): Buy {
  const { status, error, submit } = useAddToCart(locale);
  const [qty, setQty] = useState(1);
  const [submitted, setSubmitted] = useState<string | null>(null);

  return {
    qty,
    setQty: (value) =>
      setQty(Math.min(MAX_LINE_QTY, Math.max(1, Math.trunc(value) || 1))),
    status: submitted === variantId ? status : 'idle',
    error,
    busy: status === 'busy',
    add: () => {
      setSubmitted(variantId);
      void submit(() => variantId, qty);
    },
  };
}
