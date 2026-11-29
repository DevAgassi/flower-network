/** Line and document totals in minor units. Exact `bigint` arithmetic; money never goes through `number`. */

export function lineTotal(qty: number, unitCost: bigint): bigint {
  return BigInt(qty) * unitCost;
}

export function documentTotal(
  lines: readonly { qty: number; unitCost: bigint }[],
): bigint {
  return lines.reduce(
    (sum, line) => sum + lineTotal(line.qty, line.unitCost),
    0n,
  );
}
