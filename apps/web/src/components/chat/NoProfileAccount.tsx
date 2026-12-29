import type { ProviderInstanceProfile } from "@t3tools/client-runtime/state/provider-instance-profile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { type M, msg, useGT, useMessages } from "gt-react";
import { CircleAlertIcon } from "lucide-react";

import { PROFILE_LABELS } from "../sidebar/SidebarProfiles";
import { ComposerControl } from "./ComposerControl";

/** What an empty message box says when no account of the sidebar's profile is on. */
export const noProfileAccountHint = (profile: ProviderInstanceProfile, m: M): string =>
  m(
    msg`Turn on an account for ${{ profile: m(PROFILE_LABELS[profile]) }} in Settings to send a message`,
  );

/** Stands in for the model picker then. */
export function NoProfileAccount(props: {
  environmentId: EnvironmentId;
  profile: ProviderInstanceProfile;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId } = props;
  return (
    <ComposerControl
      type="button"
      className="shrink-0"
      onClick={() => void navigate({ to: "/settings/providers", search: { environmentId } })}
    >
      <CircleAlertIcon className="size-4" />
      {gt`No account in ${{ profile: m(PROFILE_LABELS[props.profile]) }}`}
    </ComposerControl>
  );
}
