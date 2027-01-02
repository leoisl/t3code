import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { threadKeyOf } from "../lib/threadKey";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShells } from "./entities";
import type { GroupChange } from "./threadGroupMoves";
import { threadParentsAtom } from "./threadTree";

type Thread = EnvironmentThreadShell;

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

/**
 * Adds the threads that the agents of the moved ones started in the same group, or they would leave
 * their parent's tree. The given changes stay first.
 */
export function withGroupedChildren(
  requested: ReadonlyArray<GroupChange>,
): ReadonlyArray<GroupChange> {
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
  return [...requested, ...following.values()];
}
