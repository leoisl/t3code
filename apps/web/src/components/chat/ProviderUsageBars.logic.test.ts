import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { describe, expect, it } from "vite-plus/test";

import { providerUsageBars } from "./ProviderUsageBars.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const bars = (...windows: ServerProviderUsageWindow[]) =>
  providerUsageBars({ checkedAt: "2026-10-30T11:59:00.000Z", windows }, false, now);

describe("providerUsageBars", () => {
  it("shows Claude's account limits, not the one of a single model", () => {
    expect(
      bars(
        { id: "seven_day_opus", kind: "weekly", label: "Opus", usedPercent: 90 },
        { id: "five_hour", kind: "session", label: "Session", usedPercent: 5 },
        { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 40 },
      ).map(({ label, percent, low }) => [label, percent, low]),
    ).toEqual([
      ["Session", 95, false],
      ["Weekly", 60, false],
    ]);
  });

  it("shows nothing for Antigravity, whose limits each cover one model family", () => {
    expect(
      bars(
        { id: "gemini-5h", kind: "session", label: "Session", usedPercent: 10 },
        { id: "3p-weekly", kind: "weekly", label: "Claude and GPT weekly", usedPercent: 95 },
      ),
    ).toEqual([]);
  });

  it("warns when little is left, but not about a limit that has reset since", () => {
    const window = { id: "primary", kind: "session", label: "Session", usedPercent: 90 } as const;
    expect(bars({ ...window, resetsAt: "2026-10-30T13:00:00.000Z" })[0]?.low).toBe(true);
    expect(bars({ ...window, resetsAt: "2026-10-30T11:00:00.000Z" })[0]).toMatchObject({
      low: false,
      outdated: true,
    });
  });
});
