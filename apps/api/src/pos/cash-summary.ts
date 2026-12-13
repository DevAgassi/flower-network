/** Sums of one shift's operations, minor units. */
export interface ShiftTotals {
  cashPayments: { count: number; amount: bigint };
  cardPayments: { count: number; amount: bigint };
  /** Refunds of counter payments paid back from the drawer (PAY-03). */
  cashRefunds: { count: number; amount: bigint };
  /** Refunds of counter card payments, made on the terminal (PAY-03). */
  cardRefunds: { count: number; amount: bigint };
  cashIn: bigint;
  cashOut: bigint;
  /** Sum of the signed `cash_rounding` of the cash payments (POS-07). */
  cashPaymentsRounding: bigint;
  /** Sum of the signed `cash_rounding` of the cash refunds (POS-07). */
  cashRefundsRounding: bigint;
}

/** A shift without operations. */
export function emptyTotals(): ShiftTotals {
  return {
    cashPayments: { count: 0, amount: 0n },
    cardPayments: { count: 0, amount: 0n },
    cashRefunds: { count: 0, amount: 0n },
    cardRefunds: { count: 0, amount: 0n },
    cashIn: 0n,
    cashOut: 0n,
    cashPaymentsRounding: 0n,
    cashRefundsRounding: 0n,
  };
}

/**
 * What should be in the drawer: opening cash + cash payments + their rounding
 * + cash in - cash out - cash refunds - their rounding (POS-07: the drawer
 * moves `amount + cash_rounding` for each cash payment and refund). Card
 * payments and card refunds do not touch the drawer.
 */
export function expectedCash(opening: bigint, totals: ShiftTotals): bigint {
  return (
    opening +
    totals.cashPayments.amount +
    totals.cashPaymentsRounding +
    totals.cashIn -
    totals.cashOut -
    totals.cashRefunds.amount -
    totals.cashRefundsRounding
  );
}

/** Counted - expected: negative is a shortage, positive a surplus. */
export function cashDifference(counted: bigint, expected: bigint): bigint {
  return counted - expected;
}
