// One plan as the coffee form's Subscription select needs it.
export interface SubscriptionOption {
  id: number;
  label: string;
  paused: boolean;
  price: number | null;
  bag_count: number | null;
  amount_per_bag_g: number | null;
}

// Per-bag price of a plan (price / bags, cents), or null when it can't be told.
export function planBagCost(plan: Pick<SubscriptionOption, 'price' | 'bag_count'>): number | null {
  if (plan.price == null || !plan.bag_count || plan.bag_count <= 0) return null;
  return Math.round((plan.price / plan.bag_count) * 100) / 100;
}

// What a box (Cost, Amount) held before the first plan fill, and what that fill wrote (input strings).
export interface CostMemo {
  original: string;
  lastFilled: string;
}

// A box's value after the Subscription select changes. `value` null = leave the box alone. A plan (`chosen`) fills it with
// `filled` (remembering the original; a value typed since the last fill becomes the new original); None puts the original
// back only while the box still holds the fill. A plan with nothing to fill leaves the box and the memo alone.
function fillAfterPlanChange(memo: CostMemo | null, current: string, chosen: boolean, filled: number | null): { value: string | null; memo: CostMemo | null } {
  if (chosen) {
    if (filled == null) return { value: null, memo };
    return { value: String(filled), memo: { original: memo && current === memo.lastFilled ? memo.original : current, lastFilled: String(filled) } };
  }
  return { value: memo && current === memo.lastFilled ? memo.original : null, memo: null };
}

export function costAfterPlanChange(
  memo: CostMemo | null,
  current: string,
  plan: Pick<SubscriptionOption, 'price' | 'bag_count'> | null
): { cost: string | null; memo: CostMemo | null } {
  const r = fillAfterPlanChange(memo, current, !!plan, plan && planBagCost(plan));
  return { cost: r.value, memo: r.memo };
}

// Amount (g) after the Subscription select changes: the plan's grams per bag, same memo rules as the cost.
export function amountAfterPlanChange(
  memo: CostMemo | null,
  current: string,
  plan: Pick<SubscriptionOption, 'amount_per_bag_g'> | null
): { amount: string | null; memo: CostMemo | null } {
  const g = plan?.amount_per_bag_g;
  const r = fillAfterPlanChange(memo, current, !!plan, g != null && g > 0 ? g : null);
  return { amount: r.value, memo: r.memo };
}
