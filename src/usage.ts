/** Only provider-reported limits; unknown is never interpreted as an unused budget. */
export type Usage = { five?: number; seven?: number; balance?: number; unit?: string; unavailable?: boolean };
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const remaining = (v: unknown) => number(v) ? Math.max(0, Math.min(100, 100 - v)) : undefined;
export function codexUsage(value: any): Usage {
  const result: Usage = {};
  for (const window of [value?.primary, value?.secondary]) {
    if (window?.windowDurationMins === 300) result.five = remaining(window.usedPercent);
    if (window?.windowDurationMins === 10080) result.seven = remaining(window.usedPercent);
  }
  const credits = value?.credits;
  if (result.five === undefined && result.seven === undefined && credits && !credits.unlimited && credits.balance != null && Number.isFinite(Number(credits.balance))) {
    result.balance = Number(credits.balance); result.unit = 'credits';
  }
  return result;
}
export function claudeUsage(value: any): Usage {
  if (!value?.rate_limits_available) return {};
  return { five: remaining(value.rate_limits?.five_hour?.utilization), seven: remaining(value.rate_limits?.seven_day?.utilization) };
}
export function openRouterUsage(value: any): Usage {
  const data = value?.data;
  const balance = data?.effective_budget?.remaining_usd ?? data?.limit_remaining;
  return number(balance) ? { balance: Math.max(0, balance), unit: 'USD' } : {};
}
