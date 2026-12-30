import { NextResponse } from "next/server";
import { computePortfolioSeries } from "@/lib/portfolio";

// Rendered per request so new transactions and prices show on the first visit; Yahoo responses are cached
// in lib/yahoo.ts (15m live quotes, 3h daily closes).
export const revalidate = 0;

export async function GET() {
  try {
    const series = await computePortfolioSeries();
    return NextResponse.json(series);
  } catch (err) {
    console.error("Failed to compute portfolio series", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
