import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

// How long the server can still list a terminal as idle after a command starts in it.
const BUSY_REPORT_DELAY_MS = 5_000;

const startTimes = new Map<string, number>();

export const terminalKey = (threadRef: ScopedThreadRef, terminalId: string) =>
  `${scopedThreadKey(threadRef)}\u0000${terminalId}`;

export function markTerminalStart(threadRef: ScopedThreadRef, terminalId: string): void {
  startTimes.set(terminalKey(threadRef, terminalId), Date.now());
}

/** Whether a command just started there, which the server may not know yet. */
export function isTerminalStarting(threadRef: ScopedThreadRef, terminalId: string): boolean {
  return (
    Date.now() - (startTimes.get(terminalKey(threadRef, terminalId)) ?? 0) < BUSY_REPORT_DELAY_MS
  );
}

export function clearTerminalStart(threadRef: ScopedThreadRef, terminalId: string): void {
  startTimes.delete(terminalKey(threadRef, terminalId));
}
