import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import { BellOffIcon } from "lucide-react";

import { threadKeyOf } from "../../lib/threadKey";
import { threadMutedAtom } from "../../state/threadMute";

export function ThreadMutedIcon(props: {
  readonly thread: Pick<EnvironmentThreadShell, "environmentId" | "id">;
}) {
  const gt = useGT();
  const muted = useAtomValue(threadMutedAtom(threadKeyOf(props.thread)));
  return muted ? (
    <BellOffIcon
      aria-label={gt`Alerts muted`}
      role="img"
      className="size-3 shrink-0 text-muted-foreground/65"
    />
  ) : null;
}
