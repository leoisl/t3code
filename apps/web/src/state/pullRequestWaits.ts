import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type PullRequestNews,
  PullRequestNewsByThread,
  type PullRequestWait,
  PullRequestWaits,
  seeOpenPullRequests,
} from "@t3tools/client-runtime/state/thread-pull-request-waits";
import type { SettleWait } from "@t3tools/client-runtime/state/thread-settle-waits";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { readSettleWaits, saveSettleWait } from "./settleWaits";

// Kept apart from the settle waits: a version without this feature could not read them together.
const WAITS_KEY = "t3code:pull-request-waits:v1";
const NEWS_KEY = "t3code:pull-request-news:v1";
const NO_WAITS: PullRequestWaits = {};
const NO_NEWS: PullRequestNewsByThread = {};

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

export const addPullRequestNews = (threadKey: string, news: PullRequestNews) =>
  updateNews((all) => ({ ...all, [threadKey]: news }));
export const endPullRequestNews = (threadKeys: ReadonlyArray<string>) =>
  updateNews((news) => omit(news, threadKeys));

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
