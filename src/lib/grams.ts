// "999g" below a kilo, else kg with at most one decimal ("1kg", "1.5kg").
export function formatGrams(g: number): string {
  const r = Math.round(g);
  return r < 1000 ? `${r}g` : `${+(r / 1000).toFixed(1)}kg`;
}

// A bag's own size keeps its decimals below a kilo ("62.5g"); grams left stays whole.
const bagSize = (g: number) => (g < 1000 ? `${+g.toFixed(2)}g` : formatGrams(g));

export function formatBag(amount: number, left: number | null | undefined): string {
  return left == null ? bagSize(amount) : `${bagSize(amount)} (${formatGrams(left)} left)`;
}
