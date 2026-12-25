import { isIndefiniteSnooze, snoozeWakeLabel } from "@t3tools/client-runtime/state/thread-settled";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import { useAtomValue } from "@effect/atom-react";
import { part, plural, useGT, useMessages } from "gt-react";
import { AlarmClockIcon, CheckCircle2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { openChildCountAtom } from "../../state/threadTreeService";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { InlineButton } from "../ui/button";

export function ThreadStatusLine(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly actionLabel: string;
  readonly actionDisabled?: boolean;
  readonly onAction: () => void;
  // Set for clock-dependent labels to trigger updates.
  readonly clockMinute?: string;
}) {
  return (
    <div
      data-chat-thread-status-line="true"
      className="mx-auto flex w-full min-w-0 max-w-(--chat-content-max-width) items-center gap-1.5 px-1 pb-2 text-muted-foreground text-xs [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {props.icon}
      <span className="min-w-0 truncate">{props.label}</span>
      <span aria-hidden="true">·</span>
      <InlineButton disabled={props.actionDisabled} onClick={props.onAction}>
        {props.actionLabel}
      </InlineButton>
    </div>
  );
}

export function SnoozedThreadStatusLine(props: {
  readonly threadKey: string | null;
  readonly snoozedUntil: string | null;
  readonly isUnsnoozing: boolean;
  readonly actionDisabled: boolean;
  readonly onAction: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const openChildCount = useAtomValue(openChildCountAtom(props.threadKey ?? ""));
  // Same rounding as the sidebar's snoozed shelf, so both read the same hour.
  const snoozeNow = `${nowMinute}:00.000Z`;
  const snoozeWake =
    props.snoozedUntil &&
    !isIndefiniteSnooze(props.snoozedUntil) &&
    Date.parse(props.snoozedUntil) > Date.parse(snoozeNow)
      ? snoozeWakeLabel(props.snoozedUntil, { now: snoozeNow }, messages)
      : null;
  return (
    <ThreadStatusLine
      icon={<AlarmClockIcon />}
      label={
        isChildrenSnooze(props.snoozedUntil) && openChildCount
          ? gt`Snoozed until ${plural(
              { count: openChildCount },
              {
                one: part`${{ count: openChildCount }} child settles`,
                other: part`${{ count: openChildCount }} children settle`,
              },
            )}`
          : snoozeWake
            ? gt`Snoozed, ${{ remaining: snoozeWake }} left`
            : gt({ context: "thread status" })`Snoozed`
      }
      clockMinute={nowMinute}
      actionLabel={props.isUnsnoozing ? gt`Waking...` : gt`Wake now`}
      actionDisabled={props.actionDisabled}
      onAction={props.onAction}
    />
  );
}

export function SettledThreadStatusLine(props: {
  readonly settledAt: string | null;
  readonly isUnsettling: boolean;
  readonly actionDisabled: boolean;
  readonly onAction: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  return (
    <ThreadStatusLine
      icon={<CheckCircle2Icon />}
      label={
        props.settledAt
          ? gt`Settled ${{ time: formatRelativeTimeLabel(props.settledAt, messages, nowMs) }}`
          : gt({ context: "thread status" })`Settled`
      }
      clockMinute={nowMinute}
      actionLabel={props.isUnsettling ? gt`Un-settling...` : gt`Un-settle`}
      actionDisabled={props.actionDisabled}
      onAction={props.onAction}
    />
  );
}
