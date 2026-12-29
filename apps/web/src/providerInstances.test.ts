import { resolveProviderInstanceProfile } from "@t3tools/client-runtime/state/provider-instance-profile";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  getDefaultProviderInstanceModel,
  isProviderInstancePickerReady,
  resolveDefaultProviderModelSelection,
  resolveProviderInstanceInitials,
  resolveSelectableProviderInstance,
} from "./providerInstances";
import { resolveNewThreadAccounts, resolveProfileModelSelection } from "./lib/newThreadProfile";
import { resolveThreadSidebarProfile } from "./sidebarProfile";
import { makeThreadFixture } from "./test-fixtures";

function provider(input: {
  provider: ProviderDriverKind;
  instanceId: string;
  enabled?: boolean;
  availability?: ServerProvider["availability"];
  displayName?: string;
  accentColor?: string;
  status?: ServerProvider["status"];
  models?: ServerProvider["models"];
  supportsTextGeneration?: boolean;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: input.provider,
    ...(input.supportsTextGeneration === undefined
      ? {}
      : { supportsTextGeneration: input.supportsTextGeneration }),
    ...(input.displayName ? { displayName: input.displayName } : {}),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    enabled: input.enabled ?? true,
    installed: true,
    version: null,
    status: input.status ?? "ready",
    ...(input.availability ? { availability: input.availability } : {}),
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: input.models ?? [],
    slashCommands: [],
    skills: [],
  };
}

const model = (slug: string, isCustom = false, isDefault = false) => ({
  slug,
  name: slug,
  isCustom,
  ...(isDefault ? { isDefault: true } : {}),
  capabilities: {},
});

describe("isProviderInstancePickerReady", () => {
  it("rejects a disabled instance even while its last probe status is ready", () => {
    const [entry] = deriveProviderInstanceEntries([
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: "codex",
        enabled: false,
      }),
    ]);

    expect(entry?.status).toBe("ready");
    expect(entry && isProviderInstancePickerReady(entry)).toBe(false);
  });

  it("offers a warning provider's models on its usable sub-providers only", () => {
    const backendModel = (slug: string, subProvider: string) => ({ ...model(slug), subProvider });
    const fx = (models: ServerProvider["models"]) => ({
      ...provider({
        provider: ProviderDriverKind.make("fx"),
        instanceId: "fx",
        status: "warning",
        models,
      }),
      subProviders: [
        { name: "Gateway" },
        { name: "Codex", unavailableReason: "Signed out. Run `fx login codex` on this machine." },
      ],
    });
    const ready = (snapshot: ServerProvider) =>
      deriveProviderInstanceEntries([snapshot]).map(isProviderInstancePickerReady)[0];

    expect(
      ready(fx([model("default", false, true), backendModel("openai/gpt-5.5", "Gateway")])),
    ).toBe(true);
    expect(ready(fx([model("default", false, true), backendModel("gpt-5.5", "Codex")]))).toBe(
      false,
    );
  });

  it("keeps offering the models a refresh retained when the catalog did not arrive in time", () => {
    const [entry] = deriveProviderInstanceEntries([
      {
        ...provider({
          provider: ProviderDriverKind.make("codex"),
          instanceId: "codex",
          status: "warning",
          models: [model("gpt-5.5", false, true), model("gpt-5.4")],
        }),
        message: "Codex did not return its model catalog in time.",
      },
    ]);

    expect(entry && isProviderInstancePickerReady(entry)).toBe(true);
    expect(
      entry && isProviderInstancePickerReady({ ...entry, models: [model("bailian", true)] }),
    ).toBe(true);
    expect(entry && isProviderInstancePickerReady({ ...entry, models: [] })).toBe(false);
  });

  it("offers a failed provider's models only while the server marks them retained", () => {
    const failed = provider({
      provider: ProviderDriverKind.make("codex"),
      instanceId: "codex",
      status: "error",
      models: [model("gpt-5.5", false, true)],
    });
    const ready = (snapshot: ServerProvider) =>
      deriveProviderInstanceEntries([snapshot]).map(isProviderInstancePickerReady)[0];

    expect(ready({ ...failed, modelsRetained: true })).toBe(true);
    expect(ready(failed)).toBe(false);
    expect(ready({ ...failed, status: "warning", auth: { status: "unknown" } })).toBe(false);
  });
});

