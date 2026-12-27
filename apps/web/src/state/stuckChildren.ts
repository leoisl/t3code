import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { runCaseId, unreadAnswerRun } from "@t3tools/client-runtime/state/stuck-thread";
import { sleepsForChildren } from "@t3tools/client-runtime/state/thread-tree";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { readLocalStorageValue, subscribeLocalStorageKey } from "../hooks/useLocalStorage";
import { BETWEEN_TURNS_MS, childHandoffAtom, type ParentCharge } from "./childHandoff";
import type { AnswerReader } from "./plainQuestions";
import { findStuckTurn, tellParent } from "./stuckChildrenActions";
import {
  caseKey,
  childrenToTell,
  isUnread,
  type Knowledge,
  newsFor,
  newsOfTurn,
  stuckIn,
  withoutHandled,
} from "./stuckChildrenPlan";
import {
  automaticTurn,
  handOver,
  noteAsked,
  noteSince,
  noteTurn,
  openStuckChildrenStore,
} from "./stuckChildrenStore";
import {
  type createThreadFamiliesAtom,
  type Dependencies,
  firstSights,
  liveSnapshot,
  type ThreadFamily,
  threadParentsAtom,
} from "./threadTree";

/** Whether parents are told about stuck children. */
export const TELL_PARENTS_KEY = "t3code:tell-parents-about-stuck-children:v1";
/** Milliseconds, only for tests of the running app. */
const WAIT_KEY = "t3code:stuck-children-wait:v1";

/** The user comes first: the time to answer or repair a child before its parent is told. */
const TELL_AFTER_MS = 2 * 60_000;
const RETRY_MS = 5_000;
/** A parent that could not be told in this many tries while connected won't be. The user is. */
const MAX_TRIES = 12;
const EVALUATE_DELAY_MS = 250;
/** More than others may start at once, so that the news of children is not last in line. */
const MAX_READS = 7;
const MAX_FAILURES = 3;

interface Input extends Dependencies {
  readonly familiesAtom: ReturnType<typeof createThreadFamiliesAtom>;
  readonly charge: ParentCharge;
  readonly commands: ReturnType<typeof createThreadTreeCommands>;
  readonly answers: AnswerReader;
  readonly isChanging: (thread: ScopedThreadRef) => boolean;
  readonly canOperate: (environmentId: EnvironmentId) => boolean;
}

/**
 * Tells a sleeping parent about children that failed or ask something. Each case is told once: the
 * parent's transcript says what it was told, by any window or device, and the server takes one
 * message for each sleep, so two senders can't both get through.
 */
