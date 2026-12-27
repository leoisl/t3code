import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { threadPopoutWindow, useThreadPopoutStore } from "../../threadPopoutStore";
import { CLOSED_THREAD_FIND, threadFindStoreOf, useThreadFindStore } from "./threadFindStore";

/** Notes that a sidebar search result opened the thread's find, which then ends with the search. */
export function markSidebarThreadFind(threadRef: ScopedThreadRef): void {
  const popout = threadPopoutWindow(threadRef);
  (popout ? threadFindStoreOf(popout) : useThreadFindStore).setState({ fromSidebar: true });
}

/** Closes the finds that sidebar search results opened, in every window. */
export function closeSidebarThreadFinds(): void {
  const popouts = useThreadPopoutStore.getState().popouts;
  for (const store of [useThreadFindStore, ...popouts.map((p) => threadFindStoreOf(p.window))]) {
    const { fromSidebar, seed } = store.getState();
    if (fromSidebar) store.setState({ ...CLOSED_THREAD_FIND, seed, fromSidebar: false });
  }
}
