import { MessageId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { newMessageId } from "../../lib/utils";

const STORAGE_KEY = "t3code:needs-me-replies:v1";
const MAX_STORED = 50;
const Drafts = Schema.Record(Schema.String, Schema.String);
type Drafts = typeof Drafts.Type;
const NO_DRAFTS: Drafts = {};

/**
 * What the user typed on the cards and has not sent, by `replyKey` or `questionKey`, and by `sentIdKey`
 * the id a reply was sent under.
 */
export const useReplyDrafts = create<Drafts>(() =>
  readLocalStorageValue(STORAGE_KEY, NO_DRAFTS, Drafts),
);

export const replyKey = (threadKey: string) => `reply:${threadKey}`;
/** A copy of the user's own answer to an open question, which goes away with the question. */
export const questionKey = (threadKey: string) => `question:${threadKey}`;
const sentIdKey = (threadKey: string) => `sent-id:${threadKey}`;

export function setReplyDraft(key: string, text: string): void {
  if ((useReplyDrafts.getState()[key] ?? "") === text) return;
  const put = (drafts: Drafts): Drafts => {
    const { [key]: _previous, ...others } = drafts;
    return text === "" ? others : { ...others, [key]: text };
  };
  useReplyDrafts.setState(put, true);
  // The window reloads by itself for a new build, and a reply has to outlive that.
  if (!key.startsWith(questionKey("")))
    writeLocalStorageValue(
      STORAGE_KEY,
      (drafts: Drafts) => Object.fromEntries(Object.entries(put(drafts)).slice(-MAX_STORED)),
      NO_DRAFTS,
      Drafts,
    );
  // Another text is another message.
  if (key.startsWith(replyKey(""))) forgetReplyId(key.slice(replyKey("").length));
}

/**
 * The id to send a reply under. It is stored with the text until the server has answered: a repeated
 * id is not sent twice, also when a reload hid the answer.
 */
export function replyMessageId(threadKey: string): MessageId {
  const id = MessageId.make(useReplyDrafts.getState()[sentIdKey(threadKey)] ?? newMessageId());
  setReplyDraft(sentIdKey(threadKey), id);
  return id;
}

/** The server refused it, and would refuse the same id for ever. */
export const forgetReplyId = (threadKey: string) => setReplyDraft(sentIdKey(threadKey), "");

export function clearReplyDrafts(threadKey: string): void {
  setReplyDraft(replyKey(threadKey), "");
  setReplyDraft(questionKey(threadKey), "");
}

export const hasReplyDraft = (threadKey: string): boolean =>
  [replyKey(threadKey), questionKey(threadKey)].some(
    (key) => (useReplyDrafts.getState()[key] ?? "").trim() !== "",
  );
