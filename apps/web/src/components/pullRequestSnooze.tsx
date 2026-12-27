import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  seeOpenPullRequests,
  type PullRequestNews,
  type PullRequestWait,
} from "@t3tools/client-runtime/state/thread-pull-request-waits";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import { msg, useMessages } from "gt-react";

import type { MessageResolver } from "../i18n/messages";
import { getFormattingLocale } from "../i18n/runtime";
import { pullRequestNewsAtom, pullRequestWaitsAtom } from "../state/pullRequestWaits";

/** The choice to sleep until a pull request changes, if every thread has an open one. */
export const pullRequestSnoozePresets = (
  threads: ReadonlyArray<Parameters<typeof seeOpenPullRequests>[0]>,
  resolve: MessageResolver,
): ReadonlyArray<SnoozePreset> =>
  threads.every((thread) => Object.keys(seeOpenPullRequests(thread)).length > 0)
    ? [
        {
          id: "pull-request",
          label: resolve(msg("Until the pull request changes")),
          whenLabel: "",
          snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
          wait: "pull-request",
        },
      ]
    : [];

export const usePullRequestWait = (thread: ScopedThreadRef): PullRequestWait | undefined =>
  useAtomValue(pullRequestWaitsAtom, (waits) => waits[scopedThreadKey(thread)]);

export function PullRequestWaitLabel(props: { wait: PullRequestWait }) {
  const m = useMessages();
  const numbers = Object.values(props.wait.pullRequests)
    .map(({ number }) => number)
    .sort((a, b) => a - b)
    .map((number) => `#${number}`);
  const pullRequests = new Intl.ListFormat(getFormattingLocale(), { type: "disjunction" }).format(
    numbers,
  );
  return (
    <span className="truncate">
      {m(
        msg({
          context: "a snoozed thread wakes once this pull request changes, such as #123",
        })`Until ${{ pullRequests }}`,
      )}
    </span>
  );
}

function newsText({ number, change }: PullRequestNews) {
  const pullRequest = `#${number}`;
  switch (change) {
    case "merged":
      return msg`${{ pullRequest }}: merged`;
    case "closed":
      return msg`${{ pullRequest }}: closed`;
    case "changes-requested":
      return msg`${{ pullRequest }}: changes requested`;
    case "conflicting":
      return msg`${{ pullRequest }}: conflicts`;
    case "checks-failed":
      return msg`${{ pullRequest }}: checks failed`;
    case "approved":
      return msg`${{ pullRequest }}: approved`;
    case "checks-passed":
      return msg`${{ pullRequest }}: checks passed`;
    case "unlinked":
      return msg`${{ pullRequest }}: link removed`;
  }
}

/** Why the thread woke, until it is opened: when that was, and in words. */
export function usePullRequestNews(thread: ScopedThreadRef) {
  const news = useAtomValue(pullRequestNewsAtom, (all) => all[scopedThreadKey(thread)]);
  const m = useMessages();
  return news ? { at: news.at, label: m(newsText(news)) } : null;
}
