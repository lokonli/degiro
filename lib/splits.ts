import type { Transaction } from "@/lib/types";
import type { Split } from "@/lib/yahoo";

const RATIO_TOLERANCE = 0.02;
const VALUE_TOLERANCE = 0.02;

function isClose(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b));
}

/**
 * DEGIRO books a split as a same-day pair of trades: all old units out, the new units in, at (nearly) equal
 * value. Returns the old-unit leg of that pair, or undefined if DEGIRO hasn't booked this split.
 */
function findOldUnitsLeg(txns: Transaction[], isin: string, split: Split): Transaction | undefined {
  const candidates = txns.filter((t) => t.isin === isin && t.date >= split.date);
  return candidates.find((out) =>
    candidates.some(
      (into) =>
        into.date === out.date &&
        into.quantity * out.quantity < 0 &&
        isClose(-into.quantity / out.quantity, split.ratio, RATIO_TOLERANCE) &&
        isClose(-into.totalEUR, out.totalEUR, VALUE_TOLERANCE)
    )
  );
}

/**
 * Restates transaction quantities in today's (post-split) units.
 *
 * Yahoo rewrites its whole price history after a split, while transactions keep the units they were traded
 * in, so multiplying the two undervalues everything held before the split by the split ratio. Yahoo's own
 * split events drive the adjustment because they're what says its prices have been restated. Only
 * `quantity` changes; cash amounts are unaffected by a split. Returns new objects.
 */
export function splitAdjustTransactions(txns: Transaction[], splitsByIsin: Map<string, Split[]>): Transaction[] {
  const factors = new Map<Transaction, number>();
  for (const [isin, splits] of splitsByIsin) {
    for (const split of splits) {
      const oldUnitsLeg = findOldUnitsLeg(txns, isin, split);
      for (const t of txns) {
        if (t.isin !== isin) continue;
        if (t.date < split.date || t === oldUnitsLeg) factors.set(t, (factors.get(t) ?? 1) * split.ratio);
      }
    }
  }
  return txns.map((t) => {
    const factor = factors.get(t);
    return factor === undefined ? t : { ...t, quantity: t.quantity * factor };
  });
}
