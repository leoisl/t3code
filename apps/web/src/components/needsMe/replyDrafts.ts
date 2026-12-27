import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";

const STORAGE_KEY = "t3code:needs-me-replies:v1";
const MAX_STORED = 50;
const Drafts = Schema.Record(Schema.String, Schema.String);
type Drafts = typeof Drafts.Type;
const NO_DRAFTS: Drafts = {};

/** What the user typed on the cards and has not sent, by `replyKey` or `questionKey`. */
export const useReplyDrafts = create<Drafts>(() =>
  readLocalStorageValue(STORAGE_KEY, NO_DRAFTS, Drafts),
);

export const replyKey = (threadKey: string) => `reply:${threadKey}`;
/** A copy of the user's own answer to an open question, which goes away with the question. */
export const questionKey = (threadKey: string) => `question:${threadKey}`;

export function setReplyDraft(key: string, text: string): void {
  if ((useReplyDrafts.getState()[key] ?? "") === text) return;
  const put = (drafts: Drafts): Drafts => {
    const { [key]: _previous, ...others } = drafts;
    return text === "" ? others : { ...others, [key]: text };
  };
  useReplyDrafts.setState(put, true);
  // The window reloads by itself for a new build, and a reply has to outlive that.
  if (key.startsWith(replyKey("")))
    writeLocalStorageValue(
      STORAGE_KEY,
      (drafts: Drafts) => Object.fromEntries(Object.entries(put(drafts)).slice(-MAX_STORED)),
      NO_DRAFTS,
      Drafts,
    );
}

export function clearReplyDrafts(threadKey: string): void {
  setReplyDraft(replyKey(threadKey), "");
  setReplyDraft(questionKey(threadKey), "");
}

export const hasReplyDraft = (threadKey: string): boolean =>
  [replyKey(threadKey), questionKey(threadKey)].some(
    (key) => (useReplyDrafts.getState()[key] ?? "").trim() !== "",
  );