describe("applyProviderInstanceSettings", () => {
  it("uses settings when a streamed snapshot still reports a disabled default as enabled", () => {
    const entries = deriveProviderInstanceEntries([
      provider({ provider: ProviderDriverKind.make("codex"), instanceId: "codex" }),
    ]);
    const [entry] = applyProviderInstanceSettings(
      entries,
      {
        providerInstances: {
          [ProviderInstanceId.make("codex")]: {
            driver: ProviderDriverKind.make("codex"),
            enabled: false,
          },
        },
        projectSettingsOverrides: {},
      },
      null,
    );

    expect(entry?.enabled).toBe(false);
  });
});

describe("resolveSelectableProviderInstance", () => {
  it("falls back to the first enabled and available instance", () => {
    const disabled = ProviderInstanceId.make("codex");
    const fallback = ProviderInstanceId.make("claudeAgent");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: disabled,
        enabled: false,
      }),
      provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: fallback }),
    ];

    expect(resolveSelectableProviderInstance(providers, disabled)).toBe(fallback);
  });

  it("prefers a ready instance over an enabled one whose driver cannot start", () => {
    const notInstalled = ProviderInstanceId.make("codex");
    const ready = ProviderInstanceId.make("claudeAgent");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: notInstalled,
        status: "error",
      }),
      provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: ready }),
    ];

    expect(resolveSelectableProviderInstance(providers, undefined)).toBe(ready);
  });

  it("keeps a requested instance even when its probe errored", () => {
    const requested = ProviderInstanceId.make("codex");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: requested,
        status: "error",
      }),
      provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: "claudeAgent" }),
    ];

    expect(resolveSelectableProviderInstance(providers, requested)).toBe(requested);
  });

  // regression: #4117 users without Codex got a broken default provider
  it("does not invent an errored instance as a new-user default", () => {
    const notInstalled = ProviderInstanceId.make("codex");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: notInstalled,
        status: "error",
      }),
    ];

    expect(resolveSelectableProviderInstance(providers, undefined)).toBeUndefined();
  });
});

describe("getDefaultProviderInstanceModel", () => {
  it("uses the instance's own models, not the default instance of the kind", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claude_openrouter",
        models: [model("openai/gpt-5.5", true), model("claude-opus-4-8")],
      }),
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("claude-sonnet-5")],
      }),
    ];

    expect(
      getDefaultProviderInstanceModel(providers, ProviderInstanceId.make("claude_openrouter")),
    ).toBe("claude-opus-4-8");
  });

  it("honors the instance's declared default before model-list order", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("claude-sonnet-5"), model("claude-opus-4-8", false, true)],
      }),
    ];

    expect(getDefaultProviderInstanceModel(providers, ProviderInstanceId.make("claudeAgent"))).toBe(
      "claude-opus-4-8",
    );
  });
});

describe("resolveDefaultProviderModelSelection", () => {
  // regression: #4117 users without Codex got a broken default provider
  it.each([["codex", "codex", "gpt-5.6"]])(
    "uses the only available %s instance",
    (driver, instanceId, modelSlug) => {
      const providers = [
        provider({
          provider: ProviderDriverKind.make(driver),
          instanceId,
          models: [model(modelSlug, false, true)],
        }),
      ];

      expect(resolveDefaultProviderModelSelection(providers, null)).toEqual({
        instanceId,
        model: modelSlug,
      });
    },
  );

  it("preserves a valid stored selection including its options", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("claude-opus-4-8")],
      }),
    ];
    const stored = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "custom-model",
      options: [{ id: "effort", value: "high" }],
    };

    expect(resolveDefaultProviderModelSelection(providers, stored)).toBe(stored);
  });

  it("replaces a stale stored instance with the first ready instance and its model", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: "codex",
        status: "warning",
        models: [model("gpt-5.6")],
      }),
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("claude-opus-4-8", false, true)],
      }),
    ];

    expect(
      resolveDefaultProviderModelSelection(providers, {
        instanceId: ProviderInstanceId.make("removed-provider"),
        model: "stale-model",
      }),
    ).toEqual({ instanceId: "claudeAgent", model: "claude-opus-4-8" });
  });

  it("returns no selection for empty, disabled, unavailable, or error-only profiles", () => {
    expect(resolveDefaultProviderModelSelection([], null)).toBeNull();
    expect(
      resolveDefaultProviderModelSelection(
        [
          provider({
            provider: ProviderDriverKind.make("codex"),
            instanceId: "codex",
            enabled: false,
          }),
        ],
        null,
      ),
    ).toBeNull();
    expect(
      resolveDefaultProviderModelSelection(
        [
          provider({
            provider: ProviderDriverKind.make("codex"),
            instanceId: "codex",
            availability: "unavailable",
          }),
        ],
        null,
      ),
    ).toBeNull();
    expect(
      resolveDefaultProviderModelSelection(
        [
          provider({
            provider: ProviderDriverKind.make("codex"),
            instanceId: "codex",
            status: "error",
          }),
        ],
        null,
      ),
    ).toBeNull();
  });
});

