import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import { create } from "zustand";

export type SnoozeChoice = Pick<SnoozePreset, "snoozedUntil" | "wait">;
type Request = { readonly resolve: (choice: SnoozeChoice | null) => void };

export const useCustomSnoozeRequest = create<{ request: Request | null }>(() => ({
  request: null,
}));

export function requestCustomSnooze(): Promise<SnoozeChoice | null> {
  useCustomSnoozeRequest.getState().request?.resolve(null);
  return new Promise((resolve) => useCustomSnoozeRequest.setState({ request: { resolve } }));
}

export function finishCustomSnooze(choice: SnoozeChoice | null) {
  const request = useCustomSnoozeRequest.getState().request;
  useCustomSnoozeRequest.setState({ request: null });
  request?.resolve(choice);
}
