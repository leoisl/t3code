import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

const MAX_STORED = 2_000;

interface Known<T> {
  readonly value: T;
  /** What this window had for the same key before. */
  readonly earlier: ReadonlyArray<T>;
}
type KnownByKey<T> = Map<string, Known<T>>;

function remember<T>(known: KnownByKey<T>, key: string, value: T, isSame: Compare<T>) {
  const last = known.get(key);
  // Also a new place, so that the newest comes last.
  known.delete(key);
  if (last === undefined) known.set(key, { value, earlier: [] });
  else if (isSame(last.value, value)) known.set(key, last);
  else known.set(key, { value, earlier: [...last.earlier, last.value] });
}
type Compare<T> = (left: T, right: T) => boolean;

/**
 * What this window found out about threads. The browser stores up to a limit of it, for every window
 * and the next start, but this window remembers all it had. If it forgot what is not stored, it
 * would look that up again, and storing it would push out the next one, without end.
 */
export function rememberedList<T, E>(
  storageKey: string,
  value: Schema.Codec<T, E>,
  isSame: Compare<T> = Object.is,
) {
  type List = Readonly<Record<string, T>>;
  const schema = Schema.Record(Schema.String, value);
  const NONE: List = {};
  const knownAtom = Atom.make((): KnownByKey<T> => new Map()).pipe(Atom.keepAlive);

  /** Takes over what is stored, unless this window had it before: then it is older than its own. */
  const learn = (known: KnownByKey<T>, stored: List) => {
    for (const [key, value] of Object.entries(stored)) {
      const own = known.get(key);
      if (own && (isSame(own.value, value) || own.earlier.some((had) => isSame(had, value))))
        continue;
      remember(known, key, value, isSame);
    }
  };
  const valuesOf = (known: KnownByKey<T>) =>
    [...known].map(([key, { value }]) => [key, value] as const);

  return {
    atom: Atom.make((get): List => {
      const known = get(knownAtom);
      const read = () => {
        learn(known, readLocalStorageValue(storageKey, NONE, schema));
        return Object.fromEntries(valuesOf(known));
      };
      if (typeof window !== "undefined")
        get.addFinalizer(subscribeLocalStorageKey(storageKey, () => get.setSelf(read())));
      return read();
    }),
    /** With more than `maxStored` entries, those of least worth are not stored, old ones first. */
    add: (
      registry: AtomRegistry.AtomRegistry,
      added: List,
      worth: () => (key: string, value: T) => number,
      maxStored = MAX_STORED,
    ): void => {
      const entries = Object.entries(added);
      if (entries.length === 0) return;
      const known = registry.get(knownAtom);
      for (const [key, value] of entries) remember(known, key, value, isSame);
      writeLocalStorageValue(
        storageKey,
        (stored: List) => {
          learn(known, stored);
          const all = valuesOf(known);
          if (all.length <= maxStored) return Object.fromEntries(all);
          const worthOf = worth();
          const ranked = all.map((entry) => ({ entry, worth: worthOf(...entry) }));
          ranked.sort((left, right) => left.worth - right.worth);
          return Object.fromEntries(ranked.slice(-maxStored).map(({ entry }) => entry));
        },
        NONE,
        schema,
        { keepRejected: true },
      );
    },
  };
}
