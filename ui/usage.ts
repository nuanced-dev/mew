interface UsageWindow { windowDurationMins?: number, observedAt?: number, resetsAt?: number, usedPercent: number }

function usageWindowLabel(window: UsageWindow, fallback: string) {
  const minutes = window.windowDurationMins;
  if (!minutes) return fallback;
  if (minutes === 10080) return "Weekly";
  if (minutes % 1440 === 0) return `${minutes / 1440}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-minute`;
}

function outdated(window: Pick<UsageWindow, 'observedAt'|'resetsAt'>, now: number) {
  return !window.observedAt || window.observedAt > now || now - window.observedAt >= 15 * 60_000 ||
    (window.resetsAt !== undefined && window.resetsAt <= now);
}

function remaining(window: UsageWindow) {
  const amount = 100 - window.usedPercent;
  if (amount > 0 && amount < 0.1) return "<0.1%";
  if (amount < 100 && amount > 99.9) return ">99.9%";
  return amount.toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%";
}
