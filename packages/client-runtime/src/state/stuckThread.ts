import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isListedThreadLineage,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";

import type { EnvironmentThreadShell } from "./models.ts";
import type { ThreadPendingUserInput } from "./threadRequests.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";
import { CHILDREN_SNOOZE_UNTIL, isChildrenSnooze } from "./threadTree.ts";

/** One time a thread got stuck: a failed run, a question card, or a question in plain text. */
export interface StuckCase {
  readonly id: string;
  readonly kind: "failed" | "card" | "text";
  readonly at: string;
}

export const runCaseId = (runId: string) => `run:${runId}`;

/** The run whose answer has to be read to know whether it ends with a question. */
export function unreadAnswerRun(thread: EnvironmentThreadShell): string | null {
  const run = thread.latestRun;
  return run?.status === "completed" &&
    run.completedAt !== null &&
    resolveThreadListStatus(thread) === "ready" &&
    (thread.pendingBackgroundTasks ?? []).length === 0
    ? run.runId
    : null;
}

/**
 * What another agent could help an idle thread with. Never an approval or a card only the user can
 * answer, a usage limit, which ends by itself, or a turn the user stopped.
 */
export function stuckCase(
  thread: EnvironmentThreadShell,
  input: {
    readonly now: string;
    /** Whether the answer of this run ends with a question. */
    readonly endsWithQuestion: (runId: string) => boolean;
  },
): StuckCase | null {
  if (
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.handoff?.state === "departed" ||
    !isListedThreadLineage(thread.lineage)
  )
    return null;
  // The user put it aside as it is.
  if (!isChildrenSnooze(thread.snoozedUntil) && effectiveSnoozed(thread, input)) return null;
  const status = resolveThreadListStatus(thread);
  if (status === "input") {
    const request = thread.source.pendingRuntimeRequest;
    if (request?.kind !== "user_input" || request.userOnly === true) return null;
    if (request.blocking === false && thread.source.activeRunId !== null) return null;
    return { id: `card:${request.id}`, kind: "card", at: DateTime.formatIso(request.createdAt) };
  }
  // Actions that the provider blocked are the user's to decide, like an approval.
  if (thread.source.latestRunPermissionDenied === true) return null;
  const run = thread.latestRun;
  if (run === null || (status !== "failed" && status !== "ready")) return null;
  const at = run.completedAt ?? run.requestedAt ?? thread.updatedAt;
  if (run.status === "failed") {
    return thread.source.latestRunStopRequested === true ||
      thread.source.lastErrorClass === "usage_limit" ||
      thread.limitRecovery?.runId === run.runId
      ? null
      : { id: runCaseId(run.runId), kind: "failed", at };
  }
  return unreadAnswerRun(thread) !== null && input.endsWithQuestion(run.runId)
    ? { id: runCaseId(run.runId), kind: "text", at }
    : null;
}

/** All messages the thread tree sends start with this, so they never count as the user's. */
const AUTOMATIC_ID = "thread-tree:";
const STUCK_ID = `${AUTOMATIC_ID}stuck:`;
const DONE_ID = `${AUTOMATIC_ID}done:`;
export const isAutomaticMessageId = (id: string) => id.startsWith(AUTOMATIC_ID);
/** Agents that can't help each other stop here, until the user writes to one of them. */
const MAX_MESSAGES_PER_CHILD = 3;
/** The same for a parent that starts another child for each one that fails. */
const MAX_MESSAGES_IN_A_ROW = 6;
export const MAX_CHILDREN_PER_MESSAGE = 20;

// FNV-1a. Stored with the messages, so it must never change.
const hash = (text: string): string => {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return value.toString(36);
};

interface CaseRef {
  readonly childKey: string;
  readonly caseId: string;
}

/**
 * The id of the message about these cases. The parent's own server keeps it, so every window and
 * every device can read there what the parent was told.
 */
const messageIdOf =
  (kind: string) =>
  (parentId: string, snoozedAt: string, cases: ReadonlyArray<CaseRef>): string =>
    `${kind}${parentId}:${snoozedAt}:${cases
      .map(({ childKey, caseId }) => `${hash(childKey)}.${hash(caseId)}`)
      .join(",")}`;
export const stuckMessageId = messageIdOf(STUCK_ID);
/** The id of the message that these children are done. A case is when the work on one had started. */
export const doneMessageId = messageIdOf(DONE_ID);

export const isStuckMessageId = (id: string) => id.startsWith(STUCK_ID);
const casesIn = (messageId: string) => messageId.slice(messageId.lastIndexOf(":") + 1).split(",");
export const isCaseIn = (messageId: string, { childKey, caseId }: CaseRef): boolean =>
  casesIn(messageId).includes(`${hash(childKey)}.${hash(caseId)}`);

/**
 * Whether the parent was told, from any browser, that this work on a child is done. One that is owed
 * news counts only messages since then: a child can be reopened and get its old start back.
 */
