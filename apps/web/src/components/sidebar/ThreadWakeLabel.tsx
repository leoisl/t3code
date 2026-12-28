import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isIndefiniteSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import { T, Var } from "gt-react";
import { AlarmClockIcon } from "lucide-react";

import { threadKeyOf } from "../../lib/threadKey";
import { useQuietThreadShellSelector } from "../../state/entities";
import { pullRequestWaitsAtom } from "../../state/pullRequestWaits";
import { settleWaitsAtom } from "../../state/settleWaits";
import { textDirection } from "../../textDirection";
import { PullRequestWaitLabel, usePullRequestWait } from "../pullRequestSnooze";
import { SnoozeWakeLabel } from "./SidebarThreadRow";
import { ChildrenWaitLabel } from "./SidebarThreadTree";

type Thread = Pick<EnvironmentThreadShell, "environmentId" | "id">;

/** Finds the thread that says when a sleeping group wakes, if all in it wait for the same time or thing. */
export function useSharedWaker() {
  const settleWaits = useAtomValue(settleWaitsAtom);
  const pullRequestWaits = useAtomValue(pullRequestWaitsAtom);
  const waitIdOf = (threadKey: string) =>
    settleWaits[threadKey]?.blocker.threadId ??
    Object.keys(pullRequestWaits[threadKey]?.pullRequests ?? {}).join(" ");
  return <Member extends Thread & Pick<EnvironmentThreadShell, "snoozedUntil">>(
    members: ReadonlyArray<Member>,
  ): Member | undefined => {
    const keys = new Set(members.map(threadKeyOf));
    // One that wakes with another member, or that is only away with it, has no say.
    const leading = members.filter((member) => {
      const wait = settleWaits[threadKeyOf(member)];
      const isAlong = wait?.wakesWithBlocker && keys.has(scopedThreadKey(wait.blocker));
      return !isAlong && !isChildrenSnooze(member.snoozedUntil);
    });
    const [first] = leading;
    const isShared = leading.every(
      (member) =>
        member.snoozedUntil === first!.snoozedUntil &&
        waitIdOf(threadKeyOf(member)) === waitIdOf(threadKeyOf(first!)),
    );
    return isShared ? first : undefined;
  };
}

/** When a sleeping thread wakes, or what it waits for. */
export function ThreadWakeLabel(props: { snoozedUntil: string; thread: Thread }) {
  const { snoozedUntil, thread } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const wait = useAtomValue(settleWaitsAtom)[scopedThreadKey(threadRef)];
  const pullRequestWait = usePullRequestWait(threadRef);
  const liveTitle = useQuietThreadShellSelector(wait?.blocker ?? null, (shell) => shell?.title);
  if (isChildrenSnooze(snoozedUntil)) return <ChildrenWaitLabel thread={thread} />;
  if (!isIndefiniteSnooze(snoozedUntil)) return <SnoozeWakeLabel snoozedUntil={snoozedUntil} />;
  if (pullRequestWait) return <PullRequestWaitLabel wait={pullRequestWait} />;
  if (!wait) return <SnoozeWakeLabel snoozedUntil={snoozedUntil} />;
  const title = liveTitle ?? wait.blockerTitleSnapshot;
  const blocker = (
    <bdi dir={textDirection(title)} className="truncate">
      {title}
    </bdi>
  );
  return (
    <span className="flex min-w-0 overflow-hidden whitespace-pre">
      {wait.wakesWithBlocker ? (
        <T context="a snoozed thread wakes together with the named thread">
          With <Var>{blocker}</Var>
        </T>
      ) : (
        <T context="a snoozed thread wakes once the named thread settles">
          Until <Var>{blocker}</Var>
        </T>
      )}
    </span>
  );
}

/** The same in the row's hover card, for a thread that waits for something other than a time. */
export function ThreadWaitLine(props: {
  thread: Thread & Pick<EnvironmentThreadShell, "snoozedUntil">;
  /** What a thread that sleeps for its children waits for. */
  childrenWaitText: string | undefined;
}) {
  const { childrenWaitText, thread } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const settleWait = useAtomValue(settleWaitsAtom)[scopedThreadKey(threadRef)];
  const pullRequestWait = usePullRequestWait(threadRef);
  const waitsUntil = settleWait || pullRequestWait ? thread.snoozedUntil : null;
  if (!childrenWaitText && !waitsUntil) return null;
  return (
    <div className="flex min-w-0 items-start gap-2 text-foreground/75 [&_bdi]:whitespace-normal">
      <AlarmClockIcon aria-hidden className="mt-0.5 size-3 shrink-0 stroke-muted-foreground" />
      {childrenWaitText ?? <ThreadWakeLabel snoozedUntil={waitsUntil!} thread={thread} />}
    </div>
  );
}
