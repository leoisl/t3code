import { runCaseId } from "@t3tools/client-runtime/state/stuck-thread";
import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

/** By machine: the newest change it had when this browser first saw it with this feature. */
const SINCE_KEY = "t3code:stuck-children-since:v1";
/** By thread: the last case that its parent was told about, or that is the user's. */
const HANDLED_KEY = "t3code:stuck-children-handled:v1";
/**
 * By parent: the last turn that a message about a stuck child started, and the id of that message.
 * Or `after:` and the sleep it is to end.
 */
const TURNS_KEY = "t3code:stuck-children-turns:v1";
const AFTER = "after:";

const Strings = Schema.Record(Schema.String, Schema.String);
export type Strings = typeof Strings.Type;
const NONE: Strings = {};
const MAX_ENTRIES = 2_000;

const put = (key: string, added: Strings) =>
  writeLocalStorageValue(
    key,
    (current: Strings) => {
      const kept = Object.entries(current).filter(([id]) => !(id in added));
      return Object.fromEntries([...kept, ...Object.entries(added)].slice(-MAX_ENTRIES));
    },
    NONE,
    Strings,
    { keepRejected: true },
  );

export const noteSince = (added: Strings) => put(SINCE_KEY, added);

/** Its parent was told, or won't be. */
export const handOver = (
  stuck: ReadonlyArray<{ readonly key: string; readonly case: { readonly id: string } }>,
) => {
  if (stuck.length > 0)
    put(HANDLED_KEY, Object.fromEntries(stuck.map((entry) => [entry.key, entry.case.id])));
};
/** The user has the question that ends this run. */
export const noteAsked = (threadKey: string, runId: string) =>
  put(HANDLED_KEY, { [threadKey]: runCaseId(runId) });

export const expectTurn = (parentKey: string, snoozedAt: string) =>
  put(TURNS_KEY, { [parentKey]: `${AFTER}${snoozedAt}` });
export const noteTurn = (
  parentKey: string,
  run: { readonly id: string; readonly userMessageId: string } | undefined,
) => put(TURNS_KEY, { [parentKey]: run ? `${run.id} ${run.userMessageId}` : "" });

/** The turn a message started, or the sleep that it is to end. */
export type AutomaticTurn =
  | { readonly after: string }
  | { readonly runId: string; readonly messageId: string };
export function automaticTurn(turns: Strings, parentKey: string): AutomaticTurn | null {
  const turn = turns[parentKey];
  if (!turn) return null;
  if (turn.startsWith(AFTER)) return { after: turn.slice(AFTER.length) };
  // Older builds kept a time between the two.
  const [runId = "", ...rest] = turn.split(" ");
  return { runId, messageId: rest.at(-1) ?? "" };
}

/**
 * Reads each key once between two changes, because every child of every parent looks things up.
 * What the storage cuts stays known here, or it would be stored again, without end.
 */
export function openStuckChildrenStore(onChange: () => void) {
  const known = new Map<string, Strings>();
  const changed = new Set([SINCE_KEY, HANDLED_KEY, TURNS_KEY]);
  const read = (key: string): Strings => {
    if (changed.delete(key))
      known.set(key, { ...known.get(key), ...readLocalStorageValue(key, NONE, Strings) });
    return known.get(key) ?? NONE;
  };
  const stops = [...changed].map((key) =>
    subscribeLocalStorageKey(key, () => {
      changed.add(key);
      onChange();
    }),
  );
  return {
    since: () => read(SINCE_KEY),
    handled: () => read(HANDLED_KEY),
    turns: () => read(TURNS_KEY),
    close: () => {
      for (const stop of stops) stop();
    },
  };
}