describe("resolveProviderInstanceInitials", () => {
  const acpInstance = (instanceId: string, displayName: string) =>
    provider({ provider: ProviderDriverKind.make("acpRegistry"), instanceId, displayName });

  it("tells same-logo siblings apart by the words that differ", () => {
    const entries = deriveProviderInstanceEntries([
      acpInstance("acpRegistry_owen", "Job Harness · Owen"),
      acpInstance("acpRegistry_angel", "Job Harness · Angel"),
    ]);

    expect(entries.map((entry) => resolveProviderInstanceInitials(entry, entries))).toEqual([
      "OW",
      "AN",
    ]);
  });

  // regression: #34507 a set name equal to the driver label was replaced by the instance id
  it("shows set names as they are and tells accounts that share one apart by instance id", () => {
    const codex = (instanceId: string, displayName: string, enabled = true) =>
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId,
        displayName,
        enabled,
      });
    const labels = (providers: ReadonlyArray<ServerProvider>) => {
      const entries = deriveProviderInstanceEntries(providers);
      return entries.map(
        (entry) => `${entry.displayName} ${resolveProviderInstanceInitials(entry, entries)}`,
      );
    };

    expect(labels([codex("codex", "Codex", false), codex("codex_pool", "Codex")])).toEqual([
      "Codex CO",
      "Codex CO",
    ]);
    expect(
      labels([codex("codex", "Codex"), codex("codex_2", "Codex"), codex("codex_work", "Work")]),
    ).toEqual(["Codex CO", "Codex (2) C2", "Work WO"]);
    // Old threads can belong to accounts that are all switched off.
    expect(labels([codex("codex", "Codex", false), codex("codex_2", "Codex", false)])).toEqual([
      "Codex CO",
      "Codex (2) C2",
    ]);
  });

  it("gives two groups of colliding siblings different pairs", () => {
    const entries = deriveProviderInstanceEntries([
      acpInstance("acpRegistry_job_owen", "Job Harness · Owen"),
      acpInstance("acpRegistry_job_angel", "Job Harness · Angel"),
      acpInstance("acpRegistry_build_owen", "Build Harness · Owen"),
      acpInstance("acpRegistry_build_angel", "Build Harness · Angel"),
    ]);

    expect(entries.map((entry) => resolveProviderInstanceInitials(entry, entries))).toEqual([
      "OW",
      "AN",
      "BO",
      "BA",
    ]);
  });
});

