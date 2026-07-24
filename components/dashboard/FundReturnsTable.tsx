import type { PortfolioSeries } from "@/lib/portfolio";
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
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-[0.08em] text-ink-faint">
              <th className="px-4 py-3 font-normal">Fund</th>
              <th className="px-4 py-3 text-right font-normal">Current value</th>
              <th className="px-4 py-3 text-right font-normal">Dividends</th>
              <th className="px-4 py-3 text-right font-normal">Total profit</th>
            </tr>
          </thead>
          <tbody>
            {fundReturns.map((f) => {
              const tone = f.totalProfitEUR >= 0 ? "text-gain" : "text-loss";
              return (
                <tr key={f.isin} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-ink">
                    {f.name}
                    {!f.isHeld && (
                      <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-[11px] text-ink-faint">
                        Sold
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular text-ink-muted">
                    {f.isHeld ? eurPrecise.format(f.currentValueEUR) : "—"}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular text-ink-muted">
                    {f.dividendsEUR > 0 ? eurPrecise.format(f.dividendsEUR) : "—"}
                  </td>
                  <td className={`px-4 py-3 text-right font-mono tabular ${tone}`}>
                    {f.totalProfitEUR >= 0 ? "+" : ""}
                    {eurPrecise.format(f.totalProfitEUR)}
                    <span className="ml-1.5 text-xs">({pct(f.totalProfitPct, 1)})</span>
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
