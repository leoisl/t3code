import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isStuckMessageId, stuckMessageId } from "@t3tools/client-runtime/state/automatic-message";
import { lastAnswerIn } from "@t3tools/client-runtime/state/last-answer";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isAtomCommandOutcomeUnknown, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  cardDetail,
  judgeStuckCase,
  MAX_CHILDREN_PER_MESSAGE,
  stuckMessageText,
  type StuckReport,
  userWroteAt,
} from "@t3tools/client-runtime/state/stuck-thread";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { latestUnheldRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { caseKey, type childrenToTell, type Stuck } from "./stuckChildrenPlan";
import { expectTurn, handOver } from "./stuckChildrenStore";

interface Tools {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly commands: Pick<ReturnType<typeof createThreadTreeCommands>, "readRecords" | "continue">;
}
type Plan = NonNullable<ReturnType<typeof childrenToTell>>;

const readRecords = (
  { registry, commands }: Tools,
  { environmentId, threadId }: ScopedThreadRef,
  fields?: ReadonlyArray<"messages" | "runs">,
) =>
  runAtomCommand(
    registry,
    commands.readRecords,
    { environmentId, input: { threadId, ...(fields ? { fields } : {}) } },
    { reportFailure: false },
  );

/** What the parent heard about a child. Null when the child's machine does not answer. */
async function judge(
  tools: Tools,
  stuck: Stuck,
  parentRuns: Parameters<typeof judgeStuckCase>[0],
  parentUserWroteAt: number,
) {
  const about = { childKey: stuck.key, caseId: stuck.case.id };
  const verdict = judgeStuckCase(parentRuns, about, parentUserWroteAt);
  if (verdict !== "exhausted") return verdict;
  const child = await readRecords(tools, stuck.ref, ["messages"]);
  if (child._tag === "Failure") return null;
  const wroteAt = Math.max(parentUserWroteAt, userWroteAt(child.value.messages));
  return judgeStuckCase(parentRuns, about, wroteAt);
}

/** What to say about a child, or null when its own server no longer has it as stuck. */
async function reportOf(
  tools: Tools,
  { ref, row, case: found }: Stuck,
): Promise<StuckReport | null> {
  const report = { ref, title: row.title, kind: found.kind };
  const fields = { failed: ["runs"], text: ["runs", "messages"], card: undefined } as const;
  const child = await readRecords(tools, ref, fields[found.kind]);
  if (child._tag === "Failure") return null;
  const { thread, runs, messages } = child.value;
  if (thread.archivedAt !== null || thread.settledOverride === "settled") return null;
  if (found.kind === "card") {
    const card = derivePendingThreadRequests(child.value).userInputs.find(
      ({ requestId }) => `card:${requestId}` === found.id,
    );
    return card ? { ...report, detail: cardDetail(card) } : null;
  }
  const { runId } = row.latestRun!;
  if (latestUnheldRun(runs)?.id !== runId) return null;
  const detail = found.kind === "failed" ? row.source.lastError : lastAnswerIn(messages, runId);
  return { ...report, detail: detail ?? "" };
}

/** Somebody else can have woken it, or put it to sleep again. */
const sleepsStill = (thread: OrchestrationV2AppThread, snoozedAt: string) =>
  thread.snoozedAt != null &&
  thread.snoozedUntil != null &&
  DateTime.formatIso(thread.snoozedAt) === snoozedAt &&
  isChildrenSnooze(DateTime.formatIso(thread.snoozedUntil));

/**
 * Sends a parent one message about its stuck children, after its own records and those of the
 * children were asked. `readPlan` gives the children to tell it about by then.
 */
export async function tellParent(
  tools: Tools,
  parentKey: string,
  readPlan: () => Plan | null,
): Promise<void> {
  const plan = readPlan();
  if (plan === null) return;
  const { snoozedAt } = plan;
  const { environmentId, id: threadId } = plan.parent;
  const parentRef = scopeThreadRef(environmentId, threadId);
  // Asked for together, the server would also cut the turns down to the latest ones.
  const [turns, chat] = await Promise.all([
    readRecords(tools, parentRef, ["runs"]),
    readRecords(tools, parentRef, ["messages"]),
  ]);
  if (turns._tag === "Failure" || chat._tag === "Failure") return;
  const { thread, runs } = turns.value;
  if (!sleepsStill(thread, snoozedAt)) return;
  const wroteAt = userWroteAt(chat.value.messages);
  const verdicts = await Promise.all(plan.stuck.map((entry) => judge(tools, entry, runs, wroteAt)));
  handOver(plan.stuck.filter((_, at) => verdicts[at] === "told" || verdicts[at] === "exhausted"));
  const untold = plan.stuck
    .filter((_, at) => verdicts[at] === "untold")
    .slice(0, MAX_CHILDREN_PER_MESSAGE);
  if (untold.length === 0) return;
  const reports = await Promise.all(untold.map((entry) => reportOf(tools, entry)));
  const current = readPlan();
  if (current === null || current.snoozedAt !== snoozedAt) return;
  const stillStuck = new Set(current.stuck.map(caseKey));
  const told = untold.flatMap((entry, at) => {
    const report = reports[at];
    return report && stillStuck.has(caseKey(entry)) ? [{ entry, report }] : [];
  });
  if (told.length === 0) return;
  // Known before the turn is, which can be over in an instant.
  expectTurn(parentKey, snoozedAt);
  const cases = told.map(({ entry }) => ({ childKey: entry.key, caseId: entry.case.id }));
  const messageId = stuckMessageId(threadId, snoozedAt, cases);
  const text = stuckMessageText(
    environmentId,
    told.map(({ report }) => report),
  );
  const sent = await runAtomCommand(
    tools.registry,
    tools.commands.continue,
    { environmentId, input: { thread, snoozedAt, messageId, text } },
    { reportFailure: false },
  );
  // A lost answer is asked for again under the same id. Success can also mean that another window
  // was first, with other children. So what the parent was told is read when it sleeps again.
  if (sent._tag === "Failure" && !isAtomCommandOutcomeUnknown(sent))
    handOver(told.map(({ entry }) => entry));
}

/**
 * The turn that a message started after this sleep: undefined when there is none, and null when the
 * parent's machine does not answer.
 */
export async function findStuckTurn(
  tools: Tools,
  { environmentId, id }: EnvironmentThreadShell,
  after: string,
): Promise<OrchestrationV2Run | null | undefined> {
  const result = await readRecords(tools, scopeThreadRef(environmentId, id), ["runs"]);
  if (result._tag === "Failure") return null;
  return result.value.runs
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .findLast(
      (run) => isStuckMessageId(run.userMessageId) && DateTime.formatIso(run.requestedAt) > after,
    );
}
