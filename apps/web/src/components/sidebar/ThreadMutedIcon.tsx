import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import { BellOffIcon } from "lucide-react";

import { threadMutedAtom } from "../../state/threadMute";

export function ThreadMutedIcon(props: {
  readonly thread: Pick<EnvironmentThreadShell, "environmentId" | "id">;
}) {
  const gt = useGT();
  const { environmentId, id } = props.thread;
  const muted = useAtomValue(threadMutedAtom(scopedThreadKey(scopeThreadRef(environmentId, id))));
  return muted ? (
    <BellOffIcon
      aria-label={gt`Alerts muted`}
      role="img"
      className="size-3 shrink-0 text-muted-foreground/65"
    />
  ) : null;
}
