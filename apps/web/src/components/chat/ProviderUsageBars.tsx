import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { formatDayAwareTimestamp, formatUpcomingTimestamp } from "../../timestampFormat";
import { cn } from "~/lib/utils";
import { providerUsageBars, type ProviderUsageBar } from "./ProviderUsageBars.logic";

export function useProviderUsageBars(
  snapshot: ServerProvider | undefined,
): readonly ProviderUsageBar[] {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return providerUsageBars(snapshot?.usageLimits, showUsed, now);
}

/** One line per bar: its label and reading, plus when it resets. */
export function useUsageBarsLines(bars: readonly ProviderUsageBar[]): readonly string[] {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  return bars.map(({ label, percent, resetsAt, outdated }) => {
    const reading = showUsed
      ? gt`${{ label }}: ${{ used: percent }}% used`
      : gt`${{ label }}: ${{ remaining: percent }}% left`;
    if (outdated) return gt`${{ reading }} · has reset since`;
    if (!resetsAt) return reading;
    return gt`${{ reading }} · resets ${{ resetsAt: formatUpcomingTimestamp(resetsAt, timestampFormat, undefined, undefined, m) }}`;
  });
}

/** Mounted only while the tooltip is open, because the check time changes without the numbers. */
export function ProviderUsageTooltip(props: {
  readonly environmentId: EnvironmentId;
  readonly snapshot: ServerProvider;
  readonly lines: readonly string[];
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(props.environmentId));
  const live = providers?.find((provider) => provider.instanceId === props.snapshot.instanceId);
  const checkedAt = (live ?? props.snapshot).usageLimits?.checkedAt;
  return (
    <div className="text-muted-foreground tabular-nums">
      {props.lines.map((line) => (
        <div key={line}>{line}</div>
      ))}
      {checkedAt ? (
        <div>
          {gt`Checked ${{ time: formatDayAwareTimestamp(checkedAt, timestampFormat, undefined, undefined, m) }}`}
        </div>
      ) : null}
    </div>
  );
}

/** Its own component, so the minute clock does not render the whole picker again. */
export function ComposerUsageMeter({
  snapshot,
}: {
  readonly snapshot: ServerProvider | undefined;
}) {
  return <ProviderUsageMeter bars={useProviderUsageBars(snapshot)} className="w-6" />;
}

export function ProviderUsageMeter(props: {
  readonly bars: readonly ProviderUsageBar[];
  readonly className?: string;
}) {
  if (props.bars.length === 0) return null;
  return (
    <span
      aria-hidden="true"
      data-provider-usage-bars="true"
      className={cn("grid shrink-0 gap-0.5", props.className)}
    >
      {props.bars.map((bar) => (
        <span
          key={bar.kind}
          data-usage-low={bar.low ? "" : undefined}
          className={cn(
            "h-[3px] overflow-hidden rounded-full forced-colors:outline",
            // With nothing left the fill is empty, so the track warns too.
            bar.low ? "bg-warning/35" : "bg-foreground/12",
            bar.outdated && "opacity-40",
          )}
        >
          <span
            className={cn(
              "block h-full rounded-full forced-colors:bg-[Highlight]",
              bar.low ? "bg-warning" : "bg-foreground/60",
              !bar.low && bar.kind === "weekly" && "opacity-55",
            )}
            // A nonzero reading stays visible on a short track.
            style={{ width: `${bar.percent}%`, minWidth: bar.percent > 0 ? 2 : 0 }}
          />
        </span>
      ))}
    </span>
  );
}
