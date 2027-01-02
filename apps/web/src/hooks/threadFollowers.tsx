import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { isIndefiniteSnooze } from "@t3tools/client-runtime/state/thread-settled";
import {
  canFollow,
  isIdleParent,
  nearestAbove,
  type ThreadParents,
  threadsThatFollow,
  type TreeAction,
} from "@t3tools/client-runtime/state/thread-tree";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { getMessages, type M, msg, part, plural } from "gt-react";

import type { SnoozeChoice } from "../components/customSnoozeDialogStore";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { readArchivedThreadShell, readArchivedThreadShells } from "../lib/archivedThreadsState";
import { threadKeyOf } from "../lib/threadKey";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell, readThreadShells } from "../state/entities";
import { threadParentsAtom } from "../state/threadTree";
import { showThreadUndoNotice } from "./showThreadUndoNotice";

type Wait = SnoozeChoice["wait"];
export type ShowUndo = typeof showThreadUndoNotice;
type UndoOptions = Parameters<ShowUndo>[0];

interface Choice {
  /** What the user picked together. The caller acts on each, and each takes along what is below it. */
  readonly batch?: ReadonlySet<string> | undefined;
  /** A thread that a snooze waits for stays awake, with all below it. */
  readonly wait?: Wait;
}

const nowIso = () => new Date().toISOString();

/** What the threads below a sleeping one wait for: a time ends by itself, but nothing else does. */
export const waitForParent = (parent: ScopedThreadRef, snoozedUntil: string): Wait =>
  isIndefiniteSnooze(snoozedUntil)
    ? {
        blocker: parent,
        blockerTitleSnapshot: readThreadShell(parent)?.title ?? "",
        wakesWithBlocker: true,
      }
    : undefined;

/** The same for a thread below another one that the user picked with it. */
export function waitForPicked(
  target: ScopedThreadRef,
  snoozedUntil: string,
  batch: Choice["batch"],
): Wait {
  const thread = readThreadShell(target);
  if (!batch || !thread) return undefined;
  const parents = appAtomRegistry.get(threadParentsAtom);
  const above = nearestAbove(thread, batch, { threads: readThreadShells(), parents });
  const parent = above === undefined ? null : parseScopedThreadKey(above);
  const row = parent && readThreadShell(parent);
  // One that has to stay awake would wake it at once.
  return row && canFollow("snooze", row, nowIso())
    ? waitForParent(parent, snoozedUntil)
    : undefined;
}

/** The archived threads of each machine that has one which an agent started. */
function readArchivedChildren(parents: ThreadParents): ReadonlyArray<EnvironmentThreadShell> {
  const environmentIds = new Set(
    Object.entries(parents).flatMap(([child, parent]) =>
      parent === null ? [] : (parseScopedThreadKey(child)?.environmentId ?? []),
    ),
  );
  return [...environmentIds].flatMap(readArchivedThreadShells);
}

/** The threads that go along with an action on the one whose agent started them, as they are now. */
function readFollowers(
  action: TreeAction,
  target: ScopedThreadRef,
  { batch, wait }: Choice = {},
): ReadonlyArray<EnvironmentThreadShell> {
  const parents = appAtomRegistry.get(threadParentsAtom);
  if (!Object.values(parents).includes(scopedThreadKey(target))) return [];
  const isRestore = action === "restore";
  const thread = isRestore ? readArchivedThreadShell(target) : readThreadShell(target);
  if (!thread) return [];
  const except = new Set(batch);
  if (typeof wait === "object") except.add(scopedThreadKey(wait.blocker));
  return threadsThatFollow(action, thread, {
    threads: isRestore ? readArchivedChildren(parents) : readThreadShells(),
    parents,
    except,
    now: nowIso(),
  });
}

/** The keys of those that go along, without the ones that have to stay as things are now. */
export const followingKeys = (
  action: TreeAction,
  target: ScopedThreadRef,
  choice?: Choice,
): ReadonlyArray<string> =>
  readFollowers(action, target, choice)
    .filter((thread) => canFollow(action, thread, nowIso()))
    .map(threadKeyOf);

/**
 * What leaves the list when the user parks what they picked, and where one of these, `target`, goes on
 * from: the open thread, if that goes along with it.
 */
export function planParking(
  action: TreeAction,
  target: ScopedThreadRef,
  openKey: string | null,
  choice: Choice,
) {
  const isOpenAlong = openKey !== null && followingKeys(action, target, choice).includes(openKey);
  const left = (isOpenAlong && parseScopedThreadKey(openKey)) || target;
  const leftKey = scopedThreadKey(left);
  const picked = choice.batch ?? [scopedThreadKey(target)];
  const parked = () =>
    [...picked].flatMap((key) => {
      const thread = parseScopedThreadKey(key);
      return [key, ...(thread ? followingKeys(action, thread, choice) : [])];
    });
  // Only matters to the open thread, and takes long for many.
  return { left, leftKey, parkedKeys: new Set(leftKey === openKey ? parked() : []) };
}

