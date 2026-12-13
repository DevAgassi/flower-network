import {
  type FiscalReceipt,
  type FiscalServiceReceipt,
  PermanentFiscalError,
} from '../fiscal-provider.js';
import type { ReceiptLine } from '../receipt-lines.js';

/**
 * Bodies of Checkbox receipt requests (FSC-03) and the mapping of our fiscal
 * documents onto them. Field names follow the Checkbox API
 * (`ReceiptSellPayload`, `ReceiptServicePayload`). Money is in kopecks, a
 * quantity in thousandths of a piece (1 piece = 1000).
 */

/** A Checkbox tax code of a good: a number or a letter. */
export type CheckboxTaxCode = number | string;

export interface CheckboxGood {
  good: {
    code: string;
    name: string;
    /** Kopecks per 1000 quantity units (one piece), > 0. */
    price: number;
    /** Omitted when the goods are not taxed (a non-VAT payer). */
    tax?: CheckboxTaxCode[];
  };
  /** Thousandths of a piece, > 0. */
  quantity: number;
  is_return?: true;
}

/** How Checkbox rounds a cash receipt: to 10 or to 50 kopecks. */
export type CheckboxRoundingMode = 'ROUND_10' | 'ROUND_50';

/** The Checkbox rounding mode of a cash rounding step; null when it has none. */
export function roundingModeOf(step: number): CheckboxRoundingMode | null {
  if (step === 10) return 'ROUND_10';
  if (step === 50) return 'ROUND_50';
  return null;
}

export interface CheckboxPayment {
  type: 'CASH' | 'CASHLESS';
  /** Kopecks, > 0. */
  value: number;
  label?: string;
}

export interface CheckboxSellBody {
  /** Our document id: Checkbox's id of the receipt and our idempotency key. */
  id: string;
  /** The person at the till; omitted online (the register's cashier signs). */
  cashier_name?: string;
  goods: CheckboxGood[];
  payments: CheckboxPayment[];
  footer?: string;
  /** Cash receipt rounded to 10 or 50 kopecks (POS-07); omitted otherwise. */
  rounding_mode?: CheckboxRoundingMode;
  /** For a return: Checkbox's id of the sale it returns. */
  related_receipt_id?: string;
}

export interface CheckboxServiceBody {
  id: string;
  /** Cash in is positive, cash out negative. */
  payment: { type: 'CASH'; value: number };
}

/**
 * Texts printed on the receipt. Checkbox registers receipts in Ukraine only,
 * where a receipt must be in Ukrainian, so they are not translated.
 */
export const CHECKBOX_TEXTS = {
  delivery: 'Доставка',
  item: 'Товар',
  onlinePayment: 'Інтернет еквайринг',
  cardPayment: 'Картка',
  order: (orderNumber: string) => `Замовлення ${orderNumber}`,
  pieces: (quantity: number) => `${quantity} шт.`,
} as const;

/** Goods codes of lines without a SKU. */
const DELIVERY_CODE = 'DELIVERY';
const ITEM_CODE = 'ITEM';

/** Kopecks as a JSON number; the amounts of one receipt are far below 2^53. */
function kopecks(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new Error('Amount does not fit a Checkbox number');
  }
  return result;
}

/**
 * Receipt lines as Checkbox goods.
 *
 * Checkbox computes a good's sum as price × quantity, the price being per
 * piece, while our line carries the amount of all its pieces. When the amount
 * does not divide by the quantity, the line becomes two goods of the same
 * name and code: `r` pieces at `p + 1` and `quantity − r` pieces at `p`
 * (`p` = amount ÷ quantity rounded down, `r` the remainder), which add up to
 * the amount exactly with the right number of pieces. When the amount is
 * below the quantity (`p` = 0, and Checkbox refuses a zero price) the line is
 * one good of one set at the whole amount, its name ending in the number of
 * pieces.
 *
 * Lines worth 0 (a free item, never a delivery: `allocateReceiptLines` drops
 * free delivery) are left out: Checkbox refuses a zero price and nothing was
 * paid for them.
 */
