import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { isEditableFocused } from "../../lib/editableFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { registerCommands } from "../../shortcuts/dispatcher";

const HOLD_MS = 500;
/** To notice that the text box is gone, and between two keys of somebody who types on without a look. */
const NOTICE_MS = 2_000;
const TYPING_MS = 1_000;
const HELD_KEYS = /^(?:[1-9asdz]|enter)$/;

interface TypedText {
  readonly box: Element;
  readonly isGone: boolean;
  /** Until when a key would belong to this text, too. */
  readonly until: number;
}

/**
 * After each `hold`, ignores clicks and the keys that act for half a second: they were meant for what
 * was on screen before. The same goes for a key that is still down when the focus moves on, and for
 * the rest of what the user types when their text box goes away, until they pause or do something else.
 */
export function useInputHold(
  area: RefObject<Element | null>,
  /** Whether the keys of the area work wherever the focus is. */
  hasPageKeys = false,
) {
  const readyAt = useRef(Number.POSITIVE_INFINITY);
  /** Null once the user has done anything else than typing in the box. */
  const typed = useRef<TypedText | null>(null);
  const pressed = useRef<Element | null>(null);
  const hold = useStableCallback(() => {
    const now = performance.now();
    const { current: last } = typed;
    // A box that goes away with its thread is still there at this moment.
    if (last !== null && !last.isGone)
      typed.current = { ...last, isGone: !last.box.isConnected, until: now + NOTICE_MS };
    readyAt.current = now + HOLD_MS;
  });
  const isHeld = () => performance.now() < readyAt.current;
  const holdKey = useStableCallback((event: KeyboardEvent) => {
    const { target } = event;
    if (!(target instanceof Element)) return false;
    const { current: last } = typed;
    const now = performance.now();
    const isInArea = area.current?.contains(target) === true;
    const isTyping = isEditableFocused(target);
    const isMeant = isInArea || (hasPageKeys && !isTyping);
    const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey;
    const isEnter = event.key === "Enter";
    if (!event.repeat) pressed.current = isMeant ? target : null;
    const isStillDown =
      event.repeat &&
      (isEnter || event.key === " ") &&
      ((isMeant && target.closest("button") !== null) ||
        (pressed.current !== null && pressed.current !== target));
    const isLeaving = !isPlain || event.key === "Escape" || event.key === "Tab";
    // By then workspaceFocus.ts can have moved the focus into another text box.
    if (last !== null && !last.box.isConnected && now < last.until && !isLeaving) {
      typed.current = { ...last, until: Math.max(last.until, now + TYPING_MS) };
    } else if (!isStillDown) {
      const isText = isTyping && isInArea && !isLeaving && !isEnter;
      typed.current = isText ? { box: target, isGone: false, until: now + TYPING_MS } : null;
      const acts = isTyping ? isEnter : isPlain && HELD_KEYS.test(event.key.toLowerCase());
      if (!isMeant || !acts || !isHeld()) return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  });
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- has to come before the question panel's keys and the chat's type-to-focus
  useEffect(() => {
    const unregister = registerCommands({}, { capture: true, onKeyDown: holdKey, view });
    const forgetText = () => {
      typed.current = null;
    };
    view.addEventListener("pointerdown", forgetText, true);
    return () => {
      unregister();
      view.removeEventListener("pointerdown", forgetText, true);
    };
  }, [holdKey, view]);
  /** For the area's `onClickCapture`. What has `data-moves` in it can always be clicked. */
  const holdClick = (event: ReactMouseEvent) => {
    if (!isHeld()) return;
    if (event.target instanceof Element && event.target.closest("[data-moves]")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { hold, holdClick };
}

/** Holds whenever one of a thread's requests comes or goes, which moves the others under the pointer. */
export function useHoldOnChange(requests: PendingThreadRequests | null, hold: () => void) {
  const shown = [...(requests?.approvals ?? []), ...(requests?.userInputs ?? [])]
    .map(({ requestId }) => requestId)
    .join();
  const holdNowAndAtTheEnd = useStableCallback(() => {
    hold();
    return hold;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the hold starts when the boxes have moved
  useLayoutEffect(holdNowAndAtTheEnd, [holdNowAndAtTheEnd, shown]);
}
