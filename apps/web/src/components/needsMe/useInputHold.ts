import { type MouseEvent as ReactMouseEvent, type RefObject, useEffect, useRef } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { isEditableFocused } from "../../lib/editableFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { registerCommands } from "../../shortcuts/dispatcher";

const HOLD_MS = 500;
const HELD_KEYS = /^(?:[1-9asdz]|enter)$/;

/**
 * Ignores clicks and the keys that act for half a second after each `hold`, because they were
 * meant for what was on screen before. A click on something with `data-moves` always counts, and so
 * does a key pressed outside of `within`. When a text box goes away while the user types in it, the
 * rest of what they type goes nowhere, until they pause for half a second.
 */
export function useInputHold(within?: RefObject<Element | null>) {
  const readyAt = useRef(Number.POSITIVE_INFINITY);
  const typed = useRef<{ readonly box: Element; readonly at: number } | null>(null);
  const hold = useStableCallback(() => {
    readyAt.current = performance.now() + HOLD_MS;
  });
  const isHeld = () => performance.now() < readyAt.current;
  const holdKey = useStableCallback((event: KeyboardEvent) => {
    const { target } = event;
    if (event.metaKey || event.ctrlKey || event.altKey || !(target instanceof Element))
      return false;
    const isWithin = within === undefined || within.current?.contains(target) === true;
    const { current: last } = typed;
    const now = performance.now();
    // By then workspaceFocus.ts can have moved the focus into another text box.
    const typesOn = last !== null && !last.box.isConnected && now < last.at + HOLD_MS;
    if (typesOn) typed.current = { ...last, at: now };
    else if (isEditableFocused(target)) {
      if (isWithin) typed.current = event.key === "Enter" ? null : { box: target, at: now };
      return false;
    } else if (!isWithin || !isHeld() || !HELD_KEYS.test(event.key.toLowerCase())) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  });
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- has to come before the question panel's keys and the chat's type-to-focus
  useEffect(
    () => registerCommands({}, { capture: true, onKeyDown: holdKey, view }),
    [holdKey, view],
  );
  const holdClick = (event: ReactMouseEvent) => {
    if (!isHeld()) return;
    if (event.target instanceof Element && event.target.closest("[data-moves]")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { hold, holdClick };
}
