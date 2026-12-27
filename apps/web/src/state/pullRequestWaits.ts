import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type PullRequestNews,
  PullRequestNewsByThread,
  type PullRequestWait,
  PullRequestWaits,
  pullRequestWaitUpdates,
  seenPullRequestNews,
  seeOpenPullRequests,
} from "@t3tools/client-runtime/state/thread-pull-request-waits";
import type { SettleWait } from "@t3tools/client-runtime/state/thread-settle-waits";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { readSettleWaits, saveSettleWait } from "./settleWaits";
import type { environmentShell } from "./shell";
import type { threadEnvironment } from "./threads";

// Kept apart from the settle waits: a version without this feature could not read them together.
const WAITS_KEY = "t3code:pull-request-waits:v1";
const NEWS_KEY = "t3code:pull-request-news:v1";
const NO_WAITS: PullRequestWaits = {};
const NO_NEWS: PullRequestNewsByThread = {};
const SHELL_CATCH_UP_MS = 100;
const WAKE_RETRY_MS = 30_000;
/** Longer than the server takes to look for threads to settle, which it does every minute. */
const AUTO_SETTLE_MS = 90_000;

const readPullRequestWaits = () => readLocalStorageValue(WAITS_KEY, NO_WAITS, PullRequestWaits);
const readNews = () => readLocalStorageValue(NEWS_KEY, NO_NEWS, PullRequestNewsByThread);

const updateWaits = (update: (waits: PullRequestWaits) => PullRequestWaits) =>
  writeLocalStorageValue(WAITS_KEY, update, NO_WAITS, PullRequestWaits, { keepRejected: true });
const updateNews = (update: (news: PullRequestNewsByThread) => PullRequestNewsByThread) =>
  writeLocalStorageValue(NEWS_KEY, update, NO_NEWS, PullRequestNewsByThread, {
    keepRejected: true,
  });

const omit = <T>(record: Readonly<Record<string, T>>, keys: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

export const pullRequestWaitsAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(WAITS_KEY, () => get.setSelf(readPullRequestWaits())));
  return readPullRequestWaits();
});

export const pullRequestNewsAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(NEWS_KEY, () => get.setSelf(readNews())));
  return readNews();
});

/** What ends a thread's indefinite snooze besides the user. A thread waits for one thing at most. */
export type ThreadWait = SettleWait | PullRequestWait;

/** A picked wait with what it needs to notice its end. The caller adds the snooze's sequence. */
export const beginThreadWait = (
  picked: SnoozePreset["wait"],
  thread: Parameters<typeof seeOpenPullRequests>[0] | undefined,
) => (picked === "pull-request" ? { pullRequests: seeOpenPullRequests(thread ?? {}) } : picked);

export const readThreadWait = (thread: ScopedThreadRef): ThreadWait | undefined => {
  const key = scopedThreadKey(thread);
  return readSettleWaits()[key] ?? readPullRequestWaits()[key];
};

export function saveThreadWait(thread: ScopedThreadRef, wait: ThreadWait | undefined): void {
  const key = scopedThreadKey(thread);
  const pullRequestWait = wait && "pullRequests" in wait ? wait : undefined;
  saveSettleWait(thread, wait && "blocker" in wait ? wait : undefined);
  if (pullRequestWait) updateWaits((waits) => ({ ...waits, [key]: pullRequestWait }));
  else if (readPullRequestWaits()[key]) updateWaits((waits) => omit(waits, [key]));
}

/** Only for a machine the user removes. The app itself also drops machines that come back later. */
export function clearPullRequestWaitsEnvironment(environmentId: EnvironmentId): void {
  const keep = <T>(record: Readonly<Record<string, T>>) =>
    omit(
      record,
      Object.keys(record).filter(
        (key) => parseScopedThreadKey(key)?.environmentId === environmentId,
      ),
    );
  updateWaits(keep);
  updateNews(keep);
}

/** Wakes each waiting thread once its pull request changed, also while the app was closed. */
export function startPullRequestWaits(
  registry: AtomRegistry.AtomRegistry,
  shellStateAtom: typeof environmentShell.stateValueAtom,
  threads: Pick<typeof threadEnvironment, "pendingSyncAtom" | "pendingThreadIdsAtom" | "unsnooze">,
): () => void {
  const readShell = (get: Atom.AtomContext) => (environmentId: EnvironmentId) => {
    const shell = get(shellStateAtom(environmentId));
    return shell.status === "live" ? Option.getOrNull(shell.snapshot) : null;
  };
  const updatesAtom = Atom.make((get) =>
    pullRequestWaitUpdates(
      get(pullRequestWaitsAtom),
      readShell(get),
      ({ environmentId, threadId }) =>
        get(threads.pendingSyncAtom(environmentId)).has(threadId) ||
        get(threads.pendingThreadIdsAtom(environmentId)).has(threadId),
    ),
  );
  const seenNewsAtom = Atom.make((get) =>
    seenPullRequestNews(get(pullRequestNewsAtom), readShell(get)),
  );
  // The threads being woken, and those whose wake failed a moment ago.
  const waking = new Set<string>();
  /** Why a wake was sent whose reply is still out, or got lost with the connection, by wait. */
  const unconfirmed = new Map<string, Omit<PullRequestNews, "sequence">>();
  /** When a finished pull request wakes its thread, by wait. */
  const settleDeadlines = new Map<string, number>();
  const addNews = (key: string, waitKey: string, sequence: number) => {
    const news = unconfirmed.get(waitKey);
    if (news) updateNews((all) => ({ ...all, [key]: { ...news, sequence } }));
    unconfirmed.delete(waitKey);
  };
  /** The server settles most of these threads itself, and a wake could keep it from doing so. */
  const leavesToSettle = (waitKey: string) => {
    const deadline = settleDeadlines.get(waitKey);
    if (deadline !== undefined) return Date.now() < deadline;
    settleDeadlines.set(waitKey, Date.now() + AUTO_SETTLE_MS);
    setTimeout(apply, AUTO_SETTLE_MS);
    return true;
  };
  const apply = () => {
    for (const update of registry.get(updatesAtom)) {
      const { key, thread, wait } = update;
      if (waking.has(key)) continue;
      const waitKey = `${key} ${wait.sequence}`;
      if (update.action === "forget") {
        addNews(key, waitKey, wait.sequence);
        updateWaits((waits) => omit(waits, [key]));
      }
      if (update.action === "see") updateWaits((waits) => ({ ...waits, [key]: update.next }));
      if (update.action !== "wake") continue;
      const { news } = update;
      if (update.canSettle && leavesToSettle(waitKey)) continue;
      waking.add(key);
      if (news) unconfirmed.set(waitKey, news);
      // The wait stays stored until the server has the wake, so closing the app loses no wake.
      void runAtomCommand(registry, threads.unsnooze, {
        environmentId: thread.environmentId,
        input: { threadId: thread.threadId, reason: "user" },
      }).then((result) => {
        if (result._tag === "Success") {
          addNews(key, waitKey, result.value.sequence);
          // The user may have picked a new wait meanwhile.
          updateWaits((waits) =>
            waits[key]?.sequence === wait.sequence ? omit(waits, [key]) : waits,
          );
          waking.delete(key);
          return;
        }
        setTimeout(() => {
          waking.delete(key);
          apply();
        }, WAKE_RETRY_MS);
      });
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
      if (keys.length > 0) updateNews((news) => omit(news, keys));
    },
    { immediate: true },
  );
  return () => {
    stopUpdates();
    stopNews();
  };
}
