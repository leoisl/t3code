import { useGT } from "gt-react";
import { AlarmClockIcon, CircleCheckIcon } from "lucide-react";
import type { ReactNode, SyntheticEvent } from "react";

import { cn } from "~/lib/utils";

/** The rows below sit in this row's list item, and their drags and drops are their own. */
export function forOwnRow<H extends object | null | undefined>(handlers: H): H {
  if (!handlers) return handlers;
  return Object.fromEntries(
    Object.entries(handlers).map(([name, handle]) => [
      name,
      (event: SyntheticEvent) => {
        const { target, currentTarget } = event;
        if (target instanceof Element && target.closest("[data-thread-item]") !== currentTarget)
          return;
        handle(event);
      },
    ]),
  ) as H;
}

/** Painting is skipped for each row below on its own. A drag takes them along, over what they pass. */
export const rowWithThreadsBelowClassName = (isDragging: boolean | undefined) =>
  cn("[content-visibility:visible]", isDragging && "rounded-md bg-sidebar");

/** The title of a thread that started others, with the button that folds them and their count. */
export function TitleOfParent(props: {
  readonly fold: ReactNode;
  readonly childCount: ReactNode;
  readonly foldedStatus: ReactNode;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <>
      {props.fold}
      {props.childCount ? (
        <span
          className={cn(
            "flex h-5 flex-wrap content-start items-center gap-x-1.5 overflow-hidden",
            props.className,
          )}
        >
          {props.children}
          {props.childCount}
        </span>
      ) : (
        props.children
      )}
      {props.foldedStatus}
    </>
  );
}

export const ChildrenWaitStatus = ({ text }: { readonly text: string }) => (
  <span className="inline-flex min-w-0 items-center gap-1 text-info-foreground">
    <AlarmClockIcon aria-hidden className="size-3 shrink-0" />
    <span className="truncate">{text}</span>
  </span>
);

/** Where there is no room for the text, which the row's label and its hover card have. */
export const ChildrenWaitCount = ({ count }: { readonly count: number | null }) => (
  <span className="inline-flex items-center gap-1 text-xs text-info-foreground tabular-nums">
    <AlarmClockIcon aria-hidden className="size-3 shrink-0" />
    {count || null}
  </span>
);

export function SettledChildIcon() {
  const gt = useGT();
  return (
    <span className="inline-flex items-center gap-1 text-xs text-success-foreground">
      <CircleCheckIcon aria-hidden className="size-3.5" />
      <span className="sr-only">{gt({ context: "thread status" })`Settled`}</span>
    </span>
  );
}
