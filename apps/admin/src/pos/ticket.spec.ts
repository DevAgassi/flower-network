import { describe, expect, it } from 'vitest';
import type { BouquetDraft } from './bouquet';
import {
  type PosProductLike,
  type TicketLine,
  addBouquet,
  addToTicket,
  cashDueOf,
  changeDue,
  changeQty,
  demandByVariant,
  needsQuote,
  overAvailable,
  quotedLines,
  removeLine,
  replaceBouquet,
  saleBody,
  setAvailability,
  setLineDiscount,
  shortVariantIds,
  ticketTotal,
} from './ticket';

const rose: PosProductLike = {
  variantId: 'v1',
  productName: 'Rose',
  label: ['60 cm'],
  sku: 'ROSE-60',
  unitPrice: '12550',
  availableQty: 3,
};
const ribbon: PosProductLike = {
  ...rose,
  variantId: 'v2',
  productName: 'Ribbon',
  label: [],
  sku: 'RIB',
  unitPrice: '500',
  availableQty: 1,
};

describe('addToTicket', () => {
  it('adds a line, then +1, never above the available quantity', () => {
    let lines = addToTicket([], rose);
    expect(lines).toHaveLength(1);
    lines = addToTicket(lines, rose);
    lines = addToTicket(lines, rose);
    expect(lines[0]?.qty).toBe(3);
    expect(addToTicket(lines, rose)).toBe(lines);
  });

  it('does not add a product with nothing available', () => {
    expect(addToTicket([], { ...rose, availableQty: 0 })).toEqual([]);
  });

  it('caps a line at 1000 pieces', () => {
    const big = { ...rose, availableQty: 5000 };
    let lines = addToTicket([], big);
    lines = changeQty(lines, 'v1', 5000);
    expect(lines[0]?.qty).toBe(1000);
    expect(addToTicket(lines, big)).toBe(lines);
  });

  it('refuses a 101st line', () => {
    let lines: readonly TicketLine[] = [];
    for (let i = 0; i < 100; i++) {
      lines = addToTicket(lines, { ...rose, variantId: `v${i}` });
    }
    expect(lines).toHaveLength(100);
    expect(addToTicket(lines, { ...rose, variantId: 'extra' })).toBe(lines);
  });
});

describe('changeQty and removeLine', () => {
  it('keeps the qty between 1 and the available quantity', () => {
    const lines = addToTicket([], rose);
    expect(changeQty(lines, 'v1', -1)[0]?.qty).toBe(1);
    expect(changeQty(lines, 'v1', 1)[0]?.qty).toBe(2);
    expect(changeQty(lines, 'v1', 10)[0]?.qty).toBe(3);
  });

  it('removes a line', () => {
    const lines = addToTicket(addToTicket([], rose), ribbon);
    expect(removeLine(lines, 'v1').map((l) => l.id)).toEqual(['v2']);
  });
});

describe('ticketTotal', () => {
  it('sums unit price × qty in minor units', () => {
    let lines = addToTicket([], rose);
    lines = changeQty(lines, 'v1', 2);
    lines = addToTicket(lines, ribbon);
    expect(ticketTotal(lines)).toBe(12550n * 3n + 500n);
  });

  it('stays exact beyond the safe integer range', () => {
    const lines = addToTicket([], {
      ...rose,
      unitPrice: '9007199254740993',
      availableQty: 2,
    });
    expect(ticketTotal(changeQty(lines, 'v1', 1))).toBe(18014398509481986n);
  });

  it('is zero for an empty ticket', () => {
    expect(ticketTotal([])).toBe(0n);
  });
});

describe('availability', () => {
  it('flags lines above what the store can sell, after availability drops', () => {
    let lines = changeQty(addToTicket([], rose), 'v1', 2);
    lines = setAvailability(lines, new Map([['v1', 1]]));
    expect(overAvailable(lines).map((l) => l.variantId)).toEqual(['v1']);
    lines = changeQty(lines, 'v1', -1);
    expect(overAvailable(lines)).toEqual([]);
  });
});

const draft = (overrides: Partial<BouquetDraft> = {}): BouquetDraft => ({
  name: ' Wedding ',
  qty: 2,
  components: [
    {
      variantId: 'v1',
      productName: 'Rose',
      label: [],
      sku: 'ROSE-60',
      unitPrice: 1000n,
      qty: 7,
      availableQty: 20,
    },
    {
      variantId: 'v3',
      productName: 'Green',
      label: [],
      sku: 'GRN',
      unitPrice: 500n,
      qty: 2,
      availableQty: 10,
    },
  ],
  ...overrides,
});

