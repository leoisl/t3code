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

import { readSettleWaits, saveSettleWait } from "./settleWaits";
import { storedValue, withoutKeys } from "./storedValue";

// Kept apart from the settle waits: a version without this feature could not read them together.
const NO_WAITS: PullRequestWaits = {};
const NO_NEWS: PullRequestNewsByThread = {};
const storedWaits = storedValue("t3code:pull-request-waits:v1", NO_WAITS, PullRequestWaits);
const storedNews = storedValue("t3code:pull-request-news:v1", NO_NEWS, PullRequestNewsByThread);

export const pullRequestWaitsAtom = storedWaits.atom;
export const pullRequestNewsAtom = storedNews.atom;

export const addPullRequestNews = (threadKey: string, news: PullRequestNews) =>
  storedNews.update((all) => ({ ...all, [threadKey]: news }));
export const endPullRequestNews = (threadKeys: ReadonlyArray<string>) =>
  storedNews.update((news) => withoutKeys(news, threadKeys));

/** What ends a thread's indefinite snooze besides the user. A thread waits for one thing at most. */
export type ThreadWait = SettleWait | PullRequestWait;

/** A picked wait with what it needs to notice its end. The caller adds the snooze's sequence. */
export const beginThreadWait = (
  picked: SnoozePreset["wait"],
  thread: Parameters<typeof seeOpenPullRequests>[0] | undefined,
) => (picked === "pull-request" ? { pullRequests: seeOpenPullRequests(thread ?? {}) } : picked);

export const readThreadWait = (thread: ScopedThreadRef): ThreadWait | undefined => {
  const key = scopedThreadKey(thread);
  return readSettleWaits()[key] ?? storedWaits.read()[key];
};

export function saveThreadWait(thread: ScopedThreadRef, wait: ThreadWait | undefined): void {
  const key = scopedThreadKey(thread);
  const pullRequestWait = wait && "pullRequests" in wait ? wait : undefined;
  saveSettleWait(thread, wait && "blocker" in wait ? wait : undefined);
  if (pullRequestWait) storedWaits.update((waits) => ({ ...waits, [key]: pullRequestWait }));
  else if (storedWaits.read()[key]) storedWaits.update((waits) => withoutKeys(waits, [key]));
}
