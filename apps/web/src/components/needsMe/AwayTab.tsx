import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type AwayPullRequest, deriveAwaySections } from "@t3tools/client-runtime/state/needs-me";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { ArrowRightIcon, SunriseIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { observeIntersection } from "../../lib/observeIntersection";
import { cn } from "../../lib/utils";
import { leftAtAtom } from "../../state/awayTime";
import { useProject, useServerConfigEnvironmentIds } from "../../state/entities";
import { useOlderSettledShelf } from "../../state/olderSettledShelf";
import { asksInText, lastAnswers, readAnswersAtom } from "../../state/plainQuestions";
import { useEnvironmentQuery } from "../../state/query";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { PageEmptyState } from "../PageEmptyState";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { NeedsMeKindLabel } from "./NeedsMeKindLabel";
import { threadKeyOf, type useProfileThreads } from "./useNeedsMe";

type Period = "left" | "day" | "week";

const DAY_MS = 24 * 60 * 60_000;
const SECTION_ROWS = 25;
// Pages of 25 settled threads. A week of a busy user, without reading a history of years.
const MAX_SETTLED_PAGES = 30;

/** What happened to the profile's threads while the user was away. */
export function AwayTab({
  threads,
  lastVisitedAt,
  needsMeCount,
  onShowCards,
}: Pick<ReturnType<typeof useProfileThreads>, "threads" | "lastVisitedAt"> & {
  needsMeCount: number;
  onShowCards: () => void;
}) {
  const gt = useGT();
  const leftAt = useAtomValue(leftAtAtom);
  const [picked, setPicked] = useState<Period | null>(null);
  const period = picked ?? (leftAt === null ? "day" : "left");
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const since =
    period === "left" && leftAt !== null ? leftAt : now - (period === "week" ? 7 : 1) * DAY_MS;
  const isLoading = useSettledThreadsSince(since);
  const { failed, finished, settledUnread, pullRequests } = deriveAwaySections(
    threads,
    since,
    lastVisitedAt,
  );
  const isEmpty =
    failed.length + finished.length + settledUnread.length + pullRequests.length === 0;
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 pt-4 pb-12 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <ToggleGroup
            aria-label={gt`Period`}
            size="sm"
            value={[period]}
            onValueChange={([next]) => {
              if (next === "left" || next === "day" || next === "week") setPicked(next);
            }}
          >
            {leftAt === null ? null : (
              <Toggle value="left">
                <T>Since I left</T>
              </Toggle>
            )}
            <Toggle value="day">
              <T>24 hours</T>
            </Toggle>
            <Toggle value="week">
              <T>7 days</T>
            </Toggle>
          </ToggleGroup>
          {period === "left" && leftAt !== null ? (
            <span className="text-xs text-muted-foreground">
              <T>
                You left{" "}
                <Var>
                  <RelativeTime timestamp={new Date(leftAt).toISOString()} />
                </Var>
              </T>
            </span>
          ) : null}
          {isLoading ? (
            <span role="status" className="text-xs text-muted-foreground">
              <T>Loading older threads…</T>
            </span>
          ) : null}
        </div>
        {needsMeCount > 0 ? (
          <Button variant="outline" className="justify-between" onClick={onShowCards}>
            {gt`${plural(
              { count: needsMeCount },
              {
                one: part`${{ count: needsMeCount }} thread needs you`,
                other: part`${{ count: needsMeCount }} threads need you`,
              },
            )}`}
            <ArrowRightIcon />
          </Button>
        ) : null}
        {isEmpty && !isLoading ? (
          <PageEmptyState
            className="pt-16"
            icon={<SunriseIcon />}
            title={<T>Nothing happened</T>}
            description={<T>No thread finished or failed in this time.</T>}
          />
        ) : null}
        <AwaySection title={gt({ context: "section title: threads that failed" })`Failed`}>
          {failed.map((thread) => (
            <ThreadRow key={threadKeyOf(thread)} thread={thread} at={runEnd(thread)} />
          ))}
        </AwaySection>
        <AwaySection title={gt({ context: "section title: threads that finished" })`Finished`}>
          {finished.map((thread) => (
            <ThreadRow key={threadKeyOf(thread)} thread={thread} at={runEnd(thread)} />
          ))}
        </AwaySection>
        <AwaySection title={gt`Settled before you read the answer`}>
          {settledUnread.map((thread) => (
            <ThreadRow
              key={threadKeyOf(thread)}
              thread={thread}
              at={thread.settledAt ?? runEnd(thread)}
            />
          ))}
        </AwaySection>
        <AwaySection title={gt`Pull requests merged or closed`}>
          {pullRequests.map((pullRequest) => (
            <PullRequestRow key={pullRequest.link.url} pullRequest={pullRequest} />
          ))}
        </AwaySection>
      </div>
    </div>
  );
}

