import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { SidebarRouteReveal } from "./routeReveal";
import { releaseSidebarRouteProfile, resolveSidebarRouteProfile } from "./useSidebarProfile";

describe("resolveSidebarRouteProfile", () => {
  type Profile = "work" | "personal";

  // Each step is one render: the open route, its thread's profile once the list has the thread,
  // and the profile the sidebar should list. A pick is a click on a profile.
  it.each<
    [string, Array<{ pick: Profile } | [string | null | undefined, Profile | null, Profile]>]
  >([
    [
      "follows the first thread opened after a page with no row",
      [
        [null, null, "personal"],
        ["a", "work", "work"],
      ],
    ],
    [
      "keeps the profile on a thread the app opens by itself from its index page",
      [
        [undefined, null, "personal"],
        ["a", "work", "personal"],
        [undefined, null, "personal"],
        ["b", "work", "personal"],
        ["c", "work", "work"],
      ],
    ],
    [
      "keeps the profile on the thread the window opened on, also after closing Settings",
      [
        ["a", "work", "personal"],
        [null, null, "personal"],
        ["a", "work", "personal"],
      ],
    ],
    [
      "keeps a picked profile until another thread opens",
      [
        [null, null, "personal"],
        ["a", "work", "work"],
        { pick: "personal" },
        ["a", "work", "personal"],
        ["b", "personal", "personal"],
        ["a", "work", "work"],
      ],
    ],
    [
      "goes along when the open thread moves to another account",
      [
        ["a", "personal", "personal"],
        ["a", "work", "work"],
      ],
    ],
  ])("%s", (_name, steps) => {
    const reveal: SidebarRouteReveal = { observedKey: null, pendingKey: null };
    let profile: Profile = "personal";
    for (const step of steps) {
      if ("pick" in step) {
        releaseSidebarRouteProfile(reveal);
        profile = step.pick;
        continue;
      }
      const [route, threadProfile, listed] = step;
      profile = resolveSidebarRouteProfile({
        reveal,
        route,
        // A reloaded thread has no shell on the first render.
        thread: threadProfile === null ? undefined : makeThreadFixture(),
        delegatedUnderParent: new Set(),
        chosenProfile: profile,
        profileOf: () => threadProfile ?? "work",
      });
      expect(profile).toBe(listed);
    }
  });
});
