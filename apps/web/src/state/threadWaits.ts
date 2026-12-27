import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type PullRequestNews,
  pullRequestWaitUpdates,
  seenPullRequestNews,
} from "@t3tools/client-runtime/state/thread-pull-request-waits";
import { endedSettleWaits } from "@t3tools/client-runtime/state/thread-settle-waits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  addPullRequestNews,
  endPullRequestNews,
  pullRequestNewsAtom,
  pullRequestWaitsAtom,
  readThreadWait,
  saveThreadWait,
  type ThreadWait,
} from "./pullRequestWaits";
import { settleWaitsAtom } from "./settleWaits";
import type { environmentShell } from "./shell";
import { liveSnapshot } from "./threadTree";
import type { threadEnvironment } from "./threads";

const SHELL_CATCH_UP_MS = 100;
const WAKE_RETRY_MS = 30_000;
/** Longer than the server takes to look for threads to settle, which it does every minute. */
const AUTO_SETTLE_MS = 90_000;

const wakesUnderWay = new Map<string, Promise<void>>();
/** The wake that is on its way to a thread. Undo has to put it back to sleep after that. */
export const wakeUnderWay = (threadKey: string) => wakesUnderWay.get(threadKey);

/** What the live shells say about the waits of both kinds. */
const createUpdatesAtom = (
  shellStateAtom: typeof environmentShell.stateValueAtom,
  threads: Pick<typeof threadEnvironment, "pendingSyncAtom" | "pendingThreadIdsAtom">,
) =>
  Atom.make((get) => {
    const readShell = (environmentId: EnvironmentId) =>
      liveSnapshot(get(shellStateAtom(environmentId)));
    const isChanging = ({ environmentId, threadId }: ScopedThreadRef) =>
      get(threads.pendingSyncAtom(environmentId)).has(threadId) ||
      get(threads.pendingThreadIdsAtom(environmentId)).has(threadId);
    const settled = endedSettleWaits(get(settleWaitsAtom), readShell, isChanging);
    return [
      ...settled.map(({ wake, ...ended }) =>
        wake
          ? { ...ended, action: "wake" as const, news: null, canSettle: false }
          : { ...ended, action: "forget" as const },
      ),
      ...pullRequestWaitUpdates(get(pullRequestWaitsAtom), readShell, isChanging),
    ];
  });

/** Wakes each waiting thread once what it waits for happened, also while the app was closed. */
export function startThreadWaits(
  registry: AtomRegistry.AtomRegistry,
  shellStateAtom: typeof environmentShell.stateValueAtom,
  threads: Pick<typeof threadEnvironment, "pendingSyncAtom" | "pendingThreadIdsAtom" | "unsnooze">,
): () => void {
  const updatesAtom = createUpdatesAtom(shellStateAtom, threads);
  const seenNewsAtom = Atom.make((get) =>
    seenPullRequestNews(get(pullRequestNewsAtom), (environmentId) =>
      liveSnapshot(get(shellStateAtom(environmentId))),
    ),
  );
  // The threads being woken, and those whose wake failed a moment ago.
  const waking = new Set<string>();
  /** Why a wake was sent whose reply is still out, or got lost with the connection, by wait. */
  const unconfirmed = new Map<string, Omit<PullRequestNews, "sequence">>();
  /** When a finished pull request wakes its thread, by wait. */
  const settleDeadlines = new Map<string, number>();

  /** The thread is awake since `sequence`. The user may have picked a new wait meanwhile. */
  const finish = (key: string, thread: ScopedThreadRef, wait: ThreadWait, sequence: number) => {
    const waitKey = `${key} ${wait.sequence}`;
    const news = unconfirmed.get(waitKey);
    unconfirmed.delete(waitKey);
    if (news) addPullRequestNews(key, { ...news, sequence });
    if (readThreadWait(thread)?.sequence === wait.sequence) saveThreadWait(thread, undefined);
  };
  /** The server settles most of these threads itself, and a wake could keep it from doing so. */
  const leavesToSettle = (waitKey: string) => {
    const deadline = settleDeadlines.get(waitKey);
    if (deadline !== undefined) return Date.now() < deadline;
    settleDeadlines.set(waitKey, Date.now() + AUTO_SETTLE_MS);
    setTimeout(apply, AUTO_SETTLE_MS);
    return true;
  };
  // The wait stays stored until the server has the wake, so closing the app loses no wake.
  const wake = async (key: string, thread: ScopedThreadRef, wait: ThreadWait) => {
    waking.add(key);
    const result = await runAtomCommand(registry, threads.unsnooze, {
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, reason: "user" },
    });
    if (result._tag === "Success") {
      finish(key, thread, wait, result.value.sequence);
      waking.delete(key);
      return;
    }
    // Not at once: that would loop.
    setTimeout(() => {
      waking.delete(key);
      apply();
    }, WAKE_RETRY_MS);
  };
  const apply = () => {
    for (const update of registry.get(updatesAtom)) {
      const { key, thread, wait } = update;
      if (waking.has(key)) continue;
      const waitKey = `${key} ${wait.sequence}`;
      if (update.action === "forget") finish(key, thread, wait, wait.sequence);
      if (update.action === "see") saveThreadWait(thread, update.next);
      if (update.action !== "wake" || (update.canSettle && leavesToSettle(waitKey))) continue;
      if (update.news) unconfirmed.set(waitKey, update.news);
      const underWay = wake(key, thread, wait).finally(() => wakesUnderWay.delete(key));
      wakesUnderWay.set(key, underWay);
    }
  };
  // Judged a moment later: this device's change counts as done just before its shell arrives.
  const stopUpdates = registry.subscribe(
    updatesAtom,
    (updates) => {
      if (updates.length > 0) setTimeout(apply, SHELL_CATCH_UP_MS);
    },
    { immediate: true },
  );
  const stopNews = registry.subscribe(
    seenNewsAtom,
    (keys) => {
      if (keys.length > 0) endPullRequestNews(keys);
    },
    { immediate: true },
  );
  return () => {
    stopUpdates();
    stopNews();
  };
}