const runEnd = (thread: EnvironmentThreadShell) => thread.latestRun?.completedAt ?? "";

/**
 * Lists the settled threads down to `since`, which the server otherwise keeps back after the newest
 * ones. Returns whether more are on their way.
 */
function useSettledThreadsSince(since: number): boolean {
  const environmentIds = useServerConfigEnvironmentIds();
  const shelf = useOlderSettledShelf({
    scopes: [...environmentIds].map((environmentId) => ({ environmentId, projectIds: null })),
    expanded: true,
    visibleCount: 0,
  });
  const wanted = new Map(shelf.pages);
  shelf.environments.forEach(({ older, pages }, environmentId) => {
    const read = shelf.pages.get(environmentId) ?? 0;
    if (older === null || pages.status !== "ready" || read >= MAX_SETTLED_PAGES) return;
    const reachesTo = read === 0 ? older.beforeMs : Date.parse(pages.frontier?.settledAt ?? "");
    if (reachesTo > since) wanted.set(environmentId, read + 1);
  });
  const wantedKey = JSON.stringify([...wanted]);
  const isMissingPages = wantedKey !== JSON.stringify([...shelf.pages]);
  const { grow } = shelf;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each page tells whether the one before it is needed too
  useEffect(() => {
    if (isMissingPages) grow(new Map(JSON.parse(wantedKey) as Array<[EnvironmentId, number]>));
  }, [grow, isMissingPages, wantedKey]);
  return shelf.loading || isMissingPages;
}

function AwaySection({ title, children }: { title: string; children: ReadonlyArray<ReactNode> }) {
  const [showsAll, setShowsAll] = useState(false);
  if (children.length === 0) return null;
  const rows = showsAll ? children : children.slice(0, SECTION_ROWS);
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <h2 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        {title}
        <span className="tabular-nums">{children.length}</span>
      </h2>
      <ul className="-mx-2 flex flex-col">{rows}</ul>
      {rows.length < children.length ? (
        <Button
          size="sm"
          variant="ghost-muted"
          className="self-start"
          onClick={() => setShowsAll(true)}
        >
          <T>Show all</T>
        </Button>
      ) : null}
    </section>
  );
}

function ThreadRow({ thread, at }: { thread: EnvironmentThreadShell; at: string }) {
  const project = useProject({ environmentId: thread.environmentId, projectId: thread.projectId });
  const lastAnswer = useAtomValue(readAnswersAtom, (answers) => answers[threadKeyOf(thread)]);
  const [isVisible, setVisible] = useState(false);
  const observe = (row: HTMLElement | null) =>
    row === null
      ? undefined
      : observeIntersection(row, ({ isIntersecting }) => {
          if (isIntersecting) setVisible(true);
        });
  const line = useEnvironmentQuery(
    isVisible && thread.latestRun !== null
      ? lastAnswers.lineAtom({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, runId: thread.latestRun.runId },
        })
      : null,
  ).data;
  return (
    <li ref={observe}>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
        className="flex min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium"
            dir={textDirection(thread.title)}
          >
            {thread.title}
          </span>
          {asksInText(thread, lastAnswer) ? (
            <span className="self-center text-xs">
              <NeedsMeKindLabel kind="asks" />
            </span>
          ) : null}
          <bdi className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">
            {project?.title}
          </bdi>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            <RelativeTime timestamp={at} />
          </span>
        </span>
        {/* Keeps its height while the line loads, so the rows below stay in place. */}
        <span
          className="min-h-4 truncate text-xs text-muted-foreground"
          dir={line ? textDirection(line) : undefined}
        >
          {line || thread.runtime?.lastError}
        </span>
      </Link>
    </li>
  );
}

function PullRequestRow({
  pullRequest: { thread, link, state, at },
}: {
  pullRequest: AwayPullRequest;
}) {
  const m = useMessages();
  const { Icon, label, toneClassName } = PULL_REQUEST_STATE_PRESENTATION[state];
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
        className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Icon role="img" aria-label={m(label)} className={cn("size-4 shrink-0", toneClassName)} />
        <span className="min-w-0 flex-1 truncate" dir={textDirection(link.snapshot?.title ?? "")}>
          {link.snapshot?.title}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {link.repository}#{link.number}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          <RelativeTime timestamp={at} />
        </span>
      </Link>
    </li>
  );
}
