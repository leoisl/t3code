import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";

import { threadKeyOf } from "../lib/threadKey";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell, readThreadShells } from "./entities";
import { readThreadWait } from "./pullRequestWaits";
import { threadParentsAtom } from "./threadTree";

type Thread = EnvironmentThreadShell;
interface GroupChange {
  readonly thread: Thread;
  readonly group: ThreadGroup | null;
}

/** The threads in its group that its agent started, or that one of those started. */
function groupedDescendants(thread: Thread): Thread[] {
  if (!thread.group) return [];
  const parents = appAtomRegistry.get(threadParentsAtom);
  const found = new Set([threadKeyOf(thread)]);
  const members = readThreadShells().filter(
    (member) => member.archivedAt === null && member.group?.id === thread.group?.id,
  );
  for (let size = 0; size !== found.size;) {
    size = found.size;
    for (const member of members)
      if (found.has(parents[threadKeyOf(member)] ?? "")) found.add(threadKeyOf(member));
  }
  found.delete(threadKeyOf(thread));
  return members.filter((member) => found.has(threadKeyOf(member)));
}

/** Whether one of its threads sleeps until another thread settles or a pull request changes. */
const isWaitingGroup = (group: ThreadGroup | null): boolean =>
  group !== null &&
  readThreadShells().some(
    (thread) =>
      thread.group?.id === group.id &&
      readThreadWait(scopeThreadRef(thread.environmentId, thread.id)) !== undefined,
  );

type Command<Input, Result> = (command: {
  readonly environmentId: Thread["environmentId"];
  readonly input: Input;
}) => Promise<Result>;

/**
 * Moves threads into or out of groups. The threads their agents started in the same group go along,
 * or they would leave their parent's tree. Returns all changes, the requested ones first.
 */
export async function moveWithChildren<Result extends { readonly _tag: string }>(
  requested: ReadonlyArray<GroupChange>,
  commands: {
    readonly setGroup: Command<
      { threadId: Thread["id"]; group: ThreadGroup | null; expectedGroup: ThreadGroup | null },
      Result
    >;
    readonly unsnooze: Command<{ threadId: Thread["id"]; reason: "user" }, unknown>;
  },
) {
  const given = new Set(requested.map(({ thread }) => threadKeyOf(thread)));
  const following = new Map(
    requested.flatMap(({ thread, group }) =>
      groupedDescendants(thread).flatMap((child) =>
        given.has(threadKeyOf(child))
          ? []
          : [[threadKeyOf(child), { thread: child, group }] as const],
      ),
    ),
  );
  const changes = [...requested, ...following.values()];
  const write = ({ thread, group }: GroupChange) =>
    commands.setGroup({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
    });
  // The server puts a thread to sleep that joins a group in which all others sleep, so the ones
  // that are awake go first.
  const awake = Promise.all(
    changes.map(async (change) => {
      const ref = scopeThreadRef(change.thread.environmentId, change.thread.id);
      // The sidebar lists a parent that sleeps for its children as awake.
      if (readThreadShell(ref)?.snoozedUntil) return null;
      const isWaiting = isWaitingGroup(change.group);
      const result = await write(change);
      // What the group waits for would not wake this one, too.
      if (isWaiting && result._tag === "Success")
        await commands.unsnooze({
          environmentId: ref.environmentId,
          input: { threadId: ref.threadId, reason: "user" },
        });
      return result;
    }),
  );
  const results = await Promise.all(
    changes.map(async (change, index) => (await awake)[index] ?? write(change)),
  );
  return { changes, results };
}
