import {
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
} from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { isEditableFocused } from "../../lib/editableFocus";

const HOLD_MS = 500;
const HELD_KEYS = /^(?:[1-9asdz]|enter)$/;

/**
 * Ignores clicks and the keys that act for half a second after each `hold`, because they were
 * meant for what was on screen before. A click on something with `data-moves` always counts, and so
 * does a key pressed outside of `within`.
 */
export function useInputHold(within?: RefObject<Element | null>) {
  const readyAt = useRef(Number.POSITIVE_INFINITY);
  const hold = useStableCallback(() => {
    readyAt.current = performance.now() + HOLD_MS;
  });
  const isHeld = () => performance.now() < readyAt.current;
  const holdKey = useEffectEvent((event: KeyboardEvent) => {
    if (!isHeld() || isEditableFocused(event.target)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (!HELD_KEYS.test(event.key.toLowerCase())) return;
    if (within && !(event.target instanceof Node && within.current?.contains(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- has to come before the question panel's own document listener
  useEffect(() => {
    const listener = (event: KeyboardEvent) => holdKey(event);
    document.addEventListener("keydown", listener, true);
    return () => document.removeEventListener("keydown", listener, true);
  }, []);
  const holdClick = (event: ReactMouseEvent) => {
    if (!isHeld()) return;
    if (event.target instanceof Element && event.target.closest("[data-moves]")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { hold, holdClick };
}
