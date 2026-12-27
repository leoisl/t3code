import type { NeedsMeKind } from "@t3tools/client-runtime/state/needs-me";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { useGT } from "gt-react";

import { cn } from "../../lib/utils";
import { resolveThreadStatusPresentation, TopStatusIcon } from "../sidebar/SidebarThreadRow";

const STATUS: Partial<Record<NeedsMeKind, ThreadListStatus>> = {
  approval: "approval",
  input: "input",
  action: "action",
  request: "request",
  failed: "failed",
  denied: "action",
  limited: "limited",
};

/** Why the thread needs the user, in the words and colors of its sidebar row. */
export function NeedsMeKindLabel({
  kind,
  wokeBecause,
}: {
  kind: NeedsMeKind;
  wokeBecause?: string | undefined;
}) {
  const gt = useGT();
  const status = resolveThreadStatusPresentation(gt, {
    status: STATUS[kind] ?? "ready",
    goal: false,
    woke: kind === "woke",
    asks: kind === "asks" || kind === "plan",
    unread: true,
  });
  if (status === null) return null;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 font-medium", status.className)}>
      <TopStatusIcon icon={status.icon} />
      {kind === "plan"
        ? gt({ context: "thread status: a plan waits for the user's approval" })`Plan`
        : ((kind === "woke" ? wokeBecause : undefined) ?? status.label)}
    </span>
  );
}
