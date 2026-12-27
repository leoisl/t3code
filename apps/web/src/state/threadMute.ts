import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadParents } from "@t3tools/client-runtime/state/thread-tree";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { storedValue, withNewest } from "./storedValue";
import { threadParentsAtom } from "./threadTree";

/** The user's choice for a thread and those it started. The nearest one counts. */
const Muted = Schema.Record(Schema.String, Schema.Boolean);
type Muted = typeof Muted.Type;
const NONE_MUTED: Muted = {};
const stored = storedValue("t3code:muted-threads:v1", NONE_MUTED, Muted);
export const mutedThreadsAtom = stored.atom;

/** The thread and the ones above it, nearest first. */
function* selfAndParents(parents: ThreadParents, threadKey: string) {
  const visited = new Set<string>();
  for (let at: string | null = threadKey; at && !visited.has(at); at = parents[at] ?? null) {
    visited.add(at);
    yield at;
  }
}
const isMuted = (muted: Muted, parents: ThreadParents, threadKey: string): boolean => {
  for (const key of selfAndParents(parents, threadKey)) {
    if (muted[key] !== undefined) return muted[key];
  }
  return false;
};
export const threadMutedAtom = Atom.family((threadKey: string) =>
  Atom.make((get) => isMuted(get(mutedThreadsAtom), get(threadParentsAtom), threadKey)),
);

export function setThreadMuted(
  registry: AtomRegistry.AtomRegistry,
  ref: ScopedThreadRef,
  mute: boolean,
): void {
  const threadKey = scopedThreadKey(ref);
  const parents = registry.get(threadParentsAtom);
  stored.update((current) => {
    const rest = Object.fromEntries(
      Object.entries(current).filter(
        ([key]) => ![...selfAndParents(parents, key)].includes(threadKey),
      ),
    );
    return isMuted(rest, parents, threadKey) === mute
      ? rest
      : withNewest(rest, { [threadKey]: mute });
  });
}
