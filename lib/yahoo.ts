const YAHOO_HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; PortfolioDashboard/1.0)" };

const DAILY_CLOSE_REVALIDATE_SECONDS = 10800; // 3h — EOD data doesn't change more often than once a day
const LIVE_QUOTE_REVALIDATE_SECONDS = 900; // 15m — for "today's change", which should track the market more closely

export type PriceSeries = Map<string, number>; // date (YYYY-MM-DD) -> close price

/** `ratio` = new units per old unit, e.g. 25 for a 25:1 split. `date` is the first day trading in new units. */
export type Split = { date: string; ratio: number };

export type DailyHistory = { closes: PriceSeries; splits: Split[] };

/**
 * Yahoo intraday timestamps land near market open in the exchange's local
 * timezone, so a plain UTC date conversion is stable for the EU/US venues
 * this app uses.
 */
function tsToDateKey(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

type ChartCacheEntry = { value?: unknown; expiresAt: number; pending?: Promise<unknown> };

// On globalThis so every route's bundle shares one cache.
const globalStore = globalThis as typeof globalThis & { __yahooChartCache?: Map<string, ChartCacheEntry> };
const chartCache = (globalStore.__yahooChartCache ??= new Map<string, ChartCacheEntry>());

const FAILURE_RETRY_MS = 60_000; // after a failed refresh, serve the last good value this long before retrying
const FETCH_TIMEOUT_MS = 15_000;

/**
 * Caches `load` for `ttlSeconds`. Unlike Next's fetch cache, an expired entry is refreshed *before*
 * returning: Next serves the expired value once and refreshes in the background, so the first visit after a
 * quiet period would show old prices (however old). If the refresh fails, the last good value is used.
 */
async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const entry: ChartCacheEntry = chartCache.get(key) ?? { expiresAt: 0 };
  chartCache.set(key, entry);
  if (Date.now() < entry.expiresAt) return entry.value as T;

  entry.pending ??= load()
    .then((value) => {
      entry.value = value;
      entry.expiresAt = Date.now() + ttlSeconds * 1000;
      return value;
    })
    .catch((err) => {
      if (entry.value === undefined) throw err;
      console.error(`Yahoo refresh failed, using last good data for ${key}`, err);
      entry.expiresAt = Date.now() + FAILURE_RETRY_MS;
      return entry.value;
    })
    .finally(() => {
      entry.pending = undefined;
    });
  return entry.pending as Promise<T>;
}

async function fetchChart(
  symbol: string,
  range: string,
  revalidateSeconds = DAILY_CLOSE_REVALIDATE_SECONDS,
  interval = "1d"
) {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&events=split`;
  return cached(url, revalidateSeconds, async () => {
    const res = await fetch(url, {
      headers: YAHOO_HEADERS,
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Yahoo chart fetch failed for ${symbol}: ${res.status}`);
    const json = await res.json();
    return json?.chart?.result?.[0];
  });
}

/**
 * Daily closes plus the splits Yahoo has already restated those closes for — quantities traded before a
 * split must be adjusted to match (see `lib/splits.ts`).
 *
 * Uses the actual close, not `adjclose`: that one is lowered for later dividends, so it doesn't match what
 * was paid for the units, and dividends are already counted separately from `data/dividends.json`.
 */
export async function fetchDailyCloses(symbol: string, range = "5y"): Promise<DailyHistory> {
  const result = await fetchChart(symbol, range);
  const series: PriceSeries = new Map();
  if (!result?.timestamp) return { closes: series, splits: [] };

  const timestamps: number[] = result.timestamp;
  const closes: (number | null)[] = result.indicators?.quote?.[0]?.close ?? [];

  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i];
    if (close == null) continue;
    series.set(tsToDateKey(timestamps[i]), close);
  }

  const splitEvents: { date: number; numerator: number; denominator: number }[] = Object.values(
    result.events?.splits ?? {}
  );
  const splits = splitEvents
    .filter((s) => s.numerator > 0 && s.denominator > 0)
    .map((s) => ({ date: tsToDateKey(s.date), ratio: s.numerator / s.denominator }));
  return { closes: series, splits };
}

export type LiveQuote = { price: number; previousClose: number; hasTradedToday: boolean };

function exchangeLocalDate(epochSeconds: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(epochSeconds * 1000)
  );
}

