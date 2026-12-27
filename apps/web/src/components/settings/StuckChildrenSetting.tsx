import { T, useGT } from "gt-react";

import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { TELL_PARENTS_KEY } from "../../state/stuckChildren";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function StuckChildrenSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const [isOn, setOn] = useLocalStorage(TELL_PARENTS_KEY, true, Schema.Boolean);
  return (
    <SettingsRow
      {...setting("tell-parents-about-stuck-children")}
      description={
        <T>
          When a child thread fails or asks a question, its sleeping parent gets a message after two
          minutes and tries to help. Each message costs a turn.
        </T>
      }
      control={
        <Switch
          checked={isOn}
          onCheckedChange={setOn}
          aria-label={gt`Tell a parent about stuck child threads`}
        />
      }
    />
  );
}
