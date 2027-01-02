import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type PullRequestNews,
  PullRequestNewsByThread,
  type PullRequestWait,
  PullRequestWaits,
} from "@t3tools/client-runtime/state/thread-pull-request-waits";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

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

export const readPullRequestWaits = storedWaits.read;

export function savePullRequestWait(
  thread: ScopedThreadRef,
  wait: PullRequestWait | undefined,
): void {
  const key = scopedThreadKey(thread);
  if (wait) storedWaits.update((waits) => ({ ...waits, [key]: wait }));
  else if (storedWaits.read()[key]) storedWaits.update((waits) => withoutKeys(waits, [key]));
}