export function wasToldDone(
  parentRuns: ReadonlyArray<Pick<OrchestrationV2Run, "userMessageId">>,
  about: CaseRef,
  owedSince: string | null,
): boolean {
  return parentRuns.some(({ userMessageId: id }) => {
    if (!id.startsWith(DONE_ID) || !isCaseIn(id, about)) return false;
    const end = id.lastIndexOf(":");
    return owedSince === null || id.slice(end - CHILDREN_SNOOZE_UNTIL.length, end) >= owedSince;
  });
}

type Message = Pick<
  OrchestrationV2ConversationMessage,
  "id" | "role" | "createdBy" | "creationSource" | "scheduledTaskId" | "createdAt"
>;

/**
 * When the user last wrote in a thread. Its shell counts automatic messages as the user's, and the
 * server an agent's answer to some question cards, but it names itself as their source.
 */
export const userWroteAt = (messages: ReadonlyArray<Message>): number =>
  messages.reduce(
    (latest, message) =>
      message.role === "user" &&
      message.createdBy === "user" &&
      message.creationSource !== "server" &&
      message.scheduledTaskId === undefined &&
      !isAutomaticMessageId(message.id)
        ? Math.max(latest, DateTime.toEpochMillis(message.createdAt))
        : latest,
    Number.NEGATIVE_INFINITY,
  );

/**
 * What the turns of the parent say about a case. Only an "untold" one may be sent. The server gives
 * all turns of a thread, but only its latest messages.
 */
export function judgeStuckCase(
  parentRuns: ReadonlyArray<Pick<OrchestrationV2Run, "userMessageId" | "requestedAt" | "ordinal">>,
  { childKey, caseId }: CaseRef,
  /** When the user last wrote to the parent or the child. */
  since: number,
): "told" | "exhausted" | "untold" {
  const child = hash(childKey);
  const stuckInRow = new Set<string>();
  let aboutChild = 0;
  let inARow = 0;
  for (const run of [...parentRuns].sort((left, right) => left.ordinal - right.ordinal)) {
    const id = run.userMessageId;
    if (isStuckMessageId(id) && isCaseIn(id, { childKey, caseId })) return "told";
    if (DateTime.toEpochMillis(run.requestedAt) <= since) continue;
    const children = casesIn(id).map((entry) => entry.slice(0, entry.indexOf(".")));
    if (isStuckMessageId(id)) {
      if (children.includes(child)) aboutChild += 1;
      inARow += 1;
      for (const each of children) stuckInRow.add(each);
    } else if (id.startsWith(DONE_ID) && children.some((each) => !stuckInRow.has(each))) {
      // The work goes on. A parent that only settled what had failed can be in the same loop.
      inARow = 0;
      stuckInRow.clear();
    }
  }
  return aboutChild >= MAX_MESSAGES_PER_CHILD || inARow >= MAX_MESSAGES_IN_A_ROW
    ? "exhausted"
    : "untold";
}

const MAX_DETAIL = 300;
const shorten = (text: string, keep: "start" | "end") => {
  const letters = Array.from(text.replace(/[\p{Cc}\s]+/gu, " ").trim());
  if (letters.length <= MAX_DETAIL) return letters.join("");
  return keep === "start"
    ? `${letters.slice(0, MAX_DETAIL).join("")}…`
    : `…${letters.slice(-MAX_DETAIL).join("")}`;
};

export const cardDetail = (request: Pick<ThreadPendingUserInput, "questions">): string =>
  request.questions
    .map(({ question, options }) =>
      options.length === 0
        ? question
        : `${question} (${options.map(({ label }) => label).join(" / ")})`,
    )
    .join(" ");

export interface StuckReport {
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly kind: StuckCase["kind"];
  readonly detail: string;
}

export function stuckMessageText(
  parentEnvironmentId: string,
  reports: ReadonlyArray<StuckReport>,
): string {
  const lines = reports.map(({ ref, title, kind, detail }) => {
    const text = shorten(detail, kind === "text" ? "end" : "start");
    const place =
      ref.environmentId === parentEnvironmentId ? "" : `, environment: ${ref.environmentId}`;
    const what = {
      failed: "its last turn failed",
      card: "it waits for an answer to its question card",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- a prompt for the agent
      text: "it waits for an answer to the question that ends its last message",
    }[kind];
    return `- ${formatThreadLink(ref, title)} (thread id: ${ref.threadId}${place}): ${what}${
      text === "" ? "." : `: ${JSON.stringify(text)}`
    }`;
  });
  return [
    `Automatic message from T3 Code, not written by the user. ${
      reports.length === 1 ? "A thread you started is stuck:" : "Threads you started are stuck:"
    }`,
    "",
    ...lines,
    "",
    `Solve this with your T3 Code thread tools: read the thread, then send it a message, or answer its question card with t3_pending_request.${
      reports.some(({ kind }) => kind === "text")
        ? " If a question only offers more work, you can say no, or settle the thread when its work is done."
        : ""
    } If only the user can decide, ask them in one sentence, and don't guess or try the same thing again and again. Then end your turn. You are told when all threads you started are done.`,
  ].join("\n");
}
