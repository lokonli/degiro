import { computePortfolioSeries } from "@/lib/portfolio";
import Dashboard from "@/components/Dashboard";

// Rendered per request so new transactions and prices show on the first visit; Yahoo responses are cached
// in lib/yahoo.ts (15m live quotes, 3h daily closes).
export const revalidate = 0;

export default async function Home() {
  const series = await computePortfolioSeries();
  return <Dashboard series={series} />;
}