describe('bouquet lines', () => {
  it('adds a bouquet as one line keyed by its own id and prices it from the components', () => {
    const plain = addToTicket([], rose);
    const lines = addBouquet(plain, 'b1', draft());
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({
      kind: 'bouquet',
      id: 'b1',
      name: 'Wedding',
    });
    // 1 plain rose + 2 bouquets of (7 x 1000 + 2 x 500)
    expect(ticketTotal(lines)).toBe(12550n + 16000n);
  });

  it('keeps adding the same product to its own line next to a bouquet', () => {
    let lines = addBouquet([], 'b1', draft());
    lines = addToTicket(lines, rose);
    lines = addToTicket(lines, rose);
    expect(lines.filter((l) => l.kind === 'variant')).toHaveLength(1);
    expect(lines.find((l) => l.id === 'v1')).toMatchObject({ qty: 2 });
  });

  it('refuses a draft that is not ready, the 21st bouquet and the 101st line', () => {
    expect(addBouquet([], 'b', draft({ name: '  ' }))).toEqual([]);
    expect(addBouquet([], 'b', draft({ components: [] }))).toEqual([]);
    let lines: readonly TicketLine[] = [];
    for (let i = 0; i < 20; i++) lines = addBouquet(lines, `b${i}`, draft());
    expect(addBouquet(lines, 'extra', draft())).toBe(lines);
    let full: readonly TicketLine[] = [];
    for (let i = 0; i < 100; i++) {
      full = addToTicket(full, { ...rose, variantId: `x${i}` });
    }
    expect(addBouquet(full, 'extra', draft())).toBe(full);
  });

  it('changes the qty of a bouquet line between 1 and 100, and removes it by id', () => {
    let lines = addBouquet([], 'b1', draft({ qty: 1 }));
    expect(changeQty(lines, 'b1', -1)[0]).toMatchObject({ qty: 1 });
    expect(changeQty(lines, 'b1', 500)[0]).toMatchObject({ qty: 100 });
    lines = removeLine(lines, 'b1');
    expect(lines).toEqual([]);
  });

  it('replaces an edited bouquet in place', () => {
    const lines = addBouquet(addToTicket([], rose), 'b1', draft());
    const edited = replaceBouquet(lines, 'b1', draft({ name: 'Mini', qty: 1 }));
    expect(edited.map((l) => l.id)).toEqual(['v1', 'b1']);
    expect(edited[1]).toMatchObject({ name: 'Mini', qty: 1 });
    expect(replaceBouquet(lines, 'b1', draft({ name: '' }))).toBe(lines);
  });

  it('builds the sale body with trimmed names and no variant ids on bouquets', () => {
    const lines = addBouquet(addToTicket([], rose), 'b1', draft());
    expect(saleBody(lines)).toEqual({
      lines: [{ variantId: 'v1', qty: 1 }],
      bouquets: [
        {
          name: 'Wedding',
          qty: 2,
          components: [
            { variantId: 'v1', qty: 7 },
            { variantId: 'v3', qty: 2 },
          ],
        },
      ],
    });
  });
});

describe('discounts, fees and promo codes', () => {
  const discount = {
    value: { percent: 10 },
    reason: 'quality',
    note: null,
  } as const;

  it('sends the discounts, the fee and the code only where they are set', () => {
    let lines = addBouquet(addToTicket([], rose), 'b1', draft({ fee: 5000n }));
    expect(saleBody(lines).bouquets[0]).toMatchObject({ fee: '5000' });
    lines = setLineDiscount(lines, 'v1', discount);
    expect(saleBody(lines, { discount })).toMatchObject({
      lines: [{ discount: { percent: 10, reason: 'quality' } }],
      discount: { percent: 10 },
    });
    expect(saleBody(lines).bouquets[0]).not.toHaveProperty('discount');
    lines = setLineDiscount(lines, 'v1', undefined);
    const body = saleBody(lines, { couponCode: 'SPRING10' });
    expect(body.lines[0]).toEqual({ variantId: 'v1', qty: 1 });
    expect(body).toMatchObject({ couponCode: 'SPRING10' });
  });

  it('keeps the discount of a line when its quantity or bouquet changes', () => {
    let lines = addBouquet(addToTicket([], rose), 'b1', draft());
    lines = setLineDiscount(lines, 'v1', discount);
    lines = setLineDiscount(lines, 'b1', discount);
    lines = changeQty(lines, 'v1', 1);
    lines = replaceBouquet(lines, 'b1', draft({ qty: 3 }));
    expect(lines.map((l) => l.discount)).toEqual([discount, discount]);
  });

  it('asks the API for the total only when the price differs from the catalog', () => {
    const lines = addToTicket([], rose);
    expect(needsQuote(lines, {})).toBe(false);
    expect(needsQuote([], { couponCode: 'X' })).toBe(false);
    expect(needsQuote(lines, { couponCode: 'X' })).toBe(true);
    expect(needsQuote(lines, { discount })).toBe(true);
    expect(needsQuote(setLineDiscount(lines, 'v1', discount), {})).toBe(true);
    expect(needsQuote(addBouquet([], 'b', draft()), {})).toBe(false);
    expect(needsQuote(addBouquet([], 'b', draft({ fee: 1n })), {})).toBe(true);
  });

  it('finds the quoted line of each ticket line, whatever the order on the screen', () => {
    let lines = addBouquet([], 'b1', draft());
    lines = addToTicket(lines, rose);
    lines = addBouquet(lines, 'b2', draft());
    lines = addToTicket(lines, ribbon);
    const quoted = quotedLines(lines, {
      lines: ['rose', 'ribbon'],
      bouquets: ['first', 'second'],
    });
    expect([...quoted]).toEqual([
      ['b1', 'first'],
      ['v1', 'rose'],
      ['b2', 'second'],
      ['v2', 'ribbon'],
    ]);
  });
});

