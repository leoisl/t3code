import { RegistryContext } from "@effect/atom-react";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useContext, useEffect, useEffectEvent } from "react";

import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** Reads the limits as opening Usage does, and shares its pause of a few minutes. */
export function useFreshLimits(environmentId: EnvironmentId | null, isOpen: boolean): void {
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refresh = useEffectEvent(() => {
    if (environmentId === null) return;
    // A request that cannot arrive would still start the pause.
    const presentation = registry.get(environmentPresentations.presentationAtom(environmentId));
    if (presentation?.connection.phase !== "connected") return;
    void refreshUsageLimits(
      environmentId,
      () => refreshProviders({ environmentId, input: { limitsOnly: true, fresh: false } }),
      true,
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server on every open; a parent, a keybinding or the palette can open the picker, so no one handler sees them all
  useEffect(() => {
    if (isOpen) refresh();
  }, [isOpen]);
}
