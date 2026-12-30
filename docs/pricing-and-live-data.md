# Pricing, live data, and the "value" endpoints

How `valueEUR`, `todayChangeEUR`, and `weekChangeEUR` are computed, what data
sources feed them, and why a DEGIRO-live-pricing attempt was reverted. Written
up after a debugging session that fixed several real bugs in this area —
read this before touching `lib/portfolio.ts`, `lib/yahoo.ts`,
`lib/degiroClient.ts`, `app/api/value/route.ts`, or `app/weekvalue/route.ts`.

## Data sources

- **Yahoo Finance** (`lib/yahoo.ts`) is the only price source in the app today.
  - `fetchDailyCloses` (range `5y`, cached 3h, actual closes) builds the historical EOD series
    that drives `portfolioValue`/`dates` in `lib/portfolio.ts` — performance
    charts, dividends math, `weekChangeEUR`, and `valueEUR` all trace back to
    this.
  - `fetchLiveQuote` (range `5d`, cached 15m) gives `todayChangeEUR`/
    `todayChangePct` — a `price` vs `previousClose` diff per held ISIN.
- **DEGIRO** (`lib/degiroClient.ts`) is used only for account data: syncing
  transactions and dividends (`lib/degiroSync.ts`, once/day +
  `POST /api/degiro-sync` on demand). It is **not** used for pricing — see
  "DEGIRO live pricing: tried and reverted" below for why.

## Dividends: actual closes, not `adjclose`

All prices use Yahoo's `quote.close`. `adjclose` is lowered for every later
dividend, so it understates what the units were worth and doesn't match what
was paid for them. Dividends are counted once, from `data/dividends.json`
(`netInvestedInclDividends`). `quote.close` *is* split-adjusted — see below.

## Fees

`fees` is negative and included in `totalEUR`, as in DEGIRO's CSV export. The
API reports a total *without* fees, so `fetchDegiroTransactions` adds them.

## Duplicate transactions

Import and sync both use `selectNewTransactions` (`lib/dataStore.ts`), which
matches on date, time, ISIN, quantity and price, and compares how often each
occurs. `orderId` can't be used: the CSV has an order UUID (shared by partial
fills), the API a numeric transaction id.

## Splits (`lib/splits.ts`)

After a split, Yahoo restates its **entire** price history in new units, but
transactions keep the units they were traded in. Multiplying the two
undervalued SPYI (25:1, 2026-02-23) and BNKE (80:1, 2026-10-27) before their
split dates, which showed as huge jumps in the charts and wrong yearly returns.

`fetchDailyCloses` returns Yahoo's split events with the closes, and
`splitAdjustTransactions` restates quantities before anything is computed:

- Yahoo's events drive it, since they indicate its prices were restated.
  `data/transactions.json` stays as DEGIRO reported it.
- DEGIRO books a split as a same-day out/in pair at equal value. The "out" leg
  is in old units and is scaled too, even when booked after Yahoo's split date
  (or up to a week before it). The pair is matched on ratio and value, so a
  real sale that day isn't scaled.

## `valueEUR` (`app/api/value/route.ts`)

`valueEUR = series.portfolioValue[lastIdx]` — the last point of the Yahoo EOD
series, for "today".

**Important**: during market hours, Yahoo's chart API returns an **in-progress
bar for "today"**, not a finalized prior close — so `portfolioValue[lastIdx]`
is already a live-ish price, not a stable EOD number. An earlier version of
this endpoint added `todayChangeEUR` on top of it, assuming
`portfolioValue[lastIdx]` was a completed close — that double-counted today's
move (roughly `2×liveMove` instead of `liveMove`) and was confirmed against a
live DEGIRO pull to be off by ~1%. Fixed: `valueEUR` is just
`portfolioValue[lastIdx]`, full stop. Do not add `todayChangeEUR` to it again.

## `todayChangeEUR` / `todayChangePct` (`lib/portfolio.ts`, `lib/yahoo.ts`)

Per held ISIN: `fetchLiveQuote(ticker)` gives `{price, previousClose,
hasTradedToday}`, converted to EUR (`liveEurPrice`, using a separately-fetched
live FX quote for non-EUR holdings), then diffed.

`hasTradedToday` exists because Yahoo's `regularMarketPrice` doesn't reset
before an exchange's regular session opens — it stays pinned to yesterday's
last trade. Without this guard, checking `todayChangeEUR` pre-market reports
*yesterday's* move instead of 0. It's computed by comparing
`regularMarketTime`'s exchange-local calendar date (via
`meta.exchangeTimezoneName`) against today's, per-instrument (each ETF's
exchange has its own timezone/session). When false, that holding contributes
zero change.

