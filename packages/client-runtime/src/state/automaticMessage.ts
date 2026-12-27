import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";

import { CHILDREN_SNOOZE_UNTIL } from "./threadTree.ts";

/** All messages the thread tree sends start with this, so they never count as the user's. */
const AUTOMATIC_ID = "thread-tree:";
const STUCK_ID = `${AUTOMATIC_ID}stuck:`;
const DONE_ID = `${AUTOMATIC_ID}done:`;
export const isAutomaticMessageId = (id: string) => id.startsWith(AUTOMATIC_ID);

// FNV-1a. Stored with the messages, so it must never change.
const hash = (text: string): string => {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return value.toString(36);
};

export interface CaseRef {
  readonly childKey: string;
  readonly caseId: string;
}

/**
 * The id of the message about these cases. The parent's own server keeps it, so every window and
 * every device can read there what the parent was told.
 */
const messageIdOf =
  (kind: string) =>
  (parentId: string, snoozedAt: string, cases: ReadonlyArray<CaseRef>): string =>
    `${kind}${parentId}:${snoozedAt}:${cases
      .map(({ childKey, caseId }) => `${hash(childKey)}.${hash(caseId)}`)
      .join(",")}`;
export const stuckMessageId = messageIdOf(STUCK_ID);
/** The id of the message that these children are done. A case is when the work on one had started. */
export const doneMessageId = messageIdOf(DONE_ID);

export const isStuckMessageId = (id: string) => id.startsWith(STUCK_ID);
export const isDoneMessageId = (id: string) => id.startsWith(DONE_ID);
const casesIn = (messageId: string) => messageId.slice(messageId.lastIndexOf(":") + 1).split(",");
export const isCaseIn = (messageId: string, { childKey, caseId }: CaseRef): boolean =>
  casesIn(messageId).includes(`${hash(childKey)}.${hash(caseId)}`);

/** How the ids name a child. */
export const childIdOf = hash;
export const childrenIn = (messageId: string): ReadonlyArray<string> =>
  casesIn(messageId).map((entry) => entry.slice(0, entry.indexOf(".")));

/**
 * Whether the parent was told, from any browser, that this work on a child is done. One that is owed
 * news counts only messages since then: a child can be reopened and get its old start back.
 */
export function wasToldDone(
  parentRuns: ReadonlyArray<Pick<OrchestrationV2Run, "userMessageId">>,
  about: CaseRef,
  owedSince: string | null,
): boolean {
  return parentRuns.some(({ userMessageId: id }) => {
    if (!isDoneMessageId(id) || !isCaseIn(id, about)) return false;
    const end = id.lastIndexOf(":");
    return owedSince === null || id.slice(end - CHILDREN_SNOOZE_UNTIL.length, end) >= owedSince;
  });
}
