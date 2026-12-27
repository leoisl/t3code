import { type MouseEvent as ReactMouseEvent, type RefObject, useEffect, useRef } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { isEditableFocused } from "../../lib/editableFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { registerCommands } from "../../shortcuts/dispatcher";

const HOLD_MS = 500;
const HELD_KEYS = /^(?:[1-9asdz]|enter)$/;

/**
 * After each `hold`, ignores clicks and the keys that act for half a second: they were meant for what
 * was on screen before. Ignores the rest of what the user types when their text box goes away, too.
 */
export function useInputHold(
  area: RefObject<Element | null>,
  /** Whether the keys of the area work wherever the focus is. */
  hasPageKeys = false,
) {
  const readyAt = useRef(Number.POSITIVE_INFINITY);
  const typed = useRef<{ readonly box: Element; readonly at: number } | null>(null);
  const hold = useStableCallback(() => {
    readyAt.current = performance.now() + HOLD_MS;
  });
  const isHeld = () => performance.now() < readyAt.current;
  const holdKey = useStableCallback((event: KeyboardEvent) => {
    const { target } = event;
    if (!(target instanceof Element)) return false;
    const { current: last } = typed;
    const now = performance.now();
    const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey;
    // By then workspaceFocus.ts can have moved the focus into another text box.
    if (isPlain && last !== null && !last.box.isConnected && now < last.at + HOLD_MS) {
      typed.current = { ...last, at: now };
    } else {
      const isInArea = area.current?.contains(target) === true;
      const isTyping = isEditableFocused(target);
      const isEnter = event.key === "Enter";
      if (isTyping && isInArea) typed.current = isEnter ? null : { box: target, at: now };
      const isMeant = isInArea || (hasPageKeys && !isTyping);
      const acts = isTyping ? isEnter : isPlain && HELD_KEYS.test(event.key.toLowerCase());
      if (!isMeant || !acts || !isHeld()) return false;
    }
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
  /** For the area's `onClickCapture`. What has `data-moves` in it can always be clicked. */
  const holdClick = (event: ReactMouseEvent) => {
    if (!isHeld()) return;
    if (event.target instanceof Element && event.target.closest("[data-moves]")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { hold, holdClick };
}
