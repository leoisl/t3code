import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "./server";

const automationsAtom = (environmentId: EnvironmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} });

export const readAutomations = (environmentId: EnvironmentId): ReadonlyArray<ScheduledTask> =>
  Option.getOrUndefined(AsyncResult.value(appAtomRegistry.get(automationsAtom(environmentId))))
    ?.tasks ?? [];

/** Keeps every machine's automations at hand, because a right-click menu can't wait for them. */
export function startThreadAutomations(): void {
  appAtomRegistry.mount(
    Atom.make((get) => {
      for (const id of enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)))
        get(automationsAtom(id));
    }),
  );
}
