import { isMacPlatform } from "~/lib/utils";

const SWIPE_DISTANCE = 60;
const HORIZONTAL_DOMINANCE = 2;
// Movement after which a gesture that is not clearly horizontal counts as scrolling.
const AXIS_DISTANCE = 30;
const GESTURE_GAP_MS = 150;

interface Swipe {
  x: number;
  y: number;
  /** Decided: the rest of the gesture, with its momentum, does nothing more. */
  done: boolean;
  lastAt: number;
}

/**
 * Calls `onSwipe` once per two-finger swipe over `sidebar`. macOS only, like
 * HistorySwipeNavigation: elsewhere a mouse's tilt wheel looks the same as a trackpad.
 */
export function trackSidebarProfileSwipes(
  sidebar: HTMLElement,
  onSwipe: (direction: 1 | -1) => void,
): () => void {
  if (!isMacPlatform(navigator.platform)) return () => {};
  let swipe: Swipe | null = null;
  let pause: number | undefined;
  const bridge = window.desktopBridge;
  const onWheel = (event: WheelEvent) => {
    // A pinch is no scroll gesture, so the desktop app might not announce its end.
    if (event.ctrlKey) return;
    // Only the desktop app says when a gesture ends; a browser leaves a pause as the sign. A timer
    // outlasts a slow profile switch: the wheel events that waited for it run first.
    if (!bridge) {
      window.clearTimeout(pause);
      pause = window.setTimeout(() => {
        swipe = null;
      }, GESTURE_GAP_MS);
    }
    swipe ??= { x: 0, y: 0, done: false, lastAt: 0 };
    swipe.lastAt = event.timeStamp;
    // Shift turns a mouse wheel sideways, and a held button is a drag.
    if (event.shiftKey || event.buttons !== 0 || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) {
      swipe.done = true;
    }
    if (swipe.done) return;
    swipe.x += event.deltaX;
    swipe.y += Math.abs(event.deltaY);
    const distance = Math.abs(swipe.x);
    const isHorizontal = distance > HORIZONTAL_DOMINANCE * swipe.y;
    if (!isHorizontal && distance + swipe.y >= AXIS_DISTANCE) swipe.done = true;
    if (!isHorizontal || distance < SWIPE_DISTANCE) return;
    swipe.done = true;
    if (document.querySelector('[role="menu"]') === null) onSwipe(swipe.x > 0 ? 1 : -1);
  };
  // The begin message can arrive after the first moves of its own gesture, which it must not reset.
  const unsubscribeBegin = bridge?.onTrackpadScrollBegin(() => {
    if (swipe !== null && performance.now() - swipe.lastAt > GESTURE_GAP_MS) swipe = null;
  });
  const unsubscribeEnd = bridge?.onTrackpadScrollEnd(() => {
    swipe = null;
  });
  sidebar.addEventListener("wheel", onWheel, { passive: true });
  return () => {
    window.clearTimeout(pause);
    unsubscribeBegin?.();
    unsubscribeEnd?.();
    sidebar.removeEventListener("wheel", onWheel);
  };
}
