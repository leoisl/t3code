import { useAtomMount } from "@effect/atom-react";
import {
  handleNeedsMe,
  moveInNeedsMe,
  type NeedsMeEntry,
  type NeedsMeQueue,
  syncNeedsMeQueue,
} from "@t3tools/client-runtime/state/needs-me";
import { T, useGT } from "gt-react";
import { CircleCheckIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect } from "react";

import { isEditableFocused } from "../../lib/editableFocus";
import { environmentThreadStateAtom } from "../../state/threads";
import { Button } from "../ui/button";
import { PageEmptyState } from "../PageEmptyState";
import { NeedsMeCard } from "./NeedsMeCard";
import { clearReplyDrafts, hasReplyDraft } from "./replyDrafts";
import type { AnswerState } from "./ThreadQuestion";

const MOVED_ON_MS = 2_500;

export interface NeedsMeView {
  readonly queue: NeedsMeQueue;
  /** What the card shows. It outlives its place in the queue when the thread moved on by itself. */
  readonly shown: NeedsMeEntry | null;
  readonly hasMovedOn: boolean;
  /** The threads that leave the list because of what the user just did on their cards. */
  readonly acting: ReadonlySet<string>;
  /** Those that leave it together with one of them. */
  readonly along: ReadonlySet<string>;
}

export const viewOf = (queue: NeedsMeQueue): NeedsMeView => ({
  queue,
  shown: null,
  hasMovedOn: false,
  acting: new Set(),
  along: new Set(),
});

const without = (keys: ReadonlySet<string>, gone: ReadonlyArray<string>) =>
  new Set([...keys].filter((key) => !gone.includes(key)));

// Undo is offered for 5 seconds, and a new action extends it. No snooze is this short.
const UNDO_WINDOW_MS = 30_000;
const handledAt = new Map<string, number>();

/** Back so soon after the action that it was undone, and the user is not writing on another card. */
const isUndone = (key: string) =>
  !isEditableFocused() && Date.now() - (handledAt.get(key) ?? 0) < UNDO_WINDOW_MS;

const entryOf = (entries: ReadonlyArray<NeedsMeEntry>, key: string | null) =>
  entries.find((entry) => entry.key === key) ?? null;

function syncView(view: NeedsMeView, entries: ReadonlyArray<NeedsMeEntry>): NeedsMeView {
  const queue = syncNeedsMeQueue(view.queue, entries, isUndone);
  const { shown } = view;
  const wants = entryOf(entries, shown?.key ?? null)?.signature;
  const isTaken = (key: string) =>
    view.acting.has(key) || (view.along.has(key) && !hasReplyDraft(key));
  // An action of the user moves on at once. Everything else keeps the card and says so, even if
  // the thread is soon back with something new. If it wants that right away, only typed text keeps
  // the card: it was not meant for that.
  const hasMovedOn =
    shown !== null &&
    !queue.handled.has(shown.key) &&
    wants !== shown.signature &&
    (view.hasMovedOn || (!isTaken(shown.key) && (wants === undefined || hasReplyDraft(shown.key))));
  const next = hasMovedOn ? shown : entryOf(entries, queue.current);
  if (queue === view.queue && next === shown && hasMovedOn === view.hasMovedOn) return view;
  const acting = [...view.acting].filter((key) => queue.order.includes(key));
  return { ...view, queue, shown: next, hasMovedOn, acting: new Set(acting) };
}

/** Loads the next card's thread, so that it is there when the card comes. */
function ThreadDetailHold({ entry: { thread } }: { entry: NeedsMeEntry }) {
  useAtomMount(environmentThreadStateAtom(thread.environmentId, thread.id));
  return null;
}

/** One card for each thread that needs the user, one at a time. */
export function NeedsMeCards({
  view: stored,
  onChange: setView,
  entries,
  onShowAway,
  onLeaveForThread,
}: {
  view: NeedsMeView;
  onChange: (change: (view: NeedsMeView) => NeedsMeView) => void;
  entries: ReadonlyArray<NeedsMeEntry>;
  onShowAway: () => void;
  onLeaveForThread: () => void;
}) {
  const gt = useGT();
  const view = syncView(stored, entries);
  const { queue, shown, hasMovedOn } = view;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page keeps the order, so that it outlives a look at the other tab
  useLayoutEffect(() => {
    if (view !== stored) setView((current) => (current === stored ? view : current));
  }, [view, stored, setView]);

  const goOn = () => {
    if (shown !== null) clearReplyDrafts(shown.key);
    setView((current) => ({ ...current, shown: null, hasMovedOn: false }));
  };
  const goOnByItself = useEffectEvent(() => {
    // What the user typed stays until they have seen that it was not sent.
    if (shown !== null && !hasReplyDraft(shown.key)) goOn();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the user time to read why a card goes
  useEffect(() => {
    if (!hasMovedOn) return;
    const timer = setTimeout(goOnByItself, MOVED_ON_MS);
    return () => clearTimeout(timer);
  }, [hasMovedOn]);

  if (shown === null) {
    return (
      <div className="grid min-h-0 flex-1 scrollbar-gutter-both place-items-center overflow-y-auto p-6">
        <PageEmptyState
          icon={<CircleCheckIcon />}
          title={<T>Nothing needs you</T>}
          description={<T>Threads show up here when they ask something, fail or finish.</T>}
        >
          <Button size="sm" variant="outline" onClick={onShowAway}>
            <T>While you were away</T>
          </Button>
        </PageEmptyState>
      </div>
    );
  }

  const position = queue.order.indexOf(shown.key) + 1;
  const count = queue.order.length;
  const following = entryOf(entries, moveInNeedsMe(queue, 1).current);
  return (
    <>
      {following === null || following.key === shown.key ? null : (
        <ThreadDetailHold key={following.key} entry={following} />
      )}
      <NeedsMeCard
        key={shown.key}
        entry={shown}
        hasMovedOn={hasMovedOn}
        position={hasMovedOn ? null : gt`${{ position }} of ${{ count }}`}
        canMove={count > 1}
        onMove={(step) =>
          hasMovedOn
            ? goOn()
            : setView((current) => ({ ...current, queue: moveInNeedsMe(current.queue, step) }))
        }
        onHandled={(entry) => {
          handledAt.set(entry.key, Date.now());
          setView((current) => ({ ...current, queue: handleNeedsMe(current.queue, entry) }));
        }}
        onAnswer={(state: AnswerState) =>
          setView((current) => ({
            ...current,
            acting:
              state === "sending"
                ? new Set([...current.acting, shown.key])
                : without(current.acting, [shown.key]),
          }))
        }
        onTakeAlong={(keys, running) => {
          setView((current) => ({ ...current, along: new Set([...current.along, ...keys]) }));
          // One that stays is a card like any other again.
          const forget = () =>
            setView((current) => ({ ...current, along: without(current.along, keys) }));
          void running.finally(() => setTimeout(forget, MOVED_ON_MS));
        }}
        onLeaveForThread={onLeaveForThread}
      />
    </>
  );
}
