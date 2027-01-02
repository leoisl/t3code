import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { caseKey, type Stuck } from "./stuckChildrenPlan";
import type { ThreadFamily } from "./threadTree";

const RETRY_MS = 5_000;
/** A parent that could not be told in this many tries while connected won't be. The user is. */
const MAX_TRIES = 12;

/** When to tell a parent: `tellAfter` its child got stuck, and again a moment after a failed try. */
export function createStuckChildrenClock(tellAfter: number) {
  /** By child: its case, and since when it is seen here. */
  const seen = new Map<string, { readonly caseId: string; readonly at: number }>();
  /** By parent: how often it was tried to tell it about the same children in one sleep. */
  const tries = new Map<string, { about: string; count: number; nextAt: number }>();
  const triesFor = (parentKey: string, sleep: string, stuck: ReadonlyArray<Stuck>) => {
    const about = [sleep, ...stuck.map(caseKey)].join();
    const last = tries.get(parentKey);
    return last?.about === about ? last : { about, count: 0, nextAt: 0 };
  };
  return {
    /** Notes which children of a family are stuck now. */
    see: (family: ThreadFamily, stuck: ReadonlyArray<Stuck>) => {
      const cases = new Map(stuck.map((entry) => [entry.key, entry.case.id]));
      for (const { ref, isKnown } of family.children) {
        const key = scopedThreadKey(ref);
        const caseId = cases.get(key);
        // While its machine is away, nobody can say that it is over.
        if (!isKnown || seen.get(key)?.caseId === caseId) continue;
        if (caseId === undefined) seen.delete(key);
        else seen.set(key, { caseId, at: Date.now() });
      }
    },
    /** When to tell a parent about these children in this sleep. Null once that failed too often. */
    dueAt: (parentKey: string, sleep: string, stuck: ReadonlyArray<Stuck>): number | null => {
      const { count, nextAt } = triesFor(parentKey, sleep, stuck);
      const firstSeenAt = Math.min(...stuck.map(({ key }) => seen.get(key)?.at ?? Date.now()));
      return count >= MAX_TRIES ? null : Math.max(firstSeenAt + tellAfter, nextAt);
    },
    noteTry: (parentKey: string, sleep: string, stuck: ReadonlyArray<Stuck>) => {
      const { about, count } = triesFor(parentKey, sleep, stuck);
      tries.set(parentKey, { about, count: count + 1, nextAt: Date.now() + RETRY_MS });
    },
  };
}