/**
 * Last hourly close Yahoo has for a given exchange-local date, or null.
 *
 * Only used to patch a hole in the daily bars (see `fetchLiveQuote`) — hourly closes track the official
 * daily close to within ~0.2%, so they're a good stand-in for a missing bar but not a replacement for
 * one that's actually there.
 */
async function fetchIntradayCloseForDate(symbol: string, date: string, timeZone: string): Promise<number | null> {
  const result = await fetchChart(symbol, "5d", LIVE_QUOTE_REVALIDATE_SECONDS, "1h");
  const timestamps: number[] = result?.timestamp ?? [];
  const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];
  for (let i = timestamps.length - 1; i >= 0; i--) {
    if (closes[i] != null && exchangeLocalDate(timestamps[i], timeZone) === date) return closes[i];
  }
  return null;
}

/**
 * Current price vs. the prior trading day's close, for "today's change" figures.
 *
 * Before an exchange's regular session opens, `regularMarketPrice` is still yesterday's closing trade
 * (Yahoo doesn't zero it out), so naively diffing against `previousClose` reports yesterday's move as
 * "today's change". `hasTradedToday` flags that case by comparing `regularMarketTime`'s exchange-local
 * date against today's — callers should treat today's change as 0 when it's false.
 *
 * `previousClose` is derived from the dated daily bars, not Yahoo's `chartPreviousClose` meta field —
 * that field has been observed returning a close from several trading days back instead of the true
 * prior session (e.g. reporting a 4-day-old close), which silently inflates "today's change" by whatever
 * moved across the skipped days. The bars are date-stamped, so the correct prior close can be found
 * directly: the last bar before whichever day `regularMarketPrice` itself reflects.
 */
export async function fetchLiveQuote(symbol: string): Promise<LiveQuote | null> {
  const result = await fetchChart(symbol, "5d", LIVE_QUOTE_REVALIDATE_SECONDS);
  const price = result?.meta?.regularMarketPrice;
  if (price == null) return null;

  const regularMarketTime = result?.meta?.regularMarketTime;
  const timeZone = result?.meta?.exchangeTimezoneName ?? "UTC";
  const hasTradedToday =
    regularMarketTime == null
      ? true
      : exchangeLocalDate(regularMarketTime, timeZone) === exchangeLocalDate(Date.now() / 1000, timeZone);

  const timestamps: number[] = result?.timestamp ?? [];
  const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];

  let previousClose: number | null = null;
  if (regularMarketTime != null && timestamps.length > 0) {
    const priceBarDate = exchangeLocalDate(regularMarketTime, timeZone);
    let priceBarIdx = -1;
    for (let i = timestamps.length - 1; i >= 0; i--) {
      if (exchangeLocalDate(timestamps[i], timeZone) === priceBarDate) {
        priceBarIdx = i;
        break;
      }
    }
    // Sessions Yahoo lists but has no close for, newest first — these are data holes, not non-trading
    // days (holidays are omitted from `timestamps` entirely, with no null placeholder). Skipping one
    // silently measures multiple days of movement as "today's change".
    const gapDates: string[] = [];
    for (let i = priceBarIdx - 1; i >= 0; i--) {
      if (closes[i] != null) {
        previousClose = closes[i];
        break;
      }
      gapDates.push(exchangeLocalDate(timestamps[i], timeZone));
    }
    if (gapDates.length > 0) {
      // The real prior session is the newest hole. Its daily bar is missing, but Yahoo has kept the
      // intraday bars often enough to recover a close from them.
      previousClose = (await fetchIntradayCloseForDate(symbol, gapDates[0], timeZone)) ?? previousClose;
    }
  }
  previousClose ??= result?.meta?.chartPreviousClose ?? result?.meta?.previousClose ?? null;
  if (previousClose == null) return null;

  return { price, previousClose, hasTradedToday };
}

/** Confirms a symbol has real chartable history and reports its quote currency. */
export async function probeSymbol(symbol: string): Promise<{ currency: string } | null> {
  try {
    const result = await fetchChart(symbol, "1mo");
    if (!result?.timestamp?.length) return null;
    return { currency: result.meta?.currency ?? "EUR" };
  } catch {
    return null;
  }
}

export type YahooQuote = { symbol: string; exchDisp?: string; typeDisp?: string; longname?: string; shortname?: string };

export async function searchYahoo(query: string): Promise<YahooQuote[]> {
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: YAHOO_HEADERS });
  if (!res.ok) throw new Error(`Yahoo search failed for ${query}: ${res.status}`);
  const json = await res.json();
  return (json?.quotes ?? []) as YahooQuote[];
}
