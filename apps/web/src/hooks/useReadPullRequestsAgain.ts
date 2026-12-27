import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { visibleThreadPullRequests } from "@t3tools/client-runtime/thread-pull-requests";

import { pullRequestEnvironment } from "../state/pullRequests";
import { useAtomCommand } from "../state/use-atom-command";

/**
 * Once for each wait. The server reads a quiet pull request only every five minutes, and a push
 * makes no difference until it has seen it. Checks that ran again meanwhile would look unchanged.
 */
export function useReadPullRequestsAgain() {
  const invalidatePullRequest = useAtomCommand(pullRequestEnvironment.invalidate, {
    reportFailure: false,
  });
  return (thread: Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "pullRequests">) => {
    for (const link of visibleThreadPullRequests(thread.pullRequests)) {
      const { host, repository, number, snapshot } = link;
      if (snapshot?.state !== "open") continue;
      void invalidatePullRequest({
        environmentId: thread.environmentId,
        input: { reference: { projectId: thread.projectId, host, repository, number } },
      });
    }
  };
}
