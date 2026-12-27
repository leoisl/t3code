import type { AnyRouter } from "@tanstack/react-router";
import type { KeybindingShortcut, ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";

import { dispatchCommandPalette } from "../commandPaletteStore";
import { formatShortcutLabel, resolveShortcutCommand } from "../keybindings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../state/server";
import { registerCommands } from "./dispatcher";

const SHORTCUT: KeybindingShortcut = {
  key: "j",
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: true,
  modKey: true,
};
// The server owns the list of command names, so this one borrows a name to be matched like the
// others, on every keyboard layout.
const MATCH: ResolvedKeybindingsConfig = [{ command: "usage.open", shortcut: SHORTCUT }];

export const needsMeShortcutLabel = () => formatShortcutLabel(SHORTCUT);

/** Opens the "Needs me" page from everywhere, unless the user gave the keys to another command. */
export function installNeedsMeShortcut(router: AnyRouter): () => void {
  return registerCommands(
    {},
    {
      capture: true,
      onKeyDown: (event) => {
        if (event.isComposing || resolveShortcutCommand(event, MATCH) === null) return false;
        const keybindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
        if (resolveShortcutCommand(event, keybindings) !== null) return false;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        dispatchCommandPalette({ _tag: "SetOpen", open: false });
        void router.navigate({ to: "/needs-me" });
      },
    },
  );
}
