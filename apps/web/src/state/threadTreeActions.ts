import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { doneMessageId, wasToldDone } from "@t3tools/client-runtime/state/automatic-message";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isAtomCommandOutcomeUnknown, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type ChildRecord,
  childWorkStartedAt,
  isChildrenSnooze,
  owedSince,
  planContinuation,
  shouldSleepForChildren,
} from "@t3tools/client-runtime/state/thread-tree";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  childHistoryAtom,
  childHistoryOf,
  type Dependencies,
  noteOwnSleep,
  noteReported,
  type ThreadFamily,
} from "./threadTree";
import { childrenWithHistory, type TreePlan } from "./threadTreePlan";

const MAX_READS = 6;
const MAX_SENDS = 3;

interface Tools extends Pick<Dependencies, "catalogAtom" | "maxStored"> {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly commands: ReturnType<typeof createThreadTreeCommands>;
  /** How often each parent's message was sent without an answer. */
  readonly sends: Map<string, number>;
}

interface Planned {
  readonly family: ThreadFamily;
  readonly parent: EnvironmentThreadShell;
}

/** `decline` means that the server's own record spoke against the plan, so it is not made again. */
type Outcome = "done" | "decline" | "retry" | "undoable";

const nowIso = () => new Date().toISOString();
const isoOf = (time: DateTime.Utc | null | undefined) =>
  time == null ? null : DateTime.formatIso(time);

const readThread = ({ registry, commands }: Tools, { environmentId, threadId }: ScopedThreadRef) =>
  runAtomCommand(
    registry,
    commands.read,
    { environmentId, input: threadId },
    { reportFailure: false },
  );

const readTurns = (
  { registry, commands }: Tools,
  { environmentId, threadId }: Pick<ScopedThreadRef, "environmentId" | "threadId">,
) =>
  runAtomCommand(
    registry,
    commands.readRecords,
    { environmentId, input: { threadId, fields: ["runs"] } },
    { reportFailure: false },
  );

/** One piece of work on a child, as the messages to its parent name it. */
const workOf = (ref: ScopedThreadRef, child: Parameters<typeof childWorkStartedAt>[0]) => ({
  childKey: scopedThreadKey(ref),
  caseId: childWorkStartedAt(child),
});

/** What the parent heard, from any browser, is only in its own turns. */
const wasTold = (
  parentRuns: Parameters<typeof wasToldDone>[0],
  ref: ScopedThreadRef,
  child: Parameters<typeof childWorkStartedAt>[0],
  reported: string | undefined,
) => wasToldDone(parentRuns, workOf(ref, child), owedSince(reported));

async function putToSleep(
  tools: Tools,
  parentKey: string,
  thread: OrchestrationV2AppThread,
  readPlanned: () => Planned | null,
): Promise<Outcome> {
  // The list can be behind another window, or behind the user on the phone.
  if ((isoOf(thread.snoozedUntil) ?? "") > nowIso()) return "done";
  const current = readPlanned();
  if (current === null) return "done";
  const ref = scopeThreadRef(current.parent.environmentId, thread.id);
  const parent = { ...current.parent, lastSnoozeWakeAt: isoOf(thread.lastSnoozeWakeAt) };
  const children = childrenWithHistory(current.family, tools.registry.get(childHistoryAtom));
  const isReason = (some: typeof children) => shouldSleepForChildren(parent, some, nowIso());
  const runId = parent.latestRun?.runId;
  if (runId === undefined || !isReason(children)) return "decline";
  if (!isReason(children.filter(({ settledOverride }) => settledOverride !== "settled"))) {
    // It would only sleep to hear of what is done, unless it did.
    const turns = await readTurns(tools, ref);
    if (turns._tag === "Failure") return "retry";
    const told = children.filter((child) =>
      wasTold(turns.value.runs, child.ref, child, child.reported),
    );
    noteReported(
      tools.registry,
      tools,
      Object.fromEntries(
        told.map((child) => [scopedThreadKey(child.ref), childWorkStartedAt(child)]),
      ),
    );
    if (!isReason(children.filter((child) => !told.includes(child)))) return "decline";
    if (readPlanned() === null) return "done";
  }
  const slept = await runAtomCommand(
    tools.registry,
    tools.commands.sleep,
    {
      environmentId: ref.environmentId,
      input: { threadId: thread.id, runId, updatedAt: DateTime.formatIso(thread.updatedAt) },
    },
    { reportFailure: false },
  );
  if (slept._tag === "Success") {
    noteOwnSleep(parentKey);
    return "done";
  }
  return isAtomCommandOutcomeUnknown(slept) ? "retry" : "decline";
}

