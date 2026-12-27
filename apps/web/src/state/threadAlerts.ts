import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  type EnvironmentThreadShell,
  presentThreadShell,
  type ThreadRunSummary,
} from "@t3tools/client-runtime/state/models";
import {
  effectiveSnoozed,
  hasUnseenPermissionDenial,
} from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { isChildrenSnooze, mayHaveParent } from "@t3tools/client-runtime/state/thread-tree";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, part, plural } from "gt-react";

import { writeLocalStorageValue } from "../hooks/useLocalStorage";
import type { MessageResolver } from "../i18n/messages";
import { deriveProviderEntriesByEnvironment } from "../providerInstances";
import { resolveThreadSidebarProfile, useSidebarProfileStore } from "../sidebarProfile";
import { BETWEEN_TURNS_MS, childHandoffAtom } from "./childHandoff";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { environmentShell } from "./shell";
import { mutedThreadsAtom, storedAtom, threadMutedAtom } from "./threadMute";
import { type ThreadFamily, threadParentsAtom } from "./threadTree";
import { familiesAtom, parentCharge } from "./threadTreeService";

export const ALERTS_FOLLOW_PROFILE_KEY = "t3code:alerts-follow-profile:v1";
export const QUIET_CHILDREN_KEY = "t3code:quiet-child-threads:v1";
const FINISHED_KEY = "t3code:finished-children-alerted:v1";
const MAX_ENTRIES = 2_000;

const followsProfileAtom = storedAtom(ALERTS_FOLLOW_PROFILE_KEY, true, Schema.Boolean);
const quietChildrenAtom = storedAtom(QUIET_CHILDREN_KEY, true, Schema.Boolean);

const accountNamesAtom = Atom.make((get) => {
  const providers = get(environmentPresentations.providersByEnvironmentAtom);
  return deriveProviderEntriesByEnvironment(
    [...get(environmentPresentations.serverConfigsAtom)].map(
      ([id, config]) => [id, providers.get(id) ?? [], config.settings] as const,
    ),
  );
});

/**
 * How a thread's news alerts. `asks` stands for a question in plain text, `hold` for news that its
 * parent may still take care of, and `quiet` for news that never alerts.
 */
export type ThreadAlert = "normal" | "asks" | "hold" | "quiet";

/** With many new threads, or a slow machine, finding out who started one takes a while. */
const LOOKUP_MS = 60_000;
const FINISHED_DELAY_MS = 5_000;
const CHECK_DELAY_MS = 250;
const Finished = Schema.Record(Schema.String, Schema.String);
const NONE_FINISHED: typeof Finished.Type = {};
const finishedAtom = storedAtom(FINISHED_KEY, NONE_FINISHED, Finished);

/** Whether the user snoozed it as it is. A new question or failure ends that. */
const isPutAside = (environmentId: EnvironmentId, thread: OrchestrationV2ThreadShell): boolean => {
  if (!thread.snoozedUntil || isChildrenSnooze(DateTime.formatIso(thread.snoozedUntil)))
    return false;
  return effectiveSnoozed(presentThreadShell(environmentId, thread), {
    now: new Date().toISOString(),
  });
};

/** Puts the answer of `alertOf` into what the coordinator noted about the thread. */
export function applyAlert<
  State extends {
    readonly thread: EnvironmentThreadShell;
    readonly status: string;
    readonly attention: string | null;
    readonly requestId: string | null;
    readonly settled: boolean;
    readonly completedAt: number | null;
  },
>(alert: ThreadAlert, prior: { readonly attention: string | null } | undefined, state: State) {
  const { status, thread } = state;
  // A hold only holds what is new, or it would come again later.
  const isHeld =
    alert === "hold" &&
    (status === "failed" || status === "input") &&
    state.attention !== prior?.attention;
  const settled = state.settled && (alert !== "hold" || hasUnseenPermissionDenial(thread));
  // Also on hold, a turn that was over when this window opened is old.
  const isOld =
    prior === undefined && status === "ready" && thread.latestRun?.status === "completed";
  const completedAt = Date.parse(thread.latestRun?.completedAt ?? "");
  return {
    ...state,
    alert,
    attention: isHeld ? null : state.attention,
    requestId: isHeld ? null : state.requestId,
    settled,
    completedAt: (settled || isOld) && Number.isFinite(completedAt) ? completedAt : null,
  };
}

