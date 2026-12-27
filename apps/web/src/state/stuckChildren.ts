import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentCatalogState,
  enabledEnvironmentIds,
} from "@t3tools/client-runtime/state/connections";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { endsWithPlainQuestion } from "@t3tools/client-runtime/state/plain-question";
import { isAtomCommandOutcomeUnknown, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import {
  cardDetail,
  isCaseIn,
  isStuckMessageId,
  judgeStuckCase,
  MAX_CHILDREN_PER_MESSAGE,
  runCaseId,
  type StuckCase,
  stuckCase,
  stuckMessageId,
  stuckMessageText,
  type StuckReport,
  unreadAnswerRun,
  userWroteAt,
} from "@t3tools/client-runtime/state/stuck-thread";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  isChildrenSnooze,
  isIdleParent,
  sleepsForChildren,
} from "@t3tools/client-runtime/state/thread-tree";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { latestUnheldRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import {
  BETWEEN_TURNS_MS,
  childHandoffAtom,
  type NewsFor,
  type ParentCharge,
} from "./childHandoff";
import { type createThreadFamiliesAtom, type ThreadFamily, threadParentsAtom } from "./threadTree";

/** Whether parents are told about stuck children. */
export const TELL_PARENTS_KEY = "t3code:tell-parents-about-stuck-children:v1";
const SINCE_KEY = "t3code:stuck-children-since:v1";
const HANDLED_KEY = "t3code:stuck-children-handled:v1";
/**
 * By parent: the last turn that a message about a stuck child started, and the id of that message.
 * Or `after:` and the sleep it is to end.
 */
const AUTOMATIC_TURNS_KEY = "t3code:stuck-children-turns:v1";
/** Milliseconds, only for tests of the running app. */
const WAIT_KEY = "t3code:stuck-children-wait:v1";

const Strings = Schema.Record(Schema.String, Schema.String);
type Strings = typeof Strings.Type;
const NONE: Strings = {};
const MAX_ENTRIES = 2_000;

/** The user comes first: the time to answer or repair a child before its parent is told. */
const TELL_AFTER_MS = 2 * 60_000;
const RETRY_MS = 5_000;
/** A parent that could not be told in this many tries while connected won't be. The user is. */
const MAX_TRIES = 12;
const EVALUATE_DELAY_MS = 250;
const MAX_READS = 4;
const MAX_FAILURES = 3;

const keyOf = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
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
const AFTER = "after:";

interface Stuck {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly row: EnvironmentThreadShell;
  readonly case: StuckCase;
}

/**
 * Tells a sleeping parent about children that failed or ask something. Each case is told once: the
 * parent's transcript says what it was told, by any window or device, and the server takes one
 * message for each sleep, so two senders can't both get through.
 */
export function startStuckChildren(
  registry: AtomRegistry.AtomRegistry,
  input: {
    readonly catalogAtom: Atom.Atom<EnvironmentCatalogState>;
    readonly shellStateAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
    readonly familiesAtom: ReturnType<typeof createThreadFamiliesAtom>;
    readonly charge: ParentCharge;
    readonly commands: ReturnType<typeof createThreadTreeCommands>;
    readonly isChanging: (thread: ScopedThreadRef) => boolean;
    readonly canOperate: (environmentId: EnvironmentId) => boolean;
  },
): () => void {
  const { charge, commands, familiesAtom } = input;
  const tellAfter = readLocalStorageValue(WAIT_KEY, TELL_AFTER_MS, Schema.Number);
  const isOn = () => readLocalStorageValue(TELL_PARENTS_KEY, true, Schema.Boolean);
  // Kept between changes, because each child of each parent looks something up.
  const stored = new Map<string, Strings>();
  const read = (key: string): Strings => {
    let value = stored.get(key);
    if (value === undefined) stored.set(key, (value = readLocalStorageValue(key, NONE, Strings)));
    return value;
  };
  const nowIso = () => new Date().toISOString();

  const readShell = (environmentId: EnvironmentId) => {
    const shell = registry.get(input.shellStateAtom(environmentId));
    return shell.status === "live" ? Option.getOrNull(shell.snapshot) : null;
  };

  /** The newest change each machine had when this browser first saw it with this feature. */
  const readSince = (): Strings => {
    const since = read(SINCE_KEY);
    const added = [...enabledEnvironmentIds(registry.get(input.catalogAtom))].flatMap((id) => {
      const shell = since[id] === undefined ? readShell(id) : null;
      if (!shell) return [];
      const newest = Math.max(
        0,
        ...shell.threads.map((thread) => DateTime.toEpochMillis(thread.updatedAt)),
      );
      return [[id, new Date(newest).toISOString()]];
    });
    if (added.length === 0) return since;
    put(SINCE_KEY, Object.fromEntries(added));
    return read(SINCE_KEY);
  };
  const isPast = (environmentId: string, at: string, since: Strings) =>
    since[environmentId] === undefined || Date.parse(at) <= Date.parse(since[environmentId]);

  // The end of each finished child's answer, or null when it asks nothing.
  const answers = new Map<string, string | null>();
  const reading = new Set<string>();
  const readRecords = (ref: ScopedThreadRef, fields?: ReadonlyArray<"messages" | "runs">) =>
    runAtomCommand(
      registry,
      commands.readRecords,
      {
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId, ...(fields ? { fields } : {}) },
      },
      { reportFailure: false },
    );
  const answerKey = (childKey: string, runId: string) => `${childKey} ${runId}`;
  const failures = new Map<string, number>();
  const readAnswer = (ref: ScopedThreadRef, runId: string) => {
    const key = answerKey(scopedThreadKey(ref), runId);
    // For the first moments after a start, a parent counts as "reading" with its answer here, too.
    if (answers.has(key) || reading.has(key) || reading.size >= MAX_READS) return;
    if (readShell(ref.environmentId) === null) return;
    reading.add(key);
    void readRecords(ref, ["messages"]).then((result) => {
      reading.delete(key);
      if (result._tag === "Success") {
        const text = result.value.messages.findLast(
          (message) => message.role === "assistant" && message.runId === runId,
        )?.text;
        answers.set(key, endsWithPlainQuestion(text) ? (text ?? null) : null);
      } else if (readShell(ref.environmentId) !== null) {
        const count = (failures.get(key) ?? 0) + 1;
        failures.set(key, count);
        if (count >= MAX_FAILURES) answers.set(key, null);
      }
      evaluateSoon();
    });
  };

  const caseOf = (row: EnvironmentThreadShell): StuckCase | null => {
    const key = keyOf(row);
    return stuckCase(row, {
      now: nowIso(),
      endsWithQuestion: (runId) =>
        answers.get(answerKey(key, runId)) != null || read(HANDLED_KEY)[key] === runCaseId(runId),
    });
  };
  const stuckIn = (family: ThreadFamily): ReadonlyArray<Stuck> =>
    family.children.flatMap(({ ref, row, isOpen, isKnown }) => {
      const found = row !== null && isOpen && isKnown ? caseOf(row) : null;
      return found === null ? [] : [{ key: scopedThreadKey(ref), ref, row: row!, case: found }];
    });

  const isInCharge = (parentKey: string) =>
    charge.isInCharge(registry.get.bind(registry), parentKey);

  const seenAt = new Map<string, number>();
  const seenKey = (stuck: Pick<Stuck, "key" | "case">) => `${stuck.key} ${stuck.case.id}`;

  const isUnread = (childKey: string, row: EnvironmentThreadShell): boolean => {
    const runId = unreadAnswerRun(row);
    return (
      runId !== null &&
      !answers.has(answerKey(childKey, runId)) &&
      !isPast(row.environmentId, row.latestRun?.completedAt ?? "", read(SINCE_KEY))
    );
  };
  const newsOfChild = (childKey: string, parentKey: string): NewsFor => {
    const family = registry.get(familiesAtom).get(parentKey);
    const child = family?.children.find(({ ref }) => scopedThreadKey(ref) === childKey);
    if (!family || !child?.row || !child.isOpen) return null;
    const inCharge = isOn() && isInCharge(parentKey) !== "no";
    const found = caseOf(child.row);
    if (found === null) return inCharge && isUnread(childKey, child.row) ? "reading" : null;
    const isHandled = read(HANDLED_KEY)[childKey] === found.id;
    // A question in plain text is a finished turn, unless the parent could not answer it.
    const elsewhere = found.kind === "text" && !isHandled ? null : "user";
    if (!inCharge || isPast(child.row.environmentId, found.at, read(SINCE_KEY))) return elsewhere;
    // What the parent was told is read once its turn is over. From then on it is the user's.
    return isHandled ? "user" : "parent";
  };
  /** An automatic turn is news only when it ends with a question about none of its children. */
  const newsOfTurn = (parentKey: string): NewsFor => {
    const family = registry.get(familiesAtom).get(parentKey);
    const runId = family?.parent ? unreadAnswerRun(family.parent) : null;
    const turn = read(AUTOMATIC_TURNS_KEY)[parentKey];
    if (runId === null || !turn) return null;
    const isNext =
      turn.startsWith(AFTER) &&
      (family!.parent!.latestRun?.requestedAt ?? "") > turn.slice(AFTER.length);
    if (isNext) return "reading";
    // Older builds kept a time between the two.
    const [turnId, ...rest] = turn.split(" ");
    const messageId = rest.at(-1) ?? "";
    if (turnId !== runId) return null;
    // The user had its question before, maybe in an earlier session.
    if (read(HANDLED_KEY)[parentKey] === runCaseId(runId)) return "user";
    const inCharge = isInCharge(parentKey);
    if (inCharge === "no") return null;
    // It may still stay awake, and then its answer is for the user.
    if (inCharge === "maybe") return "reading";
    // The children it could not help alert for themselves.
    const isUnsolved = stuckIn(family!).some((entry) =>
      isCaseIn(messageId, { childKey: entry.key, caseId: entry.case.id }),
    );
    if (isUnsolved) return "parent";
    if (isUnread(parentKey, family!.parent!)) return "reading";
    return answers.get(answerKey(parentKey, runId)) != null ? "user" : "parent";
  };
  const newsFor = (threadKey: string): NewsFor => {
    const parentKey = registry.get(threadParentsAtom)[threadKey];
    return (parentKey ? newsOfChild(threadKey, parentKey) : null) ?? newsOfTurn(threadKey);
  };

  /** The children to tell a parent about now or later. Null when it can't be told. */
  const planFor = (family: ThreadFamily, since: Strings) => {
    const { parent } = family;
    if (
      !isOn() ||
      parent === null ||
      parent.snoozedAt === null ||
      !isChildrenSnooze(parent.snoozedUntil) ||
      readShell(parent.environmentId) === null ||
      !input.canOperate(parent.environmentId) ||
      input.isChanging(scopeThreadRef(parent.environmentId, parent.id)) ||
      !isIdleParent(parent, nowIso())
    )
      return null;
    const handled = read(HANDLED_KEY);
    const stuck = stuckIn(family).filter(
      (entry) =>
        handled[entry.key] !== entry.case.id &&
        !isPast(entry.ref.environmentId, entry.case.at, since),
    );
    return stuck.length === 0 ? null : { parent, snoozedAt: parent.snoozedAt, stuck };
  };

  /** Its parent was told, or won't be. */
  const handOver = (stuck: ReadonlyArray<Pick<Stuck, "key" | "case">>) => {
    if (stuck.length > 0)
      put(HANDLED_KEY, Object.fromEntries(stuck.map((entry) => [entry.key, entry.case.id])));
  };

  type Runs = Parameters<typeof judgeStuckCase>[0];
  const judge = async (stuck: Stuck, runs: Runs, parentUserWroteAt: number) => {
    const about = { childKey: stuck.key, caseId: stuck.case.id };
    const verdict = judgeStuckCase(runs, about, parentUserWroteAt);
    if (verdict !== "exhausted") return verdict;
    const child = await readRecords(stuck.ref, ["messages"]);
    return child._tag === "Failure"
      ? null
      : judgeStuckCase(runs, about, Math.max(parentUserWroteAt, userWroteAt(child.value.messages)));
  };

  /** What to say about a child, or null when its own server no longer has it as stuck. */
  const reportOf = async ({ ref, row, case: found, key }: Stuck): Promise<StuckReport | null> => {
    const report = { ref, title: row.title, kind: found.kind };
    const child = await readRecords(ref, found.kind === "card" ? undefined : ["runs"]);
    if (child._tag === "Failure") return null;
    const { thread, runs } = child.value;
    if (thread.archivedAt !== null || thread.settledOverride === "settled") return null;
    if (found.kind === "card") {
      const card = derivePendingThreadRequests(child.value).userInputs.find(
        ({ requestId }) => `card:${requestId}` === found.id,
      );
      return card ? { ...report, detail: cardDetail(card) } : null;
    }
    const { runId } = row.latestRun!;
    if (latestUnheldRun(runs)?.id !== runId) return null;
    return {
      ...report,
      detail:
        found.kind === "failed"
          ? (row.source.lastError ?? "")
          : (answers.get(answerKey(key, runId)) ?? ""),
    };
  };

  const running = new Set<string>();
  /** Tries to end one sleep of a parent with a message. */
  const tries = new Map<string, { sleep: string; count: number; nextAt: number }>();

  const tell = async (parentKey: string): Promise<void> => {
    const readPlan = () => {
      const family = registry.get(familiesAtom).get(parentKey);
      return family ? planFor(family, readSince()) : null;
    };
    const plan = readPlan();
    if (plan === null) return;
    const { environmentId, id: threadId } = plan.parent;
    const parentRef = scopeThreadRef(environmentId, threadId);
    // Asked for together, the server would also cut the turns down to the latest ones.
    const [turns, chat] = await Promise.all([
      readRecords(parentRef, ["runs"]),
      readRecords(parentRef, ["messages"]),
    ]);
    if (turns._tag === "Failure" || chat._tag === "Failure") return;
    const { thread, runs } = turns.value;
    const wroteAt = userWroteAt(chat.value.messages);
    // Somebody else woke it, or put it to sleep again.
    if (
      thread.snoozedAt == null ||
      thread.snoozedUntil == null ||
      DateTime.formatIso(thread.snoozedAt) !== plan.snoozedAt ||
      !isChildrenSnooze(DateTime.formatIso(thread.snoozedUntil))
    )
      return;
    const verdicts = await Promise.all(plan.stuck.map((entry) => judge(entry, runs, wroteAt)));
    handOver(plan.stuck.filter((_, at) => verdicts[at] === "told" || verdicts[at] === "exhausted"));
    const untold = plan.stuck
      .filter((_, at) => verdicts[at] === "untold")
      .slice(0, MAX_CHILDREN_PER_MESSAGE);
    if (untold.length === 0) return;
    const reports = await Promise.all(untold.map(reportOf));
    const current = readPlan();
    if (current === null || current.snoozedAt !== plan.snoozedAt) return;
    const stillStuck = new Set(current.stuck.map(seenKey));
    const told = untold.flatMap((entry, at) => {
      const report = reports[at];
      return report && stillStuck.has(seenKey(entry)) ? [{ entry, report }] : [];
    });
    if (told.length === 0) return;
    // Known before the turn is, which can be over in an instant.
    put(AUTOMATIC_TURNS_KEY, { [parentKey]: `${AFTER}${plan.snoozedAt}` });
    const sent = await runAtomCommand(
      registry,
      commands.continue,
      {
        environmentId,
        input: {
          thread,
          snoozedAt: plan.snoozedAt,
          messageId: stuckMessageId(
            threadId,
            plan.snoozedAt,
            told.map(({ entry }) => ({ childKey: entry.key, caseId: entry.case.id })),
          ),
          text: stuckMessageText(
            environmentId,
            told.map(({ report }) => report),
          ),
        },
      },
      { reportFailure: false },
    );
    // A lost answer is asked for again under the same id. Success can also mean that another window
    // was first, with other children. So what the parent was told is read when it sleeps again.
    if (sent._tag === "Failure" && !isAtomCommandOutcomeUnknown(sent))
      handOver(told.map(({ entry }) => entry));
  };

  /** Finds the turn that a message started, or finds out that there is none. */
  const findTurn = (parentKey: string, parent: EnvironmentThreadShell) => {
    const turn = read(AUTOMATIC_TURNS_KEY)[parentKey];
    if (!turn?.startsWith(AFTER) || parent.snoozedAt === turn.slice(AFTER.length)) return;
    const key = `${parentKey} ${turn}`;
    if (reading.has(key)) return;
    reading.add(key);
    void readRecords(scopeThreadRef(parent.environmentId, parent.id), ["runs"]).then((result) => {
      reading.delete(key);
      const count = (failures.get(key) ?? 0) + 1;
      failures.set(key, count);
      if (result._tag === "Failure" && count < MAX_FAILURES) return evaluateSoon();
      const runs =
        result._tag === "Success"
          ? result.value.runs.toSorted((left, right) => left.ordinal - right.ordinal)
          : [];
      const isStuckTurn = (run: (typeof runs)[number]) => isStuckMessageId(run.userMessageId);
      const found = runs.findLast(
        (run) => isStuckTurn(run) && DateTime.formatIso(run.requestedAt) > turn.slice(AFTER.length),
      );
      put(AUTOMATIC_TURNS_KEY, {
        [parentKey]: found ? `${found.id} ${found.userMessageId}` : "",
      });
    });
  };

  let published = "";
  /** The alerts look again when an answer changed. */
  const publish = () => {
    const news: Array<string> = [];
    for (const [parentKey, family] of registry.get(familiesAtom)) {
      const open = family.children.flatMap(({ ref, isOpen }) =>
        isOpen ? [scopedThreadKey(ref)] : [],
      );
      for (const key of new Set([parentKey, ...open])) news.push(`${key} ${newsFor(key)}`);
    }
    const next = news.join();
    if (next === published) return;
    published = next;
    registry.set(childHandoffAtom, { newsFor });
  };

  // At once: threads can show before the first look at them, and old news must not seem new later.
  registry.set(childHandoffAtom, { newsFor });

  let wakeUp: ReturnType<typeof setTimeout> | undefined;
  const evaluate = () => {
    const now = Date.now();
    const since = readSince();
    const families = registry.get(familiesAtom);
    const stillSeen = new Set<string>();
    let next = Number.POSITIVE_INFINITY;
    for (const [parentKey, family] of families) {
      const { parent, children } = family;
      if (parent === null || children.length === 0) continue;
      const away = registry.get(charge.awaySinceAtom).get(parentKey);
      if (away !== undefined && now - away < BETWEEN_TURNS_MS)
        next = Math.min(next, away + BETWEEN_TURNS_MS);
      if (!running.has(parentKey) && readShell(parent.environmentId) !== null)
        findTurn(parentKey, parent);
      const inCharge = isOn() && isInCharge(parentKey) !== "no";
      const turn = unreadAnswerRun(parent);
      const turnNews = turn === null ? null : newsOfTurn(parentKey);
      if (turn !== null && turnNews === "reading")
        readAnswer(scopeThreadRef(parent.environmentId, parent.id), turn);
      // One that has a parent itself is told to that one first.
      if (
        turn !== null &&
        turnNews === "user" &&
        !registry.get(threadParentsAtom)[parentKey] &&
        read(HANDLED_KEY)[parentKey] !== runCaseId(turn)
      )
        put(HANDLED_KEY, { [parentKey]: runCaseId(turn) });
      for (const { ref, row, isOpen, isKnown } of children) {
        if (!inCharge || row === null || !isOpen || !isKnown) continue;
        const runId = unreadAnswerRun(row);
        if (runId !== null && isUnread(scopedThreadKey(ref), row)) readAnswer(ref, runId);
      }
      const stuck = stuckIn(family);
      for (const entry of stuck) {
        const key = seenKey(entry);
        stillSeen.add(key);
        if (!seenAt.has(key)) seenAt.set(key, now);
      }
      if (stuck.length === 0 || readShell(parent.environmentId) === null) continue;
      const open = stuck.filter(
        (entry) =>
          read(HANDLED_KEY)[entry.key] !== entry.case.id &&
          !isPast(entry.ref.environmentId, entry.case.at, since),
      );
      // The user has it now, and a parent that sleeps again later is not told as well.
      if (!inCharge) handOver(open.filter((entry) => entry.case.kind !== "text"));
      if (!isOn() || open.length === 0 || !sleepsForChildren(parent) || running.has(parentKey))
        continue;
      const sleep = parent.snoozedAt ?? "";
      const last = tries.get(parentKey);
      const { count, nextAt } = last?.sleep === sleep ? last : { count: 0, nextAt: 0 };
      if (count >= MAX_TRIES) {
        handOver(open);
        continue;
      }
      const due = Math.max(
        Math.min(...open.map((entry) => seenAt.get(seenKey(entry)) ?? now)) + tellAfter,
        nextAt,
      );
      if (due > now) {
        next = Math.min(next, due);
        continue;
      }
      running.add(parentKey);
      tries.set(parentKey, { sleep, count: count + 1, nextAt: now + RETRY_MS });
      void tell(parentKey)
        .catch((error: unknown) =>
          console.error("[STUCK CHILDREN] Could not tell a parent.", error),
        )
        .finally(() => {
          running.delete(parentKey);
          evaluateSoon();
        });
    }
    for (const key of seenAt.keys()) if (!stillSeen.has(key)) seenAt.delete(key);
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
  const onStored = (key: string) => () => {
    stored.delete(key);
    evaluateSoon();
  };
  const stops = [
    ...[SINCE_KEY, HANDLED_KEY, AUTOMATIC_TURNS_KEY, TELL_PARENTS_KEY].map((key) =>
      subscribeLocalStorageKey(key, onStored(key)),
    ),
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
