import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createLastAnswerAtoms } from "@t3tools/client-runtime/state/last-answer";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { endsWithPlainQuestion } from "@t3tools/client-runtime/state/plain-question";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { liveShellEnvironmentIdsAtom } from "./shell";
import { environmentThreadShells } from "./threads";

// By scoped thread key: the last run whose answer was read, and whether that ends with a question.
const ReadAnswers = Schema.Record(
  Schema.String,
  Schema.Struct({ runId: Schema.String, asks: Schema.Boolean }),
);
type ReadAnswers = typeof ReadAnswers.Type;

const STORAGE_KEY = "t3code:plain-questions:v1";
const NONE_READ: ReadAnswers = {};
const MAX_ENTRIES = 2_000;
const MAX_READS = 3;
const MAX_FAILURES = 3;
const EVALUATE_DELAY_MS = 500;
const RETRY_MS = 30_000;

export const lastAnswers = createLastAnswerAtoms(connectionAtomRuntime);

const readStored = () => readLocalStorageValue(STORAGE_KEY, NONE_READ, ReadAnswers);

export const readAnswersAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(STORAGE_KEY, () => get.setSelf(readStored())));
  return readStored();
});

type AskingThread = Pick<EnvironmentThreadShell, "latestRun" | "settledOverride">;

/** Whether the thread's last turn ended with a question in plain text. A reply starts a new run. */
export const asksInText = (
  thread: AskingThread,
  answer: ReadAnswers[string] | undefined,
): boolean =>
  answer?.asks === true &&
  thread.settledOverride !== "settled" &&
  thread.latestRun?.status === "completed" &&
  thread.latestRun.runId === answer.runId;

/**
 * Reads last answers for all who need to know whether one asks something. Each is read once and
 * then stored, for every window and the next start.
 */
function createAnswerReader() {
  const reading = new Set<string>();
  const failures = new Map<string, { readonly count: number; readonly at: number }>();
  const listeners = new Set<() => void>();
  let read: ReadAnswers = {};

  const save = () => {
    if (Object.keys(read).length === 0) return;
    const added = read;
    read = {};
    writeLocalStorageValue(
      STORAGE_KEY,
      (stored: ReadAnswers) => {
        // Writing a key again keeps its place, so the oldest thread would go first and not the
        // one that was read longest ago.
        const others = Object.entries(stored).filter(([key]) => !(key in added));
        return Object.fromEntries([...others, ...Object.entries(added)].slice(-MAX_ENTRIES));
      },
      NONE_READ,
      ReadAnswers,
      { keepRejected: true },
    );
  };
  const isLive = (environmentId: EnvironmentId) =>
    appAtomRegistry.get(liveShellEnvironmentIdsAtom).has(environmentId);
  const find = (key: string, runId: string) => {
    const answer = read[key] ?? appAtomRegistry.get(readAnswersAtom)[key];
    return answer?.runId === runId ? answer : undefined;
  };

  return {
    /** Undefined until it is read. One that can't be read counts as a finished turn meanwhile. */
    asks: (threadKey: string, runId: string): boolean | undefined =>
      find(threadKey, runId)?.asks ?? (failures.has(`${threadKey}:${runId}`) ? false : undefined),
    /** Reads an answer unless that is done, runs or has failed. False when `limit` others run. */
    read: ({ environmentId, threadId }: ScopedThreadRef, runId: string, limit: number): boolean => {
      if (reading.size >= limit) return false;
      const key = scopedThreadKey(scopeThreadRef(environmentId, threadId));
      const attempt = `${key}:${runId}`;
      const failure = failures.get(attempt);
      if (
        !isLive(environmentId) ||
        reading.has(attempt) ||
        find(key, runId) ||
        (failure && (failure.count >= MAX_FAILURES || Date.now() - failure.at < RETRY_MS))
      )
        return true;
      reading.add(attempt);
      void runAtomCommand(
        appAtomRegistry,
        lastAnswers.read,
        { environmentId, input: { threadId, runId } },
        { reportFailure: false },
      ).then((result) => {
        reading.delete(attempt);
        if (result._tag === "Success")
          read = { ...read, [key]: { runId, asks: endsWithPlainQuestion(result.value) } };
        // A lost connection says nothing about the answer.
        else if (isLive(environmentId))
          failures.set(attempt, { count: (failure?.count ?? 0) + 1, at: Date.now() });
        for (const listener of listeners) listener();
        if (reading.size === 0) save();
      });
      return true;
    },
    /** Calls back after each answer. */
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type AnswerReader = ReturnType<typeof createAnswerReader>;
export const answerReader = createAnswerReader();

/** Has the last answer of each finished, unsettled thread read, a few at a time. */
export function startPlainQuestions(): () => void {
  const isFinished = (thread: EnvironmentThreadShell, now: string) =>
    thread.settledOverride !== "settled" &&
    thread.archivedAt === null &&
    thread.latestRun?.status === "completed" &&
    isListedThreadLineage(thread.lineage) &&
    (!effectiveSnoozed(thread, { now }) || isChildrenSnooze(thread.snoozedUntil)) &&
    resolveThreadListStatus(thread) === "ready";

  const evaluate = () => {
    const now = new Date().toISOString();
    for (const thread of appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom)) {
      if (!isFinished(thread, now)) continue;
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      if (!answerReader.read(ref, thread.latestRun!.runId, MAX_READS)) return;
    }
  };

  let pending: ReturnType<typeof setTimeout> | undefined;
  const evaluateSoon = () => {
    pending ??= setTimeout(() => {
      pending = undefined;
      evaluate();
    }, EVALUATE_DELAY_MS);
  };
  const unsubscribes = [
    appAtomRegistry.mount(readAnswersAtom),
    answerReader.subscribe(evaluate),
    appAtomRegistry.subscribe(environmentThreadShells.quietThreadShellsAtom, evaluateSoon, {
      immediate: true,
    }),
    appAtomRegistry.subscribe(liveShellEnvironmentIdsAtom, evaluateSoon),
  ];
  // Also a snooze that ended, and a read that failed.
  const interval = setInterval(evaluate, RETRY_MS);
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    clearInterval(interval);
    clearTimeout(pending);
  };
}
