import type { OrchestrationV2RuntimeRequest } from "@t3tools/contracts/orchestrationV2";

import { truncateEnd } from "../threadPullRequests.ts";
import type { ThreadStructure } from "./models.ts";

const VT_ESCAPES =
  /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]|(?:\u001B\]|\u009D)[^\u0007\u001B\u009C\u009D]*(?:\u0007|\u001B\\|\u009C)|\u001B[PX^_][^\u001B\u009C]*(?:\u001B\\|\u009C)|\u001B[ -/]*[0-~]/gu;

type TurnItem = ThreadStructure["turnItems"][number];
type CommandItem = Extract<TurnItem, { readonly type: "command_execution" }>;

/** The agent's own words for the command that waits for an answer, as a field of its approval. */
export function approvalCommandSummary(
  projection: Pick<ThreadStructure, "turnItems">,
  request: OrchestrationV2RuntimeRequest,
  item: TurnItem | undefined,
): { readonly commandSummary?: string } {
  if (request.kind !== "command") return {};
  const approval = item?.type === "approval_request" ? item : undefined;
  const runId = approval?.runId;
  const cmds = projection.turnItems.filter(
    (c): c is CommandItem =>
      c.type === "command_execution" &&
      (runId !== undefined
        ? c.runId === runId
        : !request.providerTurnId || c.providerTurnId === request.providerTurnId),
  );
  if (cmds.length === 0) return {};
  const refs = [request.nativeRequestRef, approval?.nativeItemRef];
  const detail = approval?.prompt?.trim();
  const reason = approval?.reason?.trim();
  const matched = cmds.findLast(
    (c) =>
      c.nativeItemRef?.nativeId != null &&
      refs.some(
        (r) => r?.driver === c.nativeItemRef!.driver && r.nativeId === c.nativeItemRef!.nativeId,
      ),
  );
  const live = matched
    ? []
    : cmds.filter(
        (c) => ["pending", "running", "waiting"].includes(c.status) && c.input.trim() === detail,
      );
  const raw = (matched ?? (live.length === 1 ? live[0] : undefined))?.description;
  const summary = raw?.replace(VT_ESCAPES, "").trim();
  if (!summary || summary === detail || summary === reason) return {};
  return { commandSummary: truncateEnd(summary, 512) };
}
