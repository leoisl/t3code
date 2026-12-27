import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { hasUnseenPermissionDenial } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { sleepsForChildren } from "@t3tools/client-runtime/state/thread-tree";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, Var } from "gt-react";
import { useLayoutEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import { useStableCallback } from "../../hooks/useStableCallback";
import { openBeside } from "../../lib/openBeside";
import { childHandoffAtom } from "../../state/childHandoff";
import { familiesAtom } from "../../state/threadTreeService";
import { environmentThreadDetails } from "../../state/threads";
import { CannotAnswerNote } from "../needsMe/CannotAnswerNote";
import { ThreadQuestion } from "../needsMe/ThreadQuestion";
import { useInputHold } from "../needsMe/useInputHold";
import { ChildrenWaitLabel } from "../sidebar/SidebarThreadTree";
import { resolveThreadStatusPresentation, TopStatusIcon } from "../sidebar/SidebarThreadRow";
import { InlineButton } from "../ui/button";
import { ChildApproval } from "./ChildThreadApprovals";

type Thread = EnvironmentThreadShell;
type OpenThread = (threadId: ThreadId, environmentId?: EnvironmentId) => void;

const refOf = (thread: Pick<Thread, "environmentId" | "id">) =>
  scopeThreadRef(thread.environmentId, thread.id);
const NO_THREADS: ReadonlyArray<Thread> = [];

// Rows keep their identity, so an answer streaming in some other thread changes nothing here.
const openChildrenAtom = Atom.family((parentKey: string) =>
  Atom.make((get): ReadonlyArray<Thread> => {
    const rows = (get(familiesAtom).get(parentKey)?.children ?? []).flatMap(({ row, isOpen }) =>
      row !== null && isOpen ? [row] : [],
    );
    return rows.length === 0 ? NO_THREADS : rows;
  }).pipe(
    Atom.withEquality(
      (left: ReadonlyArray<Thread>, right: ReadonlyArray<Thread>) =>
        left.length === right.length && left.every((row, index) => row === right[index]),
    ),
  ),
);

function ChildEntry(props: { readonly thread: Thread; readonly onOpenThread: OpenThread }) {
  const gt = useGT();
  const { thread, onOpenThread } = props;
  const router = useRouter();
  const handoff = useAtomValue(childHandoffAtom);
  const status = resolveThreadListStatus(thread);
  const newsFor = handoff.newsFor(scopedThreadKey(refOf(thread)));
  const failed = status === "failed" || thread.latestRun?.status === "failed";
  const shown = resolveThreadStatusPresentation(gt, {
    status:
      status !== "ready"
        ? status
        : failed
          ? "failed"
          : hasUnseenPermissionDenial(thread)
            ? "action"
            : status,
    goal: thread.goal?.status === "active",
    woke: false,
    asks: newsFor === "parent" || newsFor === "user",
    unread: thread.latestRun?.status === "completed",
  });
  return (
    <button
      type="button"
      onClick={(event) => {
        // As in the sidebar.
        if (event.altKey && openBeside(refOf(thread), router)) return;
        onOpenThread(thread.id, thread.environmentId);
      }}
      className="inline-flex h-6 max-w-64 min-w-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {status === "ready" && sleepsForChildren(thread) && newsFor === null ? (
        <span className="min-w-0 shrink-0 text-muted-foreground">
          <ChildrenWaitLabel thread={thread} />
        </span>
      ) : shown ? (
        <span
          className={cn("inline-flex shrink-0 items-center gap-1 font-medium", shown.className)}
        >
          <TopStatusIcon icon={shown.icon} />
          {shown.label}
        </span>
      ) : null}
      <span className="min-w-0 truncate">{thread.title}</span>
    </button>
  );
}

function ChildRequests(props: {
  readonly thread: Thread;
  readonly onOpenThread: OpenThread;
  readonly onChange: () => void;
}) {
  const gt = useGT();
  const { thread, onOpenThread, onChange } = props;
  const ref = refOf(thread);
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const shown = [...(requests?.approvals ?? []), ...(requests?.userInputs ?? [])]
    .map(({ requestId }) => requestId)
    .join();
  const reportChange = useStableCallback(() => {
    onChange();
    return onChange;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a request that comes or goes moves the others under the pointer
  useLayoutEffect(reportChange, [reportChange, shown]);
  const childLink = (
    <InlineButton onClick={() => onOpenThread(thread.id, thread.environmentId)}>
      {thread.title}
    </InlineButton>
  );
  return (
    <>
      {requests?.approvals.map((approval) => (
        <ChildApproval
          key={approval.requestId}
          entry={{ thread: ref, title: thread.title, approval }}
          onOpenThread={onOpenThread}
        />
      ))}
      {requests?.userInputs.map((request) => (
        <section
          key={request.requestId}
          aria-label={gt`Question from ${{ title: thread.title }}`}
          className="rounded-lg border border-border bg-background text-xs [&_kbd]:hidden"
        >
          <p className="px-3 pt-3 font-medium">
            <T>
              Question from <Var>{childLink}</Var>
            </T>
          </p>
          <ThreadQuestion
            thread={thread}
            request={request}
            cwd={thread.worktreePath ?? undefined}
            onNewQuestion={onChange}
          />
        </section>
      ))}
      {shown === "" ? null : <CannotAnswerNote thread={thread} />}
    </>
  );
}

/** The open threads that this one started, with their status, and what they ask of the user. */
export function ChildThreadStrip(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const { threadRef, onOpenThread } = props;
  const children = useAtomValue(openChildrenAtom(threadRef ? scopedThreadKey(threadRef) : ""));
  const requests = useRef<HTMLDivElement | null>(null);
  const { hold, holdClick } = useInputHold(requests);
  if (children.length === 0) return null;
  // Only children that ask need their details loaded.
  const asking = children.filter(
    (thread) =>
      thread.hasPendingApprovals || thread.source.pendingRuntimeRequest?.kind === "user_input",
  );
  return (
    <div className="mb-2 flex flex-col gap-2">
      <nav aria-label={gt`Child threads`} className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
        {children.map((thread) => (
          <ChildEntry
            key={scopedThreadKey(refOf(thread))}
            thread={thread}
            onOpenThread={onOpenThread}
          />
        ))}
      </nav>
      {asking.length > 0 ? (
        <div
          ref={requests}
          onClickCapture={holdClick}
          className="flex max-h-80 flex-col gap-2 overflow-y-auto"
        >
          {asking.map((thread) => (
            <ChildRequests
              key={scopedThreadKey(refOf(thread))}
              thread={thread}
              onOpenThread={onOpenThread}
              onChange={hold}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
