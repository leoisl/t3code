import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import { remainingPercent, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";

const LOW_REMAINING_PERCENT = 15;

export interface ProviderUsageBar {
  readonly kind: "session" | "weekly";
  readonly label: string;
  /** Width of the bar, in the direction the usage setting displays (used or remaining). */
  readonly percent: number;
  readonly resetsAt: string | undefined;
  readonly low: boolean;
  /** The window reset after this reading, so the account has more left than it says. */
  readonly outdated: boolean;
}

// Claude's per-model weekly windows, Antigravity's per-family buckets and OpenCode's Go plan
// windows each cover only part of the account.
const SCOPED_WINDOW_ID = /^(seven_day_|gemini-|3p-|go_)/;

function isAccountWindow(window: ServerProviderUsageWindow): boolean {
  return (
    !window.modelIds?.length && !window.providerIds?.length && !SCOPED_WINDOW_ID.test(window.id)
  );
}

/** The account's 5-hour and weekly limits, as far as the provider reported them. */
export function providerUsageBars(
  limits: ServerProviderUsageLimits | undefined,
  showUsed: boolean,
  now: number,
): readonly ProviderUsageBar[] {
  if (!limits || limits.needsUsageAccess || limits.unavailable) return [];
  return (["session", "weekly"] as const).flatMap((kind) => {
    const window = limits.windows.find((entry) => entry.kind === kind && isAccountWindow(entry));
    if (!window) return [];
    const remaining = remainingPercent(window);
    const outdated = window.resetsAt !== undefined && Date.parse(window.resetsAt) <= now;
    return [
      {
        kind,
        label: window.label,
        percent: usageLimitDisplayPercent(remaining, showUsed),
        resetsAt: window.resetsAt,
        low: !outdated && remaining <= LOW_REMAINING_PERCENT,
        outdated,
      },
    ];
  });
}
