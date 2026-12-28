// How a dashboard looks. The agent picks a few colours and styles; the rest is worked out here,
// so any design it comes up with stays readable, without asking it to try again.

export const TITLE_FONTS = {
  clean: '"Avenir Next", "Segoe UI Variable Display", "Segoe UI", Ubuntu, Cantarell, system-ui, sans-serif',
  geometric: 'Avenir, Montserrat, Corbel, "URW Gothic", sans-serif',
  rounded: 'ui-rounded, "Arial Rounded MT Bold", Quicksand, Comfortaa, Nunito, Ubuntu, sans-serif',
  condensed: '"Avenir Next Condensed", Bahnschrift, "Roboto Condensed", "Nimbus Sans Narrow", "Arial Narrow", sans-serif',
  serif: '"Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, "Noto Serif", serif',
  elegant: 'Didot, "Bodoni MT", "Noto Serif Display", "Playfair Display", "Noto Serif", serif',
  slab: 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", serif',
  mono: 'ui-monospace, "Cascadia Code", Menlo, Consolas, "DejaVu Sans Mono", monospace',
};
const BODY_FONT = '"Avenir Next", "Segoe UI Variable Text", "Segoe UI", Ubuntu, Cantarell, system-ui, sans-serif';

export const PATTERNS = ["none", "glow", "dots", "grid", "stripes"] as const;
export const PANELS = ["solid", "glass", "outline", "shadow"] as const;

/** Colours are written as #rrggbb. */
export type Palette = { background: string[]; panel: string; ink: string; accents: string[] };
export type Design = {
  name: string;
  titleFont: keyof typeof TITLE_FONTS;
  pattern: (typeof PATTERNS)[number];
  panels: (typeof PANELS)[number];
  /** Corner radius in pixels. */
  radius: number;
  day: Palette;
  night: Palette;
  /** Wikipedia article whose photo is shown at the top. The city itself if there is none. */
  picture?: string;
};
export type Theme = "day" | "night";

/** Morning sky by day, city lights by night. Shown until the agent has chosen something. */
const DEFAULT_DESIGN: Design = {
  name: "Open sky",
  titleFont: "geometric",
  pattern: "glow",
  panels: "glass",
  radius: 18,
  day: {
    background: ["#9fd3ff", "#d8ecff", "#ffe3bd"],
    panel: "#ffffff", ink: "#0f2540", accents: ["#0a5bd3", "#d9480f", "#0b7a5a"],
  },
  night: {
    background: ["#070b24", "#1a1c52", "#51295f"],
    panel: "#141a3a", ink: "#eef1ff", accents: ["#ffd166", "#7cc8ff", "#ff8fa3"],
  },
};

const STATUS = {
  light: { good: "#0aac23", warning: "#fbb315", serious: "#f18a59", critical: "#dc3c3d" },
  dark: { good: "#3ddc68", warning: "#ffc531", serious: "#ff9a66", critical: "#ff6b6b" },
};

export type Look = { theme: Theme; pattern: string; panels: string; variables: Record<string, string> };

/** Everything the page and the tiles need to draw a design. */
export function lookOf(design: Design = DEFAULT_DESIGN, theme: Theme): Look {
  const { background, panel, ink, accents } = design[theme];
  const isDark = luminance(panel) < 0.3;
  const text = readable(ink, [panel], 7);
  const onGround = readable(ink, background, 4.5);
  const [accent, accent2, accent3] = [0, 1, 2].map((index) => readable(accents[index % accents.length]!, [panel], 3.5));
  const status = Object.entries(STATUS[isDark ? "dark" : "light"]).map(([name, colour]) => [`--${name}`, readable(colour, [panel], 3)]);
  return {
    theme,
    pattern: design.pattern,
    panels: design.panels,
    variables: {
      "color-scheme": isDark ? "dark" : "light",
      "--ground": `linear-gradient(165deg, ${(background.length > 1 ? background : [...background, ...background]).map((colour) => mix(colour, colour, 0)).join(", ")})`,
      "--on-ground": onGround,
      "--panel": mix(panel, panel, 0),
      "--ink": text,
      "--muted": readable(mix(text, panel, 0.35), [panel], 4.5),
      "--line": mix(text, panel, 0.84),
      "--accent": accent!,
      "--accent-2": accent2!,
      "--accent-3": accent3!,
      "--on-accent": textOn(accent!),
      ...Object.fromEntries(status),
      "--radius": `${Math.min(32, Math.max(0, Math.round(design.radius)))}px`,
      "--font": BODY_FONT,
      "--title-font": TITLE_FONTS[design.titleFont] ?? TITLE_FONTS.clean,
    },
  };
}

/** Black or white, whichever is easier to read on a colour. */
export function textOn(colour: string): string {
  return contrast("#ffffff", colour) >= contrast("#000000", colour) ? "#ffffff" : "#000000";
}

/** Moves a colour towards black or white until it stands out from every background. */
function readable(colour: string, backgrounds: string[], ratio: number): string {
  const worst = (candidate: string) => Math.min(...backgrounds.map((background) => contrast(candidate, background)));
  const target = worst("#ffffff") > worst("#000000") ? "#ffffff" : "#000000";
  for (let share = 0; share < 1; share += 0.1) {
    const candidate = mix(colour, target, share);
    if (worst(candidate) >= ratio) return candidate;
  }
  return target;
}

function channels(colour: string): number[] {
  if (!/^#[0-9a-f]{6}$/i.test(colour)) throw new Error(`"${colour}" isn't a colour like #1a2b3c`);
  return [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
}

function mix(from: string, to: string, share: number): string {
  const end = channels(to);
  return `#${channels(from).map((value, index) => Math.round(value + (end[index]! - value) * share).toString(16).padStart(2, "0")).join("")}`;
}

/** Relative luminance and contrast, as the web accessibility guidelines define them. */
function luminance(colour: string): number {
  const [red, green, blue] = channels(colour).map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

export function contrast(one: string, other: string): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light! + 0.05) / (dark! + 0.05);
}
