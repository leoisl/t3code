import { create } from "zustand";

/** What the user typed on the cards and has not sent, by `replyKey` or `questionKey`. */
export const useReplyDrafts = create<Readonly<Record<string, string>>>(() => ({}));

export const replyKey = (threadKey: string) => `reply:${threadKey}`;
/** A copy of the user's own answer to an open question, which goes away with the question. */
export const questionKey = (threadKey: string) => `question:${threadKey}`;

export function setReplyDraft(key: string, text: string): void {
  useReplyDrafts.setState((drafts) => {
    const { [key]: _previous, ...others } = drafts;
    return text === "" ? others : { ...others, [key]: text };
  }, true);
}

export function clearReplyDrafts(threadKey: string): void {
  setReplyDraft(replyKey(threadKey), "");
  setReplyDraft(questionKey(threadKey), "");
}

export const hasReplyDraft = (threadKey: string): boolean =>
  [replyKey(threadKey), questionKey(threadKey)].some(
    (key) => (useReplyDrafts.getState()[key] ?? "").trim() !== "",
  );
