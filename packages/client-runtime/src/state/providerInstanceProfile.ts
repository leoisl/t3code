import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";

export type ProviderInstanceProfile = "work" | "personal";

const PROVIDER_LABELS = new Set(Object.values(PROVIDER_DISPLAY_NAMES));

/** Whether the name is only the provider's, as is or told apart by the id: "Claude (pool)". */
function isProviderLabel(instanceId: string, displayName: string): boolean {
  const label = displayName.replace(/ \(([^()]+)\)$/, (tail, suffix: string) =>
    instanceId === suffix || instanceId.endsWith(`_${suffix}`) ? "" : tail,
  );
  return PROVIDER_LABELS.has(label);
}

/**
 * The sidebar profile an account belongs to: Personal when its name starts with "Personal", else
 * Work. An account without a name of its own, or a removed one, goes by its id, which holds the
 * name it was added with after the driver, as in `claudeAgent_personal_claude`.
 */
export function resolveProviderInstanceProfile(
  instanceId: string,
  displayName: string | undefined,
): ProviderInstanceProfile {
  const name = displayName?.trim();
  const isPersonal =
    name === undefined || isProviderLabel(instanceId, name)
      ? /^(?:[^_]*_)?personal/i.test(instanceId)
      : /^personal/i.test(name);
  return isPersonal ? "personal" : "work";
}