describe('demand over lines and bouquet components', () => {
  it('sums a variant over a plain line and every bouquet', () => {
    // rose: 1 in a line + 7 x 2 in bouquets
    const lines = addBouquet(addToTicket([], rose), 'b1', draft());
    expect(demandByVariant(lines).get('v1')).toBe(15);
    expect(demandByVariant(lines).get('v3')).toBe(4);
  });

  it('flags a variant over its availability, naming the requested pieces', () => {
    let lines = addBouquet([], 'b1', draft());
    lines = addToTicket(lines, { ...rose, availableQty: 20 });
    lines = changeQty(lines, 'v1', 5);
    // 14 in bouquets + 6 in the line = 20: still fine
    expect(overAvailable(lines)).toEqual([]);
    lines = setAvailability(lines, new Map([['v1', 10]]));
    const over = overAvailable(lines);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({
      variantId: 'v1',
      availableQty: 10,
      requested: 20,
    });
  });

  it('applies a stock conflict to bouquet components and names the short ones', () => {
    let lines = addBouquet([], 'b1', draft());
    lines = setAvailability(lines, new Map([['v3', 1]]));
    const bouquet = lines[0];
    expect(
      bouquet?.kind === 'bouquet' && bouquet.components[1]?.availableQty,
    ).toBe(1);
    expect(overAvailable(lines).map((o) => o.variantId)).toEqual(['v3']);
    expect(
      shortVariantIds(lines, [{ variantId: 'v3' }, { variantId: 'zz' }, {}]),
    ).toEqual(new Set(['v3']));
  });
});

describe('cashDueOf', () => {
  it('rounds cash to the step of the shift and leaves a card total exact', () => {
    expect(cashDueOf(12345n, 'pos_cash', 50)).toBe(12350n);
    expect(cashDueOf(12320n, 'pos_cash', 50)).toBe(12300n);
    expect(cashDueOf(12380n, 'pos_cash', 50)).toBe(12400n);
    expect(cashDueOf(12345n, 'pos_card', 50)).toBe(12345n);
  });

  it('is the exact total without a step', () => {
    expect(cashDueOf(12345n, 'pos_cash', null)).toBe(12345n);
  });

  it('gives the change against the cash due, not the total', () => {
    expect(changeDue(cashDueOf(12345n, 'pos_cash', 50), '200', 'UAH')).toEqual({
      status: 'ok',
      change: 7650n,
    });
  });
});

describe('changeDue', () => {
  it('is empty without input', () => {
    expect(changeDue(1000n, '  ', 'UAH')).toEqual({ status: 'empty' });
  });

  it('computes the change', () => {
    expect(changeDue(12550n, '200', 'UAH')).toEqual({
      status: 'ok',
      change: 7450n,
    });
    expect(changeDue(12550n, '125,50', 'UAH')).toEqual({
      status: 'ok',
      change: 0n,
    });
  });

  it('reports a short amount and invalid text', () => {
    expect(changeDue(12550n, '100', 'UAH')).toEqual({
      status: 'short',
      shortBy: 2550n,
    });
    expect(changeDue(12550n, 'abc', 'UAH')).toEqual({ status: 'invalid' });
    expect(changeDue(12550n, '-5', 'UAH')).toEqual({ status: 'invalid' });
  });
});
