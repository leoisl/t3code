import type * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

/** Beyond this many threads, the ones that were written longest ago go. */
const MAX_ENTRIES = 2_000;

type Entries<T> = Readonly<Record<string, T>>;

/** A value in local storage. The atom follows writes from this window and from others. */
export function storedValue<T, E>(key: string, initial: T, schema: Schema.Codec<T, E>) {
  const read = () => readLocalStorageValue(key, initial, schema);
  return {
    read,
    /** What the browser refuses to store counts until the end of this session. */
    update: (change: (current: T) => T) =>
      writeLocalStorageValue(key, change, initial, schema, { keepRejected: true }),
    atom: Atom.make((get) => {
      if (typeof window !== "undefined")
        get.addFinalizer(subscribeLocalStorageKey(key, () => get.setSelf(read())));
      return read();
    }),
  };
}

export const newestEntries = <T>(entries: Entries<T>): Record<string, T> =>
  Object.fromEntries(Object.entries(entries).slice(-MAX_ENTRIES));

/** Writing a key again usually keeps its place. Here it counts as the newest one. */
export const withNewest = <T>(entries: Entries<T>, added: Entries<T>): Record<string, T> =>
  newestEntries({
    ...Object.fromEntries(Object.entries(entries).filter(([key]) => !(key in added))),
    ...added,
  });

export const withoutKeys = <T>(entries: Entries<T>, keys: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(entries).filter(([key]) => !keys.includes(key)));
