import { BadRequestException } from '@nestjs/common';

export interface CostedLine {
  qty: number;
  unitCost: bigint;
}

/** Cost of one line, minor units; bigint so large documents stay exact. */
export function lineTotal(line: CostedLine): bigint {
  return BigInt(line.qty) * line.unitCost;
}

/** Cost of a document: the sum of its lines, minor units. */
export function receiptTotal(lines: readonly CostedLine[]): bigint {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0n);
}

/** `GR-<n>`: the number the API shows for a receipt. */
export function formatReceiptNumber(n: number): string {
  return `GR-${n}`;
}

/** Goods cannot have arrived in the future: `400`. */
export function assertNotFuture(
  receivedAt: Date | null | undefined,
  now = new Date(),
): void {
  if (receivedAt && receivedAt.getTime() > now.getTime()) {
    throw new BadRequestException('receivedAt cannot be in the future');
  }
}