/** What the question before an archive adds when others go along. */
export function archiveNote(target: ScopedThreadRef, m: M): ReadonlyArray<string> {
  const count = followingKeys("archive", target).length;
  if (count === 0) return [];
  return [
    m(
      msg`${plural(
        { count },
        {
          one: part`This also archives ${{ count }} child thread.`,
          other: part`This also archives ${{ count }} child threads.`,
        },
      )}`,
    ),
  ];
}

interface Stayed {
  readonly thread: EnvironmentThreadShell;
  readonly error: unknown;
}

const MAX_NAMED = 3;

async function nameThoseThatStay(stayed: ReadonlyArray<Stayed>) {
  const m = await getMessages();
  const count = stayed.length;
  const lines = stayed.slice(0, MAX_NAMED).map(({ thread, error }) => {
    const reason = thrownErrorMessage(error, m) ?? String(error);
    // The server calls a thread by its id.
    const name = `Thread ${thread.id}`;
    return reason.includes(name)
      ? reason.replace(name, () => thread.title)
      : `${thread.title}: ${reason}`;
  });
  if (count > MAX_NAMED) lines.push("…");
  toastManager.add(
    stackedThreadToast({
      type: "warning",
      title: m(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} child thread stayed as it was`,
            other: part`${{ count }} child threads stayed as they were`,
          },
        )}`,
      ),
      description: <span className="whitespace-pre-line">{lines.join("\n")}</span>,
    }),
  );
}

async function undoNow({ claim, failureTitle, undo }: UndoOptions) {
  if (!claim.isCurrent()) return;
  const result = await undo();
  claim.finish();
  if (result._tag === "Success") return;
  if (result._tag === "Failure" && isAtomCommandInterrupted(result)) return;
  const m = await getMessages();
  const error =
    result._tag === "Refused" ? new Error(result.message) : squashAtomCommandFailure(result);
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(failureTitle),
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

/**
 * The Undo of one action on several threads. It also takes back what is still under way when the user
 * presses it. Otherwise a parent would hear that children are done which were settled with it.
 */
function createSharedUndo() {
  const shown: Array<UndoOptions> = [];
  let isTakenBack = false;
  return {
    show: (options: UndoOptions) => {
      if (isTakenBack) return void undoNow(options);
      shown.push(options);
      showThreadUndoNotice({
        ...options,
        undo: () => {
          isTakenBack = true;
          return options.undo();
        },
      });
    },
    takeBack: () => {
      isTakenBack = true;
      for (const options of shown) void undoNow(options);
    },
  };
}

/**
 * Acts on a thread and on those that go along with it. A tree leaves the list in one piece: all go at
 * once, and come back if the server refuses the thread itself. If that is likely, or when they return
 * to the list, the others wait for its answer. `act` gets the Undo to show when it is not alone.
 */
export async function withFollowers<Result extends AtomCommandResult<unknown, unknown>>(
  action: TreeAction,
  target: ScopedThreadRef,
  act: (thread: ScopedThreadRef, showUndo: ShowUndo | undefined) => Promise<Result>,
  choice?: Choice,
): Promise<Result> {
  const followers = readFollowers(action, target, choice);
  if (followers.length === 0) return act(target, undefined);
  const thread = readThreadShell(target);
  const isLeaving = action === "snooze" || action === "settle" || action === "archive";
  const isAtOnce = isLeaving && thread !== null && isIdleParent(thread, nowIso());
  const undo = createSharedUndo();
  let isDone = false;
  const acting = act(target, (options) => {
    isDone = true;
    undo.show(options);
  });
  // An archive can succeed and then fail to open the next page.
  const isRefused = async () => (await acting)._tag === "Failure" && !isDone;
  if (!isAtOnce && (await isRefused())) return acting;
  const following = Promise.all(
    followers.map(({ environmentId, id }) => act(scopeThreadRef(environmentId, id), undo.show)),
  );
  const finish = async () => {
    if (await isRefused()) return undo.takeBack();
    const results = await following;
    const stayed = followers.flatMap((follower, index) => {
      const result = results[index]!;
      return result._tag === "Failure" && !isAtomCommandInterrupted(result)
        ? [{ thread: follower, error: squashAtomCommandFailure(result) }]
        : [];
    });
    if (stayed.length > 0) await nameThoseThatStay(stayed);
  };
  void finish();
  return acting;
}
