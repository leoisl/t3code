import { composerRequiresModifier } from "@t3tools/client-runtime/composer-shortcut-context";
import { T } from "gt-react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Textarea } from "../ui/textarea";

/** One text box that sends with the shortcut chosen for the composer. Esc only leaves the box. */
export function ReplyBox({
  text,
  onChange,
  label,
  isReadOnly,
  onSend,
  hasSendButton = false,
}: {
  text: string;
  onChange: (text: string) => void;
  label: string;
  /** Read-only and not disabled, so that the text keeps its focus and can be copied. */
  isReadOnly: boolean;
  /** Null while there is nothing to send. */
  onSend: (() => void) | null;
  hasSendButton?: boolean;
}) {
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    const hasModifier = event.metaKey || event.ctrlKey;
    if (!hasModifier && composerRequiresModifier(sendShortcut, text)) return;
    event.preventDefault();
    if (!event.repeat) onSend?.();
  };
  return (
    <div className="flex min-w-0 items-end gap-2">
      <Textarea
        size="sm"
        rows={1}
        value={text}
        readOnly={isReadOnly}
        aria-label={label}
        placeholder={label}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      {text === "" ? <Kbd className="mb-1.5">{"R"}</Kbd> : null}
      {hasSendButton ? (
        <Button size="sm" disabled={onSend === null} onClick={() => onSend?.()}>
          <T context="verb, button: send the message">Send</T>
        </Button>
      ) : null}
    </div>
  );
}
