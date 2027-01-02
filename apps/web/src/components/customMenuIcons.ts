import { createLucideIcon } from "lucide-react";

/** Lucide's drawings of the icons that only our menu items use, as `contextMenuFallback` needs them. */
export const CUSTOM_MENU_ICON_PATHS: Record<
  string,
  ReadonlyArray<{ tag: "path" | "rect"; attrs: Record<string, string> }>
> = {
  "bell-off": [
    { tag: "path", attrs: { d: "M10.268 21a2 2 0 0 0 3.464 0" } },
    {
      tag: "path",
      attrs: {
        d: "M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742",
      },
    },
    { tag: "path", attrs: { d: "m2 2 20 20" } },
    { tag: "path", attrs: { d: "M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05" } },
  ],
  "bell-ring": [
    { tag: "path", attrs: { d: "M10.268 21a2 2 0 0 0 3.464 0" } },
    { tag: "path", attrs: { d: "M22 8c0-2.3-.8-4.3-2-6" } },
    {
      tag: "path",
      attrs: {
        d: "M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326",
      },
    },
    { tag: "path", attrs: { d: "M4 2C2.8 3.7 2 5.7 2 8" } },
  ],
  "columns-2": [
    { tag: "rect", attrs: { width: "18", height: "18", x: "3", y: "3", rx: "2" } },
    { tag: "path", attrs: { d: "M12 3v18" } },
  ],
  "arrow-up-right": [
    { tag: "path", attrs: { d: "M7 7h10v10" } },
    { tag: "path", attrs: { d: "M7 17 17 7" } },
  ],
};

/** The same icons for the command palette. */
export const CUSTOM_MENU_ICONS = Object.fromEntries(
  Object.entries(CUSTOM_MENU_ICON_PATHS).map(([name, shapes]) => [
    name,
    createLucideIcon(
      name,
      shapes.map(({ tag, attrs }, index) => [tag, { ...attrs, key: String(index) }]),
    ),
  ]),
);
