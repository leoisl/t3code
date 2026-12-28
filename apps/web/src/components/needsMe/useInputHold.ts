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
import { isModEnter } from "./usePageKeys";

const HOLD_MS = 500;
/** To notice that the text box is gone, and between two keys of somebody who types on without a look. */
const NOTICE_MS = 2_000;
const TYPING_MS = 1_000;
const HELD_KEYS = /^(?:[1-9dsz]|enter)$/;
const CUT_OFF_KEY = "t3code:typing-cut-off:v1";
/** Longer than any reload takes. */
const RELOAD_MS = 30_000;

interface TypedText {
  readonly box: Element;
  readonly isGone: boolean;
  /** Until when a key would belong to this text, too. */
  readonly until: number;
}

/**
 * What the user was writing when the window reloaded, which it does by itself for a new build. It
 * belongs to no area, because the first card can make way for another one while the app starts.
 */
let cutOff: TypedText | null = null;

function takeCutOff(now: number) {
  const at = window.sessionStorage.getItem(CUT_OFF_KEY);
  if (at === null) return;
  window.sessionStorage.removeItem(CUT_OFF_KEY);
  if (Date.now() - Number(at) < RELOAD_MS)
    cutOff = { box: document.createElement("textarea"), isGone: true, until: now + NOTICE_MS };
}

/**
 * After each `hold`, ignores clicks and the keys that act for half a second: they were meant for what
 * was on screen before. The same goes for a key that is still down when the focus moves on, and for
 * the rest of what the user types when their text box goes away, also with the whole window, until they
 * pause or do something else.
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
    takeCutOff(now);
  });
  const isHeld = () => performance.now() < readyAt.current;
  const holdKey = useStableCallback((event: KeyboardEvent) => {
    const { target } = event;
    if (!(target instanceof Element)) return false;
    // By itself, it only starts a shortcut.
    if (event.key === "Meta" || event.key === "Control") return false;
    const last = cutOff ?? typed.current;
    const now = performance.now();
    const isInArea = area.current?.contains(target) === true;
    const isTyping = isEditableFocused(target);
    const isMeant = isInArea || (hasPageKeys && !isTyping);
    // It approves, and it can end a text as well.
    const isPlain = isModEnter(event) || (!event.metaKey && !event.ctrlKey && !event.altKey);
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
      const text = { ...last, until: Math.max(last.until, now + TYPING_MS) };
      if (cutOff === null) typed.current = text;
      else cutOff = text;
    } else if (!isStillDown) {
      cutOff = null;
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
      cutOff = null;
    };
    const noteCutOff = () => {
      // Where the keys work everywhere, text from the sidebar's search would act as well.
      const isWriting = typed.current !== null || (hasPageKeys && isEditableFocused());
      if (isWriting) window.sessionStorage.setItem(CUT_OFF_KEY, String(Date.now()));
    };
    view.addEventListener("pointerdown", forgetText, true);
    window.addEventListener("pagehide", noteCutOff);
    return () => {
      unregister();
      view.removeEventListener("pointerdown", forgetText, true);
      window.removeEventListener("pagehide", noteCutOff);
    };
  }, [hasPageKeys, holdKey, view]);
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
