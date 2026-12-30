import type { PortfolioSeries } from "@/lib/portfolio";
import { FundLink } from "@/components/FundLink";
import { eurPrecise, pct } from "./format";

export function FundReturnsTable({ fundReturns }: { fundReturns: PortfolioSeries["fundReturns"] }) {
  return (
    <section className="flex flex-col gap-3 pb-6">
      <h2 className="font-display text-lg italic text-ink">Profit by fund</h2>
      <p className="text-sm text-ink-muted">
        Lifetime profit per fund ever traded, including dividends — funds no longer held are included
        with their realized result.
      </p>
      <div className="overflow-x-auto rounded-lg border border-border bg-bg-elevated">
        <table className="w-full md:min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-[0.08em] text-ink-faint">
              <th className="px-4 py-3 font-normal">Fund</th>
              <th className="hidden px-4 py-3 text-right font-normal md:table-cell">Current value</th>
              <th className="hidden px-4 py-3 text-right font-normal md:table-cell">Dividends</th>
              <th className="px-4 py-3 text-right font-normal">Total profit</th>
            </tr>
          </thead>
          <tbody>
            {fundReturns.map((f) => {
              const tone = f.totalProfitEUR >= 0 ? "text-gain" : "text-loss";
              return (
                <tr key={f.isin} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-ink">
                    <FundLink isin={f.isin} name={f.name} />
                    {!f.isHeld && (
                      <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-[11px] text-ink-faint">
                        Sold
                      </span>
                    )}
                    {/* Below md only fund and profit stay columns; the rest moves into sublines. */}
                    <div className="mt-0.5 text-xs text-ink-muted md:hidden">
                      {f.isHeld && <div>Value {eurPrecise.format(f.currentValueEUR)}</div>}
                      {f.dividendsEUR > 0 && <div>Dividends {eurPrecise.format(f.dividendsEUR)}</div>}
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 text-right font-mono tabular text-ink-muted md:table-cell">
                    {f.isHeld ? eurPrecise.format(f.currentValueEUR) : "—"}
                  </td>
                  <td className="hidden px-4 py-3 text-right font-mono tabular text-ink-muted md:table-cell">
                    {f.dividendsEUR > 0 ? eurPrecise.format(f.dividendsEUR) : "—"}
                  </td>
                  <td className={`whitespace-nowrap px-4 py-3 text-right font-mono tabular ${tone}`}>
                    {f.totalProfitEUR >= 0 ? "+" : ""}
                    {eurPrecise.format(f.totalProfitEUR)}
                    <span className="block text-xs md:ml-1.5 md:inline">({pct(f.totalProfitPct, 1)})</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
