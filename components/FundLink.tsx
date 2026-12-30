/** Fund name linking to its justETF profile, which is looked up by ISIN. */
export function FundLink({ isin, name }: { isin: string; name: string }) {
  return (
    <a
      href={`https://www.justetf.com/en/etf-profile.html?isin=${encodeURIComponent(isin)}`}
      target="_blank"
      rel="noopener noreferrer"
      className="underline decoration-border-strong decoration-dotted underline-offset-4 transition-colors hover:text-accent hover:decoration-accent"
    >
      {name}
    </a>
  );
}
