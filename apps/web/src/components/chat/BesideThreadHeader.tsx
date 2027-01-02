import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { useDiffPanelStore } from "../../diffPanelStore";
import { trackBesideFocus } from "../../lib/besideFocus";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { showPanelOnPage, useRightPanelStore } from "../../rightPanelStore";
import { useProject } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import "./besideThread.css";
import { ChatHeader } from "./ChatHeader";
import { closeThreadFindIn, openThreadFind } from "./threadFindStore";

/**
 * The panel of a thread shown beside another one. Its files, diff and terminal belong to its own
 * checkout, so they open on its own page, never in the panel of the thread next to it.
 */
export function besideThreadPanel(threadRef: ScopedThreadRef) {
  return {
    beside: true,
    hostRef: threadRef,
    openToolDiff: (target) => {
      useDiffPanelStore.getState().selectToolCall(threadRef, target);
      useRightPanelStore.getState().open(threadRef, "diff");
    },
    // No terminal is in sight here, so the pane offers no Run button.
    runShellCommand: () => undefined,
    // Only a captain's pane asks for it, and this one is its own host.
    focusComposer: () => undefined,
  } satisfies SideChatParentPanel;
}

/** The header of an ordinary thread in the right panel: its name with its menu, and the way out. */
export function BesideThreadHeader(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly shell: EnvironmentThreadShell | null;
  readonly projectId: EnvironmentThreadShell["projectId"];
  readonly poppedOut: boolean;
  readonly onOpenInMainView?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const headerRef = useRef<HTMLDivElement>(null);
  const { poppedOut } = props;
  const { environmentId, threadId } = props.threadRef;
  const project = useProject(scopeProjectRef(environmentId, props.projectId));
  const isListed = props.shell !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows DOM focus between the two threads, until this one is archived or deleted
  useEffect(() => {
    const pane = isListed ? headerRef.current?.closest("[data-side-chat-pane]") : null;
    return pane ? trackBesideFocus(pane, { environmentId, threadId }) : undefined;
  }, [environmentId, isListed, threadId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the thread's page with the panel store, and closes its find with the pane
  useEffect(() => {
    if (poppedOut) return;
    const ref = { environmentId, threadId };
    // The tab stays, so Back returns to both threads.
    const unregister = showPanelOnPage(
      ref,
      () => void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
    );
    return () => {
      unregister();
      closeThreadFindIn(scopedThreadKey(ref));
    };
  }, [environmentId, navigate, poppedOut, threadId]);
  return (
    <div
      ref={headerRef}
      data-beside-header
      className="relative flex h-9 shrink-0 items-center gap-1 border-b border-border/60 pr-1.5 pl-3"
    >
      <ChatHeader
        activeThreadEnvironmentId={environmentId}
        activeThreadId={threadId}
        activeThreadTitle={props.title}
        isServerThread={props.shell !== null}
        activeProject={project}
        originTitle={null}
        originDescription={null}
        onOpenOrigin={() => undefined}
        rightPanelOpen
        onFindInThread={(ref) => openThreadFind(scopedThreadKey(ref))}
      />
      {props.onOpenInMainView ? (
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Open in main view`}
              onClick={props.onOpenInMainView}
            >
              <ArrowUpRightIcon />
            </Button>
          }
          label={gt`Open in main view`}
          side="bottom"
        />
      ) : null}
      <Button variant="ghost-muted" size="icon-xs" aria-label={gt`Close`} onClick={props.onClose}>
        <XIcon />
      </Button>
    </div>
  );
}
