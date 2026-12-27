import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createLastAnswerAtoms } from "@t3tools/client-runtime/state/last-answer";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { endsWithPlainQuestion } from "@t3tools/client-runtime/state/plain-question";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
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

/** Reads the last answer of each finished, unsettled thread once per run, a few at a time. */
export function startPlainQuestions(): () => void {
  const reading = new Set<string>();
  const failures = new Map<string, { readonly count: number; readonly at: number }>();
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

  const isFinished = (thread: EnvironmentThreadShell, now: string) =>
    thread.settledOverride !== "settled" &&
    thread.archivedAt === null &&
    thread.latestRun?.status === "completed" &&
    isListedThreadLineage(thread.lineage) &&
    (!effectiveSnoozed(thread, { now }) || isChildrenSnooze(thread.snoozedUntil)) &&
    resolveThreadListStatus(thread) === "ready";

  const evaluate = () => {
    const stored = appAtomRegistry.get(readAnswersAtom);
    const live = appAtomRegistry.get(liveShellEnvironmentIdsAtom);
    const now = new Date().toISOString();
    for (const thread of appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom)) {
      if (reading.size >= MAX_READS) return;
      if (!live.has(thread.environmentId) || !isFinished(thread, now)) continue;
      const { environmentId, id: threadId } = thread;
      const key = scopedThreadKey(scopeThreadRef(environmentId, threadId));
      const runId = thread.latestRun!.runId;
      if (reading.has(key) || (read[key] ?? stored[key])?.runId === runId) continue;
      const attempt = `${key}:${runId}`;
      const failure = failures.get(attempt);
      if (failure && (failure.count >= MAX_FAILURES || Date.now() - failure.at < RETRY_MS))
        continue;
      reading.add(key);
      void runAtomCommand(
        appAtomRegistry,
        lastAnswers.read,
        { environmentId, input: { threadId, runId } },
        { reportFailure: false },
      ).then((result) => {
        reading.delete(key);
        if (result._tag === "Success")
          read = { ...read, [key]: { runId, asks: endsWithPlainQuestion(result.value) } };
        else failures.set(attempt, { count: (failure?.count ?? 0) + 1, at: Date.now() });
        evaluate();
        if (reading.size === 0) save();
      });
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