export function toCheckboxGoods(
  lines: readonly ReceiptLine[],
  options: { isReturn: boolean; taxCodes: readonly CheckboxTaxCode[] },
): CheckboxGood[] {
  const good = (
    line: ReceiptLine,
    name: string,
    price: bigint,
    pieces: number,
  ): CheckboxGood => ({
    good: {
      code: line.sku ?? (line.kind === 'shipping' ? DELIVERY_CODE : ITEM_CODE),
      name,
      price: kopecks(price),
      ...(options.taxCodes.length > 0 ? { tax: [...options.taxCodes] } : {}),
    },
    quantity: pieces * 1000,
    ...(options.isReturn ? { is_return: true as const } : {}),
  });

  return lines.flatMap((line): CheckboxGood[] => {
    if (line.amount < 0n) {
      throw new Error('Receipt line amount must not be negative');
    }
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new Error('Receipt line quantity must be a positive integer');
    }
    if (line.amount === 0n) return [];
    const name =
      line.kind === 'shipping'
        ? CHECKBOX_TEXTS.delivery
        : line.name.trim() || CHECKBOX_TEXTS.item;
    const quantity = BigInt(line.quantity);
    const price = line.amount / quantity;
    const rest = line.amount % quantity;
    if (rest === 0n) return [good(line, name, price, line.quantity)];
    if (price === 0n) {
      return [
        good(
          line,
          `${name}, ${CHECKBOX_TEXTS.pieces(line.quantity)}`,
          line.amount,
          1,
        ),
      ];
    }
    return [
      good(line, name, price + 1n, Number(rest)),
      good(line, name, price, line.quantity - Number(rest)),
    ];
  });
}

/** The sum Checkbox computes for goods: price per piece × pieces. */
export function checkboxGoodsSum(goods: readonly CheckboxGood[]): bigint {
  return goods.reduce(
    (sum, g) => sum + (BigInt(g.good.price) * BigInt(g.quantity)) / 1000n,
    0n,
  );
}

/**
 * A sale or return receipt as a Checkbox sell request. The goods add up to
 * the document amount exactly (checked here: a mismatch is a bug and must not
 * reach the register), and one payment carries the whole amount. A cash
 * receipt with a rounding step sets `rounding_mode` and the payment carries
 * the amount plus the rounding; a step Checkbox has no mode for is a
 * permanent error (a shift with such a step cannot open under Checkbox).
 */
export function toCheckboxSellBody(
  document: FiscalReceipt,
  options: { taxCodes: readonly CheckboxTaxCode[] },
): CheckboxSellBody {
  if (document.amount <= 0n) {
    throw new Error('Receipt amount must be positive');
  }
  const goods = toCheckboxGoods(document.lines, {
    isReturn: document.kind === 'return',
    taxCodes: options.taxCodes,
  });
  if (goods.length === 0 || checkboxGoodsSum(goods) !== document.amount) {
    throw new Error('Receipt lines do not add up to the receipt amount');
  }
  const cash = document.method === 'cash';
  const roundingMode =
    cash && document.cashRoundingStep !== null
      ? roundingModeOf(document.cashRoundingStep)
      : null;
  if (cash && document.cashRoundingStep !== null && roundingMode === null) {
    throw new PermanentFiscalError(
      `Checkbox does not support the cash rounding step ${document.cashRoundingStep}`,
    );
  }
  const paid = cash ? document.amount + document.cashRounding : document.amount;
  if (paid <= 0n) throw new Error('Receipt payment must be positive');
  const online = document.register === 'online';
  const label =
    document.method === 'cash'
      ? undefined
      : online
        ? CHECKBOX_TEXTS.onlinePayment
        : CHECKBOX_TEXTS.cardPayment;
  return {
    id: document.documentId,
    ...(document.cashier ? { cashier_name: document.cashier.name } : {}),
    goods,
    payments: [
      {
        type: document.method === 'cash' ? 'CASH' : 'CASHLESS',
        value: kopecks(paid),
        ...(label ? { label } : {}),
      },
    ],
    ...(roundingMode ? { rounding_mode: roundingMode } : {}),
    footer: CHECKBOX_TEXTS.order(document.orderNumber),
    ...(document.kind === 'return' && document.relatedProviderRef
      ? { related_receipt_id: document.relatedProviderRef }
      : {}),
  };
}

/** A cash in or cash out document as a Checkbox service receipt. */
export function toCheckboxServiceBody(
  document: FiscalServiceReceipt,
): CheckboxServiceBody {
  return serviceBody(
    document.documentId,
    document.kind === 'cash_in' ? document.amount : -document.amount,
  );
}

/** A service receipt of `value` kopecks (negative: cash out). */
export function serviceBody(id: string, value: bigint): CheckboxServiceBody {
  if (value === 0n) throw new Error('Service receipt amount must not be 0');
  return { id, payment: { type: 'CASH', value: kopecks(value) } };
}