Known limitation: Yahoo's free-tier quotes lag DEGIRO's own real-time broker
feed by roughly 0.3-0.8% at any given moment — confirmed by cross-checking
against a live DEGIRO portfolio pull. This is accepted as-is (see below for
why fixing it via DEGIRO wasn't viable).

**`previousClose` is derived from the dated daily bars, not Yahoo's
`chartPreviousClose` meta field.** That field has been observed returning a
close from several trading days back instead of the true prior session (e.g.
reporting Monday's close as "previous" on a Friday) — this isn't rare or
range-dependent tweaking, it happened in production and inflated
`todayChangeEUR` by ~5x (€5,955 reported vs. €1,284 actually shown in DEGIRO)
for one real trading day. `fetchLiveQuote` now finds the daily bar matching
whatever day `regularMarketPrice`/`regularMarketTime` itself reflects, and
uses the closing price of the bar immediately before it — since the bars are
date-stamped, this is verifiable and doesn't depend on trusting a
Yahoo-computed field. Don't revert to `meta.chartPreviousClose` as the
primary source; it's only kept as a last-resort fallback when the bars array
is unusable.

**Yahoo also drops individual daily bars, which the date-walk alone doesn't
survive.** On 2026-08-05 every held instrument had a
2026-08-04 bar whose OHLCV were all `null` — at every range (`5d`, `1mo`,
`3mo`), so it wasn't a range artifact. Walking back for the last non-null
close therefore landed on 2026-08-03 and reported *two* days of movement as
"today's change", over 4x what DEGIRO showed. (That day
`chartPreviousClose` was worse still — five sessions back.)

The fix distinguishes a **data hole** from a **non-trading day**: a holiday is
omitted from `timestamps` entirely (verified against Good Friday and Easter
Monday 2026 — no null placeholder), whereas a hole is a present timestamp with
a `null` close. So when the backwards walk steps over any null-close bars, the
newest one is the real prior session, and `fetchLiveQuote` refetches at
`interval=1h` to recover that day's last intraday close.

Notes on this fallback:
- Hourly closes track the official daily close to within ~0.2% (measured
  across all held instruments), so they patch a missing bar acceptably but must
  **not** replace a daily bar that's actually present — the daily close is the
  auction close and is exact. For FX the hourly gap runs larger (~0.5%), one
  more reason to keep it gap-only.
- The extra request only fires when a hole is detected, so the normal path
  stays at one fetch per symbol.
- If the intraday recovery also comes back empty it falls through to the
  older close, i.e. the previous behaviour — degraded, not broken.

`fetchDailyCloses` has the same hole (no 2026-08-04 point) and is *not*
patched: the series forward-fills, so the effect is one flat day in the
performance chart that heals if Yahoo backfills. `valueEUR` reads today's bar
and `weekChangeEUR` indexes by calendar day, so neither is affected — but if a
future change starts reading adjacent daily bars, revisit this.

## `weekChangeEUR` / `weekChangePct` (`app/api/value/route.ts`)

`weekAgoIdx = Math.max(0, lastIdx - 7)`; `weekChangeEUR = valueEUR -
portfolioValue[weekAgoIdx]`. Since `dates`/`portfolioValue` are indexed one
entry per **calendar day** (see `dateRange` in `lib/portfolio.ts`), `lastIdx -
7` is exactly 7 calendar days back — this is the canonical "days back" formula
for this codebase.

`app/weekvalue/route.ts` (the public SVG chart, `?days=N`) must use the same
formula: `startIdx = Math.max(0, n - 1 - days)`, **not** `n - days`. The
`n - days` form is one day short (spans only `days - 1` days of actual
change), so it can silently disagree with `weekChangeEUR` in both magnitude
and sign whenever the extra day is an outlier — this happened in practice
(a mid-week dip made a losing week render as a large gain) and was fixed.
Any future "N days back" logic in this app should use `lastIdx - N` /
`n - 1 - N`, not `n - N`.

## DEGIRO live pricing: tried and reverted

An attempt was made (commit `85e9715`) to source `todayChangeEUR` from
DEGIRO's own live portfolio feed instead of Yahoo, since DEGIRO's broker feed
is the "actual" real-time price. It used
`GET https://trader.degiro.nl/trading/secure/v5/update/{intAccount};jsessionid={sessionId}?portfolio=0&totalPortfolio=0`
(position rows with `price`/`value` already EUR-converted).

**This was reverted** (commit `f6018c2`) after discovering that endpoint does
**not** carry true tick-by-tick live prices. Diagnosis:

- The app's DEGIRO-sourced `todayChangeEUR` stayed frozen at the exact same
  value for 10+ hours spanning a full trading session, while the user
  confirmed DEGIRO's own app showed the price actively moving.
- A direct test confirmed this wasn't a caching bug in our code: polling the
  endpoint with the DEGIRO-recommended incremental pattern (using the
  previous response's `lastUpdated` sequence number instead of always
  requesting `portfolio=0`) returned an explicit empty delta — DEGIRO's
  backend reporting "nothing has changed" — even though real market prices
  had moved and DEGIRO's own UI reflected it.
- Conclusion: `trading/secure/v5/update` reflects a periodic/batch portfolio
  *valuation*, not the live tick feed. DEGIRO's actual live price ticker is
  almost certainly served by a separate, undocumented real-time streaming
  service ("vwd quotecast"). Integrating that would be a materially bigger,
  higher-risk reverse-engineering effort (no public docs, its own
  session/subscription lifecycle) than what exists today — deliberately not
  pursued.

If this is revisited in the future, the starting point is researching DEGIRO's
vwd quotecast protocol, not the `trading/secure/v5/update` endpoint used here.

## Caching

- Yahoo responses are cached in memory by `cached` in `lib/yahoo.ts`: 3h for
  `fetchDailyCloses`, 15m for `fetchLiveQuote`. If a refresh fails, the last
  good response is used and retried after a minute. The cache starts empty
  after a restart.
- `/`, `/api/portfolio`, `/api/value`, `/weekvalue` and `/dividends` have
  `revalidate = 0`: they render per request and read `data/` each time, so a
  sync or import shows up immediately without `revalidatePath`.

**Don't go back to Next's own caching for these** (`revalidate = 900`, or
`next: { revalidate }` on the fetches). Both serve an expired entry once and
refresh in the background, so the first visit after a quiet period showed old
data — at worst the page from the last build, months old. The scheduled sync
couldn't clear it either, as `revalidatePath` only works inside a request.
