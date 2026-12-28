import { useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isEditableFocused } from "../../lib/editableFocus";
import { isMacPlatform } from "../../lib/utils";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../chat/composerFocusRedirect";

/** Cmd+Enter on a Mac, and Ctrl+Enter elsewhere. */
export function isModEnter(event: KeyboardEvent): boolean {
  if (event.key !== "Enter" || event.altKey || event.shiftKey) return false;
  return isMacPlatform(navigator.platform)
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

/**
 * Keys that act while this page shows: Cmd+Enter, and those without a modifier. They stay out of the
 * way while the user types and while a menu or a dialog is open. The handler returns whether it took
 * the key.
 */
export function usePageKeys(handle: (event: KeyboardEvent) => boolean): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if ((event.metaKey || event.ctrlKey || event.altKey) && !isModEnter(event)) return;
    if (isEditableFocused(event.target) || isCommandPaletteOpen()) return;
    if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null) return;
    if (handle(event)) event.preventDefault();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's keys are document-wide, like the question panel's digits
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
}
