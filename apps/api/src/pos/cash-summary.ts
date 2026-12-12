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
  };
}

/**
 * What should be in the drawer: opening cash + cash payments + cash in -
 * cash out - cash refunds. Card payments and card refunds do not touch the
 * drawer.
 */
export function expectedCash(opening: bigint, totals: ShiftTotals): bigint {
  return (
    opening +
    totals.cashPayments.amount +
    totals.cashIn -
    totals.cashOut -
    totals.cashRefunds.amount
  );
}

/** Counted - expected: negative is a shortage, positive a surplus. */
export function cashDifference(counted: bigint, expected: bigint): bigint {
  return counted - expected;
}
