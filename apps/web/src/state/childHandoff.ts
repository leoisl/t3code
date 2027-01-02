import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { sleepsForChildren } from "@t3tools/client-runtime/state/thread-tree";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import type { createThreadFamiliesAtom } from "./threadTree";

/** By then a parent sleeps or works again, and a lost connection is mostly back. */
export const BETWEEN_TURNS_MS = 10_000;

const isTurnRunning = (thread: EnvironmentThreadShell): boolean => {
  const status = resolveThreadListStatus(thread);
  // One that only waits for a background process has ended its turn. One that asks in the middle
  // of it has not.
  return (
    status === "preparing" ||
    status === "working" ||
    ((status === "approval" || status === "input") && thread.source.activeRunId !== null) ||
    (status === "waiting" && thread.blockedOnThreadWait === true)
  );
};

/** Which parents look after their children: they work, or sleep for them. */
export function createParentCharge(input: {
  readonly familiesAtom: ReturnType<typeof createThreadFamiliesAtom>;
  readonly shellStateAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
  readonly canOperate: (environmentId: EnvironmentId) => boolean;
}) {
  /** Since when a parent does neither, or can't be reached. */
  const awaySinceAtom = Atom.make((get): ReadonlyMap<string, number> => {
    const previous = Option.getOrNull(get.self<ReadonlyMap<string, number>>());
    const now = Date.now();
    return new Map(
      [...get(input.familiesAtom)].flatMap(([parentKey, { parent }]) =>
        parent === null ||
        (get(input.shellStateAtom(parent.environmentId)).status === "live" &&
          (isTurnRunning(parent) ||
            (sleepsForChildren(parent) && input.canOperate(parent.environmentId))))
          ? []
          : [[parentKey, previous?.get(parentKey) ?? now] as const],
      ),
    );
  });
  return {
    awaySinceAtom,
    /** Between two turns, or while its machine is away for a moment, it is only `maybe`. */
    isInCharge: (get: <A>(atom: Atom.Atom<A>) => A, parentKey: string): "yes" | "maybe" | "no" => {
      if (!get(input.familiesAtom).get(parentKey)?.parent) return "no";
      const awaySince = get(awaySinceAtom).get(parentKey);
      if (awaySince === undefined) return "yes";
      return Date.now() - awaySince < BETWEEN_TURNS_MS ? "maybe" : "no";
    },
  };
}
export type ParentCharge = ReturnType<typeof createParentCharge>;

/**
 * Who a thread's news is for: `parent`, whose agent gets a chance to help first, or `user`, because
 * the thread asks something that no agent answers. `reading` means that its last answer has to be
 * read first. Null leaves it to the thread's own status.
 */
export type NewsFor = "parent" | "user" | "reading" | null;

/**
 * What the helper of stuck children tells the alerts. A new value means that an answer may have
 * changed. Without a helper a failure or a card is the user's, and a plain question counts as done.
 */
export const childHandoffAtom = Atom.make<{ readonly newsFor: (threadKey: string) => NewsFor }>({
  newsFor: () => null,
}).pipe(Atom.keepAlive);