/** Says that all open children of a parent are done. */
export const finishedChildrenTitle = (count: number, m: MessageResolver): string =>
  m(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} child thread is finished`,
        other: part`${{ count }} child threads are finished`,
      },
    )}`,
  );

/** The user's rules for alerts, on top of upstream's settings. */
export function createThreadAlerts(registry: AtomRegistry.AtomRegistry) {
  const keyOf = (
    environmentId: EnvironmentId,
    thread: { readonly id: EnvironmentThreadShell["id"] },
  ) => scopedThreadKey(scopeThreadRef(environmentId, thread.id));
  const get = registry.get.bind(registry);
  const unknownSince = new Map<string, number>();
  const listeners = new Set<() => void>();
  let soon: ReturnType<typeof setTimeout> | undefined;
  // Not at once: the thread list this follows from may not have reached its other readers yet.
  const lookAgain = () => {
    soon ??= setTimeout(() => {
      soon = undefined;
      for (const listener of listeners) listener();
    });
  };

  let later: ReturnType<typeof setTimeout> | undefined;
  /** What is on hold for a moment is looked at again, also when nothing changes. */
  const lookLater = () => {
    later ??= setTimeout(() => {
      later = undefined;
      lookAgain();
    }, BETWEEN_TURNS_MS);
  };

  /** Whether the user wants to hear of this thread in this window. */
  const allows = (thread: EnvironmentThreadShell): boolean => {
    const threadKey = keyOf(thread.environmentId, thread);
    const { sideChat, parentThreadId } = thread.lineage;
    if (get(threadMutedAtom(threadKey))) return false;
    // A muted thread mutes its side chats, too.
    const owner = sideChat === true && parentThreadId !== null ? { id: parentThreadId } : null;
    if (owner && get(threadMutedAtom(keyOf(thread.environmentId, owner)))) return false;
    const { profile } = useSidebarProfileStore.getState();
    if (profile === "all" || !get(followsProfileAtom)) return true;
    const names = get(accountNamesAtom);
    // Until its account names load, a thread can look like the other profile's.
    return (
      !names.has(thread.environmentId) || resolveThreadSidebarProfile(names, thread) === profile
    );
  };

  const alertOf = (
    environmentId: EnvironmentId,
    thread: OrchestrationV2ThreadShell,
    prior: ThreadAlert | undefined,
  ): ThreadAlert => {
    if (!get(quietChildrenAtom)) return "normal";
    const isSettled = thread.settledOverride === "settled";
    // What was on hold is dealt with now, so it does not alert.
    if ((prior === "hold" || prior === "asks") && (isSettled || isPutAside(environmentId, thread)))
      return prior;
    if (isSettled) return "normal";
    const threadKey = keyOf(environmentId, thread);
    const parentKey = get(threadParentsAtom)[threadKey];
    if (parentKey === undefined && prior !== undefined && mayHaveParent(thread)) {
      // It may be a child.
      const now = Date.now();
      const since = unknownSince.get(threadKey) ?? now;
      unknownSince.set(threadKey, since);
      lookLater();
      if (now - since < LOOKUP_MS) return "hold";
    }
    const isParent = get(familiesAtom).has(threadKey);
    if (!parentKey && !isParent) return "normal";
    const newsFor = get(childHandoffAtom).newsFor(threadKey);
    if (newsFor === "reading") return "hold";
    if (newsFor === "user") return "asks";
    if (newsFor === "parent") return isParent && !parentKey ? "quiet" : "hold";
    const inCharge = parentKey ? parentCharge.isInCharge(get, parentKey) : "no";
    // A failure that nobody takes care of is the user's now.
    if (inCharge === "maybe" && thread.status === "failed") return "normal";
    if (inCharge === "maybe") lookLater();
    return ({ yes: "quiet", maybe: "hold", no: "normal" } as const)[inCharge];
  };

  /** The children that are done, unless one still works or needs somebody. */
  const finishedChildren = ({ children }: ThreadFamily) => {
    const finished: Array<readonly [string, ThreadRunSummary]> = [];
    for (const { ref, row, isOpen, isKnown } of children) {
      if (row !== null && !isOpen) continue;
      if (!isKnown) return [];
      if (row === null) continue;
      const key = scopedThreadKey(ref);
      const status = resolveThreadListStatus(row);
      if (status !== "ready" || get(childHandoffAtom).newsFor(key) !== null) return [];
      // It waits for threads of its own.
      if (get(parentCharge.awaySinceAtom).get(key) === undefined && get(familiesAtom).has(key))
        return [];
      if (row.latestRun?.status === "failed") return [];
      // One without a turn, or that the user stopped, is nothing to wait for.
      if (row.latestRun?.status === "completed") finished.push([key, row.latestRun]);
    }
    return finished;
  };

  /** Tells once that all open children of a sleeping parent are done. They wait for the user. */
  const watchFinished = (alert: (parent: EnvironmentThreadShell, count: number) => boolean) => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const seen = new Map<string, string>();
    const store = (entries: ReadonlyArray<readonly [string, string]>) =>
      writeLocalStorageValue(
        FINISHED_KEY,
        (current: typeof Finished.Type) => {
          const added = Object.fromEntries(entries);
          const kept = Object.entries(current).filter(([key]) => !(key in added));
          return Object.fromEntries([...kept, ...entries].slice(-MAX_ENTRIES));
        },
        NONE_FINISHED,
        Finished,
        { keepRejected: true },
      );
    const newlyFinished = (parentKey: string) => {
      const family = get(familiesAtom).get(parentKey);
      if (!family?.parent || !get(quietChildrenAtom)) return null;
      if (
        parentCharge.isInCharge(get, parentKey) !== "yes" ||
        resolveThreadListStatus(family.parent) !== "ready"
      )
        return null;
      const finished = finishedChildren(family);
      const known = get(finishedAtom);
      return finished.some(
        ([key, { runId, completedAt }]) =>
          known[key] !== runId &&
          seen.get(key) !== runId &&
          (completedAt ?? "") > (known[parseScopedThreadKey(key)?.environmentId ?? ""] ?? "9"),
      )
        ? { parent: family.parent, finished }
        : null;
    };
    const check = () => {
      // What finished before this browser first saw a machine with this feature is old.
      const known = get(finishedAtom);
      const added = get(environmentSummaries.environmentIdsAtom).flatMap((id) => {
        const shell = known[id] === undefined ? get(environmentShell.stateValueAtom(id)) : null;
        if (shell?.status !== "live" || Option.isNone(shell.snapshot)) return [];
        const changes = shell.snapshot.value.threads.map((thread) =>
          DateTime.toEpochMillis(thread.updatedAt),
        );
        return [[id, new Date(Math.max(0, ...changes)).toISOString()] as const];
      });
      if (added.length > 0) store(added);
      for (const parentKey of get(familiesAtom).keys()) {
        const isDue = newlyFinished(parentKey) !== null;
        if (!isDue) {
          clearTimeout(timers.get(parentKey));
          timers.delete(parentKey);
        } else if (!timers.has(parentKey)) {
          timers.set(
            parentKey,
            setTimeout(() => {
              timers.delete(parentKey);
              const news = newlyFinished(parentKey);
              if (news === null) return;
              const runs = news.finished.map(([key, { runId }]) => [key, runId] as const);
              for (const [key, runId] of runs) seen.set(key, runId);
              const isMuted = get(threadMutedAtom(parentKey));
              if (alert(news.parent, runs.length) || isMuted) store(runs);
            }, FINISHED_DELAY_MS),
          );
        }
      }
    };
    // An answer that streams changes the shells many times a second.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const checkSoon = () => {
      pending ??= setTimeout(() => {
        pending = undefined;
        check();
      }, CHECK_DELAY_MS);
    };
    const stops = [familiesAtom, finishedAtom, childHandoffAtom, parentCharge.awaySinceAtom].map(
      (atom) => registry.subscribe<unknown>(atom, checkSoon),
    );
    checkSoon();
    return () => {
      clearTimeout(pending);
      for (const stop of stops) stop();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  };

  return {
    allows,
    alertOf,
    watchFinished,
    /** Calls back when an answer of `alertOf` can have changed. */
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Looks out for changes. Calls back when an answer of `allows` can have changed. */
    start: (onScope: () => void) => {
      const stops = [
        ...[childHandoffAtom, threadParentsAtom, quietChildrenAtom, parentCharge.awaySinceAtom].map(
          (atom) => registry.subscribe<unknown>(atom, lookAgain),
        ),
        ...[mutedThreadsAtom, followsProfileAtom].map((atom) =>
          registry.subscribe<unknown>(atom, onScope),
        ),
        useSidebarProfileStore.subscribe(onScope),
      ];
      return () => {
        clearTimeout(later);
        clearTimeout(soon);
        for (const stop of stops) stop();
      };
    },
  };
}
