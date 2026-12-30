import type { Transaction } from "@/lib/types";
import type { Split } from "@/lib/yahoo";

const RATIO_TOLERANCE = 0.02;
const VALUE_TOLERANCE = 0.02;
const MAX_EARLY_BOOKING_DAYS = 7;

function isClose(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b));
}

function daysBefore(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

type SplitBooking = { oldUnits: Transaction; newUnits: Transaction };

/**
 * DEGIRO books a split as a same-day pair of trades: all old units out, the new units in, at (nearly) equal
 * value. Returns that pair, or undefined if DEGIRO hasn't booked this split (yet).
 */
function findBooking(txns: Transaction[], isin: string, split: Split): SplitBooking | undefined {
  const earliest = daysBefore(split.date, MAX_EARLY_BOOKING_DAYS);
  const candidates = txns.filter((t) => t.isin === isin && t.date >= earliest);
  for (const oldUnits of candidates) {
    const newUnits = candidates.find(
      (t) =>
        t.date === oldUnits.date &&
        t.quantity * oldUnits.quantity < 0 &&
        isClose(-t.quantity / oldUnits.quantity, split.ratio, RATIO_TOLERANCE) &&
        isClose(-t.totalEUR, oldUnits.totalEUR, VALUE_TOLERANCE)
    );
    if (newUnits) return { oldUnits, newUnits };
  }
  return undefined;
}

export type SplitAdjustedTransaction = Transaction & {
  isSplitBooking: boolean; // one leg of DEGIRO's split administration, not a real purchase or sale
};

/**
 * Restates transaction quantities in today's (post-split) units.
 *
 * Yahoo rewrites its whole price history after a split, while transactions keep the units they were traded
 * in, so multiplying the two undervalues everything held before the split by the split ratio. Yahoo's own
 * split events drive the adjustment because they're what says its prices have been restated. Only
 * `quantity` changes; cash amounts are unaffected by a split. Returns new objects.
 */
export function splitAdjustTransactions(
  txns: Transaction[],
  splitsByIsin: Map<string, Split[]>
): SplitAdjustedTransaction[] {
  const factors = new Map<Transaction, number>();
  const bookingLegs = new Set<Transaction>();
  for (const [isin, splits] of splitsByIsin) {
    for (const split of splits) {
      const booking = findBooking(txns, isin, split);
      if (booking) bookingLegs.add(booking.oldUnits).add(booking.newUnits);
      // Trades are in new units from the split date, or from DEGIRO's booking if that came first.
      const newUnitsFrom = booking && booking.oldUnits.date < split.date ? booking.oldUnits.date : split.date;
      for (const t of txns) {
        if (t.isin !== isin) continue;
        if (t.date < newUnitsFrom || t === booking?.oldUnits) factors.set(t, (factors.get(t) ?? 1) * split.ratio);
      }
    }
  }
  return txns.map((t) => ({
    ...t,
    quantity: t.quantity * (factors.get(t) ?? 1),
    isSplitBooking: bookingLegs.has(t),
  }));
}
