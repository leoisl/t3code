import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";

import { readThreadShell, readThreadShells } from "./entities";
import { readThreadWait } from "./threadWait";

type Thread = EnvironmentThreadShell;
export interface GroupChange {
  readonly thread: Thread;
  readonly group: ThreadGroup | null;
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

/** Moves threads into or out of groups. Returns the results in the order of the changes. */
export async function moveToGroups<Result extends { readonly _tag: string }>(
  changes: ReadonlyArray<GroupChange>,
  commands: {
    readonly setGroup: Command<
      { threadId: Thread["id"]; group: ThreadGroup | null; expectedGroup: ThreadGroup | null },
      Result
    >;
    readonly unsnooze: Command<{ threadId: Thread["id"]; reason: "user" }, unknown>;
  },
): Promise<Result[]> {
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
  return Promise.all(changes.map(async (change, index) => (await awake)[index] ?? write(change)));
}
