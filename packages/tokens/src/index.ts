/**
 * The design tokens, for every Client. `theme.css` holds the same values as
 * CSS custom properties for the web; the iPhone app reads them from here.
 * A test keeps the two in step.
 */

export const colorNames = [
  "bg",
  "panel",
  "panel-2",
  "line",
  "fg",
  "muted",
  "accent",
  "accent-bg",
  "selected",
  "analyst",
  "verified",
  "to-check",
  "broken",
] as const;
export type ColorName = (typeof colorNames)[number];

export const colors: Record<"light" | "dark", Record<ColorName, string>> = {
  light: {
    bg: "#fbfbfc",
    panel: "#f3f4f6",
    "panel-2": "#ebedf0",
    line: "#e1e3e7",
    fg: "#16181d",
    muted: "#6b7280",
    accent: "#4f56d6",
    "accent-bg": "#e8e9fd",
    selected: "#eceef3",
    analyst: "#8a3fd1",
    verified: "#6b7280",
    "to-check": "#b26b00",
    broken: "#d03838",
  },
  dark: {
    bg: "#0c0d0f",
    panel: "#131418",
    "panel-2": "#1a1c21",
    line: "#24262c",
    fg: "#e4e5e8",
    muted: "#868b95",
    accent: "#8b93ff",
    "accent-bg": "#22244a",
    selected: "#1d1f26",
    analyst: "#c58bff",
    verified: "#868b95",
    "to-check": "#e5a83b",
    broken: "#f06a6a",
  },
};

/** Health is always a symbol and a colour, never colour alone. */
export const health = {
  verified: { symbol: "✓", color: "verified" },
  toCheck: { symbol: "?", color: "to-check" },
  broken: { symbol: "✗", color: "broken" },
} as const satisfies Record<string, { symbol: string; color: ColorName }>;

export const fonts = {
  /** The shell, lists and tables. */
  ui: "Inter Variable",
  /** Note text and documents in the viewer. */
  read: "Newsreader Variable",
  /** Figures and keys. */
  mono: "JetBrains Mono Variable",
} as const;

export const sizes = {
  ui: 13,
  read: 18.5,
} as const;