describe("resolveThreadSidebarProfile", () => {
  it("goes by the running account's name, or its id once the account is removed", () => {
    const providers = new Map([
      [
        "local",
        new Map([
          ["claudeAgent", { displayName: "Claude" }],
          ["antigravity", { displayName: "personal Antigravity" }],
          ["claudeAgent_personal", { displayName: "Kapta" }],
        ]),
      ],
    ]);
    const profileOf = (selected: string, running?: string, environment = "local") =>
      resolveThreadSidebarProfile(providers, {
        environmentId: EnvironmentId.make(environment),
        modelSelection: { instanceId: ProviderInstanceId.make(selected), model: "model" },
        runtime:
          running === undefined
            ? null
            : {
                status: "running",
                activeRunId: null,
                providerInstanceId: ProviderInstanceId.make(running),
                providerName: null,
                lastError: null,
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
      });

    expect(profileOf("claudeAgent")).toBe("work");
    expect(profileOf("antigravity")).toBe("personal");
    expect(profileOf("claudeAgent_personal")).toBe("work");
    expect(profileOf("claudeAgent", "antigravity")).toBe("personal");
    expect(profileOf("claudeAgent_personal_claude", undefined, "removed")).toBe("personal");
    expect(profileOf("claudeAgent", undefined, "removed")).toBe("work");
  });

  it("goes by the id of an account that is only called like its provider", () => {
    const account = (driver: string, instanceId: string, displayName = "") =>
      provider({ provider: ProviderDriverKind.make(driver), instanceId, displayName });
    const entries = deriveProviderInstanceEntries([
      account("claudeAgent", "claudeAgent"),
      account("codex", "codex"),
      account("claudeAgent", "personal-claude"),
      account("codex", "personal_codex"),
      account("claudeAgent", "claudeAgent_personal_claude"),
      account("claudeAgent", "claude_work", "Claude"),
      account("claudeAgent", "claudeAgent_personal_office", "Office Claude"),
      account("claudeAgent", "claude_work_2", "Personal Claude"),
      account("grok", "personal_grok"),
    ]);

    expect(
      entries.map(
        ({ instanceId, displayName }) =>
          `${displayName}: ${resolveProviderInstanceProfile(instanceId, displayName)}`,
      ),
    ).toEqual([
      "Claude: work",
      "Codex: work",
      "Claude (personal-claude): personal",
      "Codex (personal_codex): personal",
      "Claude (personal_claude): personal",
      "Claude (claude_work): work",
      "Office Claude: work",
      "Personal Claude: personal",
      "Grok Build (legacy ACP): personal",
    ]);
  });
});

describe("resolveNewThreadAccounts", () => {
  const account = (instanceId: string, displayName: string, enabled = true) =>
    provider({
      provider: ProviderDriverKind.make(instanceId.split("_")[0]!),
      instanceId,
      displayName,
      enabled,
      models: [],
    });
  const all = [
    account("codex", "Codex"),
    account("claudeAgent", "Claude"),
    account("claudeAgent_me", "Personal Claude"),
    account("claudeAgent_old", "Personal Claude 2", false),
  ];
  const work = all.slice(0, 2);
  // Signed out, off, and one that works.
  const broken = [
    { ...all[0]!, status: "error" as const },
    { ...all[1]!, enabled: false },
    all[2]!,
  ];
  const ids = (entries: ReadonlyArray<{ readonly instanceId: string }>) =>
    entries.map(({ instanceId }) => instanceId).join(" ");
  const [everything, atWork, atHome] = [
    "codex claudeAgent claudeAgent_me claudeAgent_old",
    "codex claudeAgent",
    "claudeAgent_me claudeAgent_old",
  ];

  it.each<
    [string, "all" | "work" | "personal", string | null, typeof all, string, string, object?]
  >([
    ["every account in All projects", "all", null, all, everything, everything],
    [
      "every account there, and runs on one of the stored account's profile while that is off",
      "all",
      "claudeAgent_old",
      all,
      everything,
      atHome,
    ],
    [
      "the profile's, and runs on one of the stored account's profile when that is gone",
      "personal",
      "codex_gone",
      all,
      atHome,
      atWork,
    ],
    [
      "every account there, and waits when the only one of the profile is gone",
      "all",
      "claudeAgent_personal_gone",
      work,
      atWork,
      atWork,
      { awaitedProfile: "personal" },
    ],
    ["those of the profile", "work", null, all, atWork, atWork],
    [
      "the profile's, and runs on the other one's that it stores",
      "personal",
      "codex",
      all,
      atHome,
      atWork,
    ],
    [
      "the profile's, and runs on another one of the stored account's profile while that is off",
      "work",
      "claudeAgent_old",
      all,
      atWork,
      atHome,
    ],
    [
      "the profile's, and runs on the first of the other profile that came on",
      "work",
      "personal_undecided",
      all,
      atWork,
      atHome,
    ],
    [
      "the profile's, and waits for the other profile while that has none",
      "work",
      "personal_undecided",
      work,
      atWork,
      atWork,
      { awaitedProfile: "personal" },
    ],
    [
      "every account there, and waits while the stored account's profile has none that works",
      "all",
      "claudeAgent",
      broken,
      "codex claudeAgent claudeAgent_me",
      "codex claudeAgent claudeAgent_me",
      { awaitedProfile: "work" },
    ],
    [
      "the profile's, and waits then, too",
      "personal",
      "claudeAgent",
      broken,
      "claudeAgent_me",
      "claudeAgent_me",
      { awaitedProfile: "work" },
    ],
    [
      "the profile's, and stays on a stored one that is on but signed out",
      "personal",
      "codex",
      broken,
      "claudeAgent_me",
      atWork,
    ],
    [
      "none when the profile has no account",
      "personal",
      null,
      work,
      "",
      "",
      { missingProfile: "personal" },
    ],
    [
      "none also when it stores one of the other profile",
      "personal",
      "codex",
      work,
      "",
      "",
      { missingProfile: "personal" },
    ],
    [
      "none that can run when the only one is off",
      "personal",
      null,
      [...work, all[3]!],
      "claudeAgent_old",
      "",
      { missingProfile: "personal" },
    ],
    ["nothing yet while the accounts load", "personal", null, [], "", ""],
    ["nothing then in All projects, and waits for no profile", "all", "codex", [], "", ""],
  ])("offers %s", (_, profile, stored, accounts, offered, runnable, waits) => {
    const found = resolveNewThreadAccounts({
      profile,
      stored: stored === null ? null : ProviderInstanceId.make(stored),
      entries: deriveProviderInstanceEntries(accounts),
    });
    expect({ ...found, offered: ids(found.offered), runnable: ids(found.runnable) }).toEqual({
      offered,
      runnable,
      missingProfile: null,
      awaitedProfile: null,
      ...waits,
    });
  });
});

describe("resolveProfileModelSelection", () => {
  const account = (instanceId: string, displayName: string, enabled = true) =>
    provider({
      provider: ProviderDriverKind.make(instanceId.split("_")[0]!),
      instanceId,
      displayName,
      enabled,
      models: [model(`${instanceId}-default`)],
    });
  const entries = deriveProviderInstanceEntries([
    account("codex", "Codex"),
    account("claudeAgent", "Claude"),
    account("antigravity", "Personal Antigravity", false),
    account("claudeAgent_me", "Personal Claude"),
  ]);
  const thread = (instanceId: string, day: number, byAgent = false) =>
    makeThreadFixture({
      modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model: "last" },
      createdAt: `2026-01-0${day}T00:00:00.000Z`,
      latestUserAuthoredMessageAt: byAgent ? null : `2026-01-0${day}T00:00:00.000Z`,
    });
  const resolve = (
    profile: "work" | "personal",
    startsOn: string,
    overrides: Partial<Parameters<typeof resolveProfileModelSelection>[0]> = {},
  ) =>
    resolveProfileModelSelection({
      profile,
      startsOn: ProviderInstanceId.make(startsOn),
      entries,
      threads: [
        thread("codex", 1),
        thread("claudeAgent", 2),
        thread("claudeAgent_me", 3),
        thread("codex", 4, true),
      ],
      pickedModels: {},
      ...overrides,
    });

  it("keeps an account of the profile, and else takes the one the user last wrote with there", () => {
    expect(resolve("work", "codex")).toBeNull();
    expect(resolve("work", "claudeAgent_me")).toEqual({
      instanceId: "claudeAgent",
      model: "last",
    });
  });

  it("takes an account that is on when the user has not written with any", () => {
    expect(resolve("personal", "codex", { threads: [] })).toEqual({
      instanceId: "claudeAgent_me",
      model: "claudeAgent_me-default",
    });
  });

  it("stays undecided rather than leave a profile that has no account on", () => {
    const off = entries.filter(({ instanceId }) => instanceId !== "claudeAgent_me");
    const undecided = resolve("personal", "codex", { entries: off });
    expect(undecided?.instanceId).toBe("personal_undecided");
    for (const kept of [undecided!.instanceId, "antigravity"])
      expect(resolve("personal", kept, { entries: off })).toBeNull();
  });

  it("goes by the threads alone until the accounts load", () => {
    expect(
      resolve("personal", "codex", {
        entries: null,
        threads: [thread("claudeAgent_personal", 1)],
      }),
    ).toEqual({ instanceId: "claudeAgent_personal", model: "last" });
  });
});
