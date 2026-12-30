import { promises as fs } from "fs";
import path from "path";
import type { Transaction, InstrumentMap, Dividend } from "@/lib/types";

const DATA_DIR = path.join(process.cwd(), "data");
const TRANSACTIONS_PATH = path.join(DATA_DIR, "transactions.json");
const INSTRUMENTS_PATH = path.join(DATA_DIR, "instruments.json");
const DIVIDENDS_PATH = path.join(DATA_DIR, "dividends.json");

export async function readTransactions(): Promise<Transaction[]> {
  const raw = await fs.readFile(TRANSACTIONS_PATH, "utf-8");
  return JSON.parse(raw) as Transaction[];
}

export async function writeTransactions(txns: Transaction[]): Promise<void> {
  const sorted = [...txns].sort((a, b) =>
    a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)
  );
  await fs.writeFile(TRANSACTIONS_PATH, JSON.stringify(sorted, null, 2) + "\n", "utf-8");
}

export async function readInstruments(): Promise<InstrumentMap> {
  const raw = await fs.readFile(INSTRUMENTS_PATH, "utf-8");
  return JSON.parse(raw) as InstrumentMap;
}

export async function writeInstruments(map: InstrumentMap): Promise<void> {
  await fs.writeFile(INSTRUMENTS_PATH, JSON.stringify(map, null, 2) + "\n", "utf-8");
}

export async function readDividends(): Promise<Dividend[]> {
  const raw = await fs.readFile(DIVIDENDS_PATH, "utf-8");
  return JSON.parse(raw) as Dividend[];
}

export async function writeDividends(dividends: Dividend[]): Promise<void> {
  const sorted = [...dividends].sort((a, b) => a.date.localeCompare(b.date));
  await fs.writeFile(DIVIDENDS_PATH, JSON.stringify(sorted, null, 2) + "\n", "utf-8");
}

/**
 * Identity based purely on the trade's attributes. orderId can't be used: CSV imports carry DEGIRO's order
 * UUID while the API sync carries a numeric transaction id, and one order filled in parts has several rows
 * with the same UUID.
 */
function transactionCompositeKey(t: Pick<Transaction, "date" | "time" | "isin" | "quantity" | "price">): string {
  return `${t.date}|${t.time}|${t.isin}|${t.quantity}|${t.price}`;
}

/**
 * Rows of `incoming` that aren't in `existing` yet, whichever source either came from. Compares how often
 * each trade occurs rather than whether it does, since an order can have two identical partial fills.
 */
export function selectNewTransactions<T extends Transaction>(existing: Transaction[], incoming: T[]): T[] {
  const known = new Map<string, number>();
  for (const t of existing) {
    const key = transactionCompositeKey(t);
    known.set(key, (known.get(key) ?? 0) + 1);
  }
  return incoming.filter((t) => {
    const key = transactionCompositeKey(t);
    const remaining = known.get(key) ?? 0;
    if (remaining === 0) return true;
    known.set(key, remaining - 1);
    return false;
  });
}
