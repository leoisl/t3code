import { createFileRoute } from "@tanstack/react-router";

import { NeedsMePage } from "../components/needsMe/NeedsMePage";

export const Route = createFileRoute("/_chat/needs-me")({
  validateSearch: (search: Record<string, unknown>): { readonly tab?: "away" } =>
    search.tab === "away" ? { tab: "away" } : {},
  component: NeedsMePage,
});
