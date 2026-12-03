const standard = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const fractional = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });
const tiny = new Intl.NumberFormat("en-US", { notation: "scientific", maximumSignificantDigits: 3 });

export function formatModelStat(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const magnitude = Math.abs(value);
  if (magnitude === 0) return "0";
  if (magnitude < 0.0001) return tiny.format(value);
  if (magnitude < 1) return fractional.format(value);
  return standard.format(value);
}
