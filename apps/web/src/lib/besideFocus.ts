import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import { isInsidePortalledPopup } from "../components/chat/useChatShortcuts";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import { isElementOfAnyWindow } from "./ownerWindow";
import { sideChatPaneOf } from "./sideChatPane";

/** The thread on the right while the keyboard belongs to it; null while the open thread has it. */
const useBesideFocusStore = create<{ readonly focused: ScopedThreadRef | null }>(() => ({
  focused: null,
}));

export const readFocusedBesideRef = () => useBesideFocusStore.getState().focused;

/** Null also behind Settings and other pages, which hide both threads. */
export function useFocusedBesideRef(): ScopedThreadRef | null {
  const focused = useBesideFocusStore((state) => state.focused);
  return useThreadRouteRef() === null ? null : focused;
}

/** Whether an event started in an ordinary thread on the right, which has a checkout of its own. */
export function isInBesidePane(target: EventTarget | null): boolean {
  return sideChatPaneOf(target)?.querySelector(":scope > [data-beside-header]") != null;
}

/** The message input of the right thread that `opener` is in, where focus returns from a dialog. */
export function besideComposerOf(opener: unknown): HTMLElement | null {
  if (!(opener instanceof HTMLElement) || !isInBesidePane(opener)) return null;
  const threadId = sideChatPaneOf(opener)?.dataset.sideChatPane;
  return document.querySelector<HTMLElement>(besideComposerSelector(threadId ?? ""));
}

export const besideComposerSelector = (threadId: string) =>
  `[data-side-chat-pane="${CSS.escape(threadId)}"] [data-workspace-area="composer"] [contenteditable="true"]`;

/**
 * Follows which side has the keyboard while `pane` shows `threadRef`, and marks it on the page for
 * `besideThread.css`. Menus, dialogs and the command palette leave it with the side they opened on.
 */
export function trackBesideFocus(pane: Element, threadRef: ScopedThreadRef): () => void {
  const page = pane.ownerDocument;
  const show = (focused: boolean) => {
    page.documentElement.dataset.besideFocus = focused ? "beside" : "main";
    if ((useBesideFocusStore.getState().focused !== null) === focused) return;
    useBesideFocusStore.setState({ focused: focused ? threadRef : null });
  };
  const follow = (event: Event) => {
    const { target } = event;
    if (!isElementOfAnyWindow(target) || target.hasAttribute("data-base-ui-focus-guard")) return;
    // A press on the dimmed page only closes the layer above it.
    if (target.matches('[data-slot$="-backdrop"], [data-slot$="dialog-viewport"]')) return;
    if (!pane.contains(target) && isInsidePortalledPopup(target)) return;
    show(pane.contains(target));
  };
  show(pane.contains(page.activeElement));
  page.addEventListener("focusin", follow, true);
  page.addEventListener("pointerdown", follow, true);
  return () => {
    page.removeEventListener("focusin", follow, true);
    page.removeEventListener("pointerdown", follow, true);
    delete page.documentElement.dataset.besideFocus;
    useBesideFocusStore.setState({ focused: null });
  };
}
