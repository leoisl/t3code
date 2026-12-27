import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { useThreadPopoutStore } from "../threadPopoutStore";

const BREAK_MS = 30 * 60_000;
// Every write reaches all windows, so moving the mouse saves at most twice a minute.
const SAVE_EVERY_MS = 30_000;
const STORAGE_KEY = "t3code:last-activity:v1";

const Activity = Schema.Struct({
  activeAt: Schema.Finite,
  /** When the latest break of at least 30 minutes began. Null before the first one. */
  leftAt: Schema.NullOr(Schema.Finite),
});
type Activity = typeof Activity.Type;
const NO_ACTIVITY: Activity = { activeAt: 0, leftAt: null };

const read = () => readLocalStorageValue(STORAGE_KEY, NO_ACTIVITY, Activity);

/** The user is active at `now`. A longer gap since the last time was a break. */
const withActivity = (activity: Activity, now: number): Activity => ({
  activeAt: now,
  leftAt:
    activity.activeAt > 0 && now - activity.activeAt >= BREAK_MS
      ? activity.activeAt
      : activity.leftAt,
});

/** When the user left for their latest break, in any window. */
export const leftAtAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(STORAGE_KEY, () => get.setSelf(read().leftAt)));
  return read().leftAt;
});

/** Remembers when the user last did something in the app. */
export function startAwayTime(): void {
  let savedAt = 0;
  const record = () => {
    const now = Date.now();
    if (now - savedAt < SAVE_EVERY_MS) return;
    savedAt = now;
    writeLocalStorageValue(
      STORAGE_KEY,
      (activity: Activity) => withActivity(activity, now),
      NO_ACTIVITY,
      Activity,
    );
  };
  const watch = (view: Window) => {
    for (const type of ["pointerdown", "pointermove", "keydown", "wheel"])
      view.addEventListener(type, record, { capture: true, passive: true });
  };
  watch(window);
  // A thread in its own window has events of its own. Watching one twice changes nothing.
  useThreadPopoutStore.subscribe(({ popouts }) => {
    for (const popout of popouts) watch(popout.window);
  });
}