/** The children as their own servers have them now, or null when one does not answer. */
async function readChildren(
  tools: Tools,
  family: ThreadFamily,
): Promise<ReadonlyArray<ChildRecord> | null> {
  const history = tools.registry.get(childHistoryAtom);
  const { entries } = tools.registry.get(tools.catalogAtom);
  const refs = family.children.map(({ ref }) => ref);
  const removed = refs.filter((ref) => !entries.has(ref.environmentId));
  const asked = refs.filter((ref) => entries.has(ref.environmentId));
  const children: Array<ChildRecord> = [];
  for (let at = 0; at < asked.length; at += MAX_READS) {
    const batch = asked.slice(at, at + MAX_READS);
    const answers = await Promise.all(batch.map((ref) => readThread(tools, ref)));
    for (const [index, answer] of answers.entries()) {
      if (answer._tag === "Failure") return null;
      const child = answer.value;
      const ref = batch[index]!;
      children.push({
        ref,
        history: childHistoryOf(history, ref),
        thread: child && {
          title: child.title,
          settledOverride: child.settledOverride,
          handoff: child.handoff,
          lineage: child.lineage,
          delegatedFrom: child.delegatedFrom,
          createdAt: DateTime.formatIso(child.createdAt),
          updatedAt: DateTime.formatIso(child.updatedAt),
          unsettledAt: isoOf(child.unsettledAt),
          settledAt: isoOf(child.settledAt),
          archivedAt: isoOf(child.archivedAt),
        },
      });
    }
  }
  return [
    ...children,
    ...removed.map((ref) => ({ ref, history: childHistoryOf(history, ref), thread: null })),
  ];
}

const isUndoable = (ref: ScopedThreadRef) =>
  ["settle", "archive"].some((kind) => ThreadUndo.isUndoable(kind, scopedThreadKey(ref)));

/** Ends a parent's sleep: with a message when a child was settled, else without one. */
async function endSleep(
  tools: Tools,
  parentKey: string,
  thread: OrchestrationV2AppThread,
  planned: Planned,
  readPlanned: () => Planned | null,
): Promise<Outcome> {
  const { registry, commands, sends } = tools;
  const { environmentId } = planned.parent;
  const threadId = thread.id;
  const snoozedAt = isoOf(thread.snoozedAt);
  if (
    snoozedAt === null ||
    snoozedAt !== planned.parent.snoozedAt ||
    !isChildrenSnooze(isoOf(thread.snoozedUntil))
  )
    return "done";
  const turns = await readTurns(tools, { environmentId, threadId });
  if (turns._tag === "Failure") return "retry";
  const children = await readChildren(tools, planned.family);
  if (children === null) return "retry";
  if (children.some(({ ref }) => isUndoable(ref))) return "undoable";
  const current = readPlanned();
  const continuation =
    current &&
    planContinuation(
      current.parent,
      children.map((child) =>
        child.thread && wasTold(turns.value.runs, child.ref, child.thread, child.history.reported)
          ? { ...child, history: { ...child.history, reported: childWorkStartedAt(child.thread) } }
          : child,
      ),
    );
  if (current === null || continuation === null) return "done";
  const { text, news } = continuation;
  if (text !== null) {
    const works = news.map((child) => workOf(child.ref, child.thread));
    const messageId = doneMessageId(threadId, snoozedAt, works);
    const sent = await runAtomCommand(
      registry,
      commands.continue,
      { environmentId, input: { thread, snoozedAt, text, messageId } },
      { reportFailure: false },
    );
    if (sent._tag === "Success") return "done";
    // A lost answer is asked for again under the same id. A refusal only wakes the parent.
    const sendCount = (sends.get(parentKey) ?? 0) + 1;
    sends.set(parentKey, sendCount);
    if (isAtomCommandOutcomeUnknown(sent) && sendCount < MAX_SENDS) return "retry";
    sends.delete(parentKey);
  }
  const woken = await runAtomCommand(
    registry,
    commands.wake,
    { environmentId, input: { threadId, snoozedAt } },
    { reportFailure: false },
  );
  return woken._tag === "Success" ? "done" : "retry";
}

/**
 * Does what a plan says, unless the parent's own server knows better. `readPlanned` gives the family
 * as it is by then, or null once the plan no longer holds for it.
 */
export async function carryOut(
  tools: Tools,
  parentKey: string,
  { kind }: TreePlan,
  readPlanned: () => Planned | null,
): Promise<Outcome> {
  const planned = readPlanned();
  if (planned === null) return "done";
  const { environmentId, id: threadId } = planned.parent;
  const record = await readThread(tools, { environmentId, threadId });
  if (record._tag === "Failure") return "retry";
  if (record.value === null) return "done";
  return kind === "sleep"
    ? putToSleep(tools, parentKey, record.value, readPlanned)
    : endSleep(tools, parentKey, record.value, planned, readPlanned);
}
