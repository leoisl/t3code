import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { QUIET_CHILDREN_KEY } from "../../state/quietChildren";
import { ALERTS_FOLLOW_PROFILE_KEY } from "../../state/threadAlerts";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function ThreadAlertSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const [followsProfile, setFollowsProfile] = useLocalStorage(
    ALERTS_FOLLOW_PROFILE_KEY,
    true,
    Schema.Boolean,
  );
  const [quietChildren, setQuietChildren] = useLocalStorage(
    QUIET_CHILDREN_KEY,
    true,
    Schema.Boolean,
  );
  return (
    <>
      <SettingsRow
        {...setting("alerts-follow-profile")}
        description={
          <T>In Work, only work threads alert you, and in Personal only personal ones.</T>
        }
        control={
          <Switch
            checked={followsProfile}
            onCheckedChange={setFollowsProfile}
            aria-label={gt`Alerts follow the sidebar profile`}
          />
        }
      />
      <SettingsRow
        {...setting("quiet-child-threads")}
        description={
          <T>
            Finished child threads stay quiet while their parent sleeps, and you get one alert when
            all are finished. A failure or a question alerts you only if the parent can’t solve it.
            Approvals always do.
          </T>
        }
        control={
          <Switch
            checked={quietChildren}
            onCheckedChange={setQuietChildren}
            aria-label={gt`Quiet child threads`}
          />
        }
      />
    </>
  );
}
