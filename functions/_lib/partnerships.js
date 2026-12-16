// An imported company whose amount for this year turned out to include last year's commission.
// moved: { from: "2026", to: "2025", was: 1000, amount: 600 } → takes the 600 (and its payment) out of
// 2026, unless somebody changed it in the CRM; then `check` says the two years need a look.
// years: what's in the CRM, fresh: what the workbook says. CRM years always win over the workbook's.
export function mergeYears(years, fresh, moved) {
  const merged = { ...fresh, ...years };
  const from = years[moved?.from];
  if (!from?.commission || years[moved.to]?.commission) return { years: merged };
  const { was, amount } = moved;
  merged[moved.to] = { ...fresh?.[moved.to], ...years[moved.to] };
  if (from.commission !== was) return { years: merged, check: from.commission > was - amount };

  const { payments, commission_paid, ...rest } = from;
  const list = payments ?? (commission_paid ? [{ amount: was, paid: commission_paid, note: null }] : []);
  const own = list.find((x) => x.amount === amount) ?? (list.length === 1 && list[0].amount === was ? list[0] : null);
  if (list.length && !own) return { years: merged, check: true };
  if (own?.paid) merged[moved.to].payments = [{ ...own, amount }];
  const left = list.flatMap((x) => (x !== own ? [x] : x.amount > amount ? [{ ...x, amount: x.amount - amount }] : []));
  merged[moved.from] = { ...rest, commission: was - amount, payments: left };
  return { years: merged };
}