export function startStuckChildren(registry: AtomRegistry.AtomRegistry, input: Input): () => void {
  const { answers, charge, commands, familiesAtom } = input;
  const tools = { registry, commands };
  const tellAfter = readLocalStorageValue(WAIT_KEY, TELL_AFTER_MS, Schema.Number);
  const isLive = (environmentId: EnvironmentId) =>
    liveSnapshot(registry.get(input.shellStateAtom(environmentId))) !== null;
  const canAct = (thread: ScopedThreadRef) =>
    isLive(thread.environmentId) &&
    input.canOperate(thread.environmentId) &&
    !input.isChanging(thread);

  const store = openStuckChildrenStore(evaluateSoon);
  const noteNewMachines = () => {
    const added = firstSights(registry, input, store.since(), (thread) => thread.updatedAt);
    if (Object.keys(added).length > 0) noteSince(added);
  };
  const look = (): Knowledge => ({
    now: new Date().toISOString(),
    isOn: readLocalStorageValue(TELL_PARENTS_KEY, true, Schema.Boolean),
    families: registry.get(familiesAtom),
    parents: registry.get(threadParentsAtom),
    since: store.since(),
    handled: store.handled(),
    turns: store.turns(),
    asks: answers.asks,
    chargeOf: (parentKey) => charge.isInCharge(registry.get.bind(registry), parentKey),
  });

  /** Finds the turn that a message started, or finds out that there is none. */
  const finding = new Map<string, { isRunning: boolean; failures: number }>();
  const findTurn = async (parentKey: string, parent: EnvironmentThreadShell) => {
    const turn = automaticTurn(store.turns(), parentKey);
    if (turn === null || !("after" in turn) || parent.snoozedAt === turn.after) return;
    const key = `${parentKey} ${turn.after}`;
    const { isRunning, failures } = finding.get(key) ?? { isRunning: false, failures: 0 };
    if (isRunning) return;
    finding.set(key, { isRunning: true, failures });
    const run = await findStuckTurn(tools, parent, turn.after);
    finding.set(key, { isRunning: false, failures: failures + 1 });
    if (run === null && failures + 1 < MAX_FAILURES) return evaluateSoon();
    noteTurn(parentKey, run ?? undefined);
  };

  /** Reads what the parent and its children said last, as far as it matters who hears of it. */
  const readAnswers = (known: Knowledge, parentKey: string, family: ThreadFamily) => {
    const parent = family.parent!;
    const turn = unreadAnswerRun(parent);
    const turnNews = turn === null ? null : newsOfTurn(known, parentKey);
    if (turn !== null && turnNews === "reading")
      answers.read(scopeThreadRef(parent.environmentId, parent.id), turn, MAX_READS);
    // One that has a parent itself is told to that one first.
    if (
      turn !== null &&
      turnNews === "user" &&
      !known.parents[parentKey] &&
      known.handled[parentKey] !== runCaseId(turn)
    )
      noteAsked(parentKey, turn);
    if (!known.isOn || known.chargeOf(parentKey) === "no") return;
    for (const { ref, row, isOpen, isKnown } of family.children) {
      if (row === null || !isOpen || !isKnown) continue;
      const runId = unreadAnswerRun(row);
      if (runId !== null && isUnread(known, scopedThreadKey(ref), row))
        answers.read(ref, runId, MAX_READS);
    }
  };

  /** By child: its case, and since when it is seen here. */
  const seen = new Map<string, { readonly caseId: string; readonly at: number }>();
  const noteSeen = (known: Knowledge, family: ThreadFamily) => {
    const cases = new Map(stuckIn(known, family).map((entry) => [entry.key, entry.case.id]));
    for (const { ref, isKnown } of family.children) {
      const key = scopedThreadKey(ref);
      const caseId = cases.get(key);
      // While its machine is away, nobody can say that it is over.
      if (!isKnown || seen.get(key)?.caseId === caseId) continue;
      if (caseId === undefined) seen.delete(key);
      else seen.set(key, { caseId, at: Date.now() });
    }
  };
  const running = new Set<string>();
  /** By parent: how often it was tried to tell it about the same children in one sleep. */
  const tries = new Map<string, { about: string; count: number; nextAt: number }>();
  /** Tells a parent about its stuck children when it is time. Returns when to look again. */
  const tellWhenDue = (known: Knowledge, parentKey: string, family: ThreadFamily): number => {
    const parent = family.parent!;
    const stuck = stuckIn(known, family);
    if (stuck.length === 0 || !isLive(parent.environmentId)) return Number.POSITIVE_INFINITY;
    const open = withoutHandled(known, stuck);
    // The user has it now, and a parent that sleeps again later is not told as well.
    if (!known.isOn || known.chargeOf(parentKey) === "no")
      handOver(open.filter((entry) => entry.case.kind !== "text"));
    if (!known.isOn || open.length === 0 || !sleepsForChildren(parent) || running.has(parentKey))
      return Number.POSITIVE_INFINITY;
    const now = Date.now();
    const about = [parent.snoozedAt, ...open.map(caseKey)].join();
    const last = tries.get(parentKey);
    const { count, nextAt } = last?.about === about ? last : { count: 0, nextAt: 0 };
    if (count >= MAX_TRIES) {
      handOver(open);
      return Number.POSITIVE_INFINITY;
    }
    const firstSeenAt = Math.min(...open.map((entry) => seen.get(entry.key)?.at ?? now));
    const due = Math.max(firstSeenAt + tellAfter, nextAt);
    if (due > now) return due;
    running.add(parentKey);
    tries.set(parentKey, { about, count: count + 1, nextAt: now + RETRY_MS });
    void tellParent(tools, parentKey, () => {
      noteNewMachines();
      return childrenToTell(look(), parentKey, canAct);
    })
      .catch((error: unknown) => console.error("[STUCK CHILDREN] Could not tell a parent.", error))
      .finally(() => {
        running.delete(parentKey);
        evaluateSoon();
      });
    return Number.POSITIVE_INFINITY;
  };

  let published = "";
  /** The alerts look again when an answer changed. */
  const publish = () => {
    const known = look();
    const news: Array<string> = [];
    for (const [parentKey, family] of known.families) {
      const open = family.children.flatMap(({ ref, isOpen }) =>
        isOpen ? [scopedThreadKey(ref)] : [],
      );
      for (const key of new Set([parentKey, ...open])) news.push(`${key} ${newsFor(known, key)}`);
    }
    const next = news.join();
    if (next === published) return;
    published = next;
    registry.set(childHandoffAtom, { newsFor: (key) => newsFor(look(), key) });
  };

  // At once: threads can show before the first look at them, and old news must not seem new later.
  registry.set(childHandoffAtom, { newsFor: (key) => newsFor(look(), key) });

  let wakeUp: ReturnType<typeof setTimeout> | undefined;
  const evaluate = () => {
    const now = Date.now();
    noteNewMachines();
    let next = Number.POSITIVE_INFINITY;
    for (const [parentKey, family] of registry.get(familiesAtom)) {
      const { parent, children } = family;
      if (parent === null || children.length === 0) continue;
      const away = registry.get(charge.awaySinceAtom).get(parentKey);
      if (away !== undefined && now - away < BETWEEN_TURNS_MS)
        next = Math.min(next, away + BETWEEN_TURNS_MS);
      if (!running.has(parentKey) && isLive(parent.environmentId)) void findTurn(parentKey, parent);
      const known = look();
      readAnswers(known, parentKey, family);
      noteSeen(known, family);
      next = Math.min(next, tellWhenDue(known, parentKey, family));
    }
    clearTimeout(wakeUp);
    if (Number.isFinite(next)) wakeUp = setTimeout(evaluate, Math.max(0, next - now));
    publish();
  };

  // A turn changes the shells many times a second.
  let pending: ReturnType<typeof setTimeout> | undefined;
  function evaluateSoon() {
    pending ??= setTimeout(() => {
      pending = undefined;
      evaluate();
    }, EVALUATE_DELAY_MS);
  }
  const stops = [
    store.close,
    answers.subscribe(evaluateSoon),
    subscribeLocalStorageKey(TELL_PARENTS_KEY, evaluateSoon),
    registry.subscribe(familiesAtom, evaluateSoon, { immediate: true }),
    registry.subscribe(charge.awaySinceAtom, evaluateSoon),
    // A machine without child threads counts from now on, too.
    registry.subscribe(
      Atom.make((get) =>
        [...enabledEnvironmentIds(get(input.catalogAtom))].map(
          (id) => get(input.shellStateAtom(id)).status,
        ),
      ),
      evaluateSoon,
    ),
  ];
  return () => {
    for (const stop of stops) stop();
    clearTimeout(pending);
    clearTimeout(wakeUp);
  };
}
