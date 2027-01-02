import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT } from "gt-react";

import { useEnvironmentLabel } from "../../state/environments";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";

/** Says why the buttons of a thread's requests are off. */
export function CannotAnswerNote({ thread }: { thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const { environmentId, connectionPhase } = thread;
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const isDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const environment = useEnvironmentLabel(environmentId) ?? environmentId;
  const isAway = connectionPhase !== "connected" && connectionPhase !== "connecting";
  if (canRespond || (!isDenied && !isAway)) return null;
  return (
    <p role="status" className="text-sm text-warning">
      {isDenied
        ? gt`This connection cannot change threads.`
        : gt`${{ environment }} is not connected.`}
    </p>
  );
}
