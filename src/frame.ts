// The sealed page each agent tile runs in. It has its own origin and no internet access, so
// tile code can only draw the data it is given. The approach comes from Pi Roam's HTML widgets
// (MIT, https://github.com/earendil-works/pi), with network access removed.

import { readFileSync } from "node:fs";

const publicFile = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const STYLE = publicFile("theme.css") + publicFile("tile.css");
const BRIDGE = publicFile("bridge.js");

export const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  "sandbox allow-scripts",
].join("; ");

export function framedTile(html: string, theme: "day" | "night"): string {
  return `<!doctype html><html data-theme="${theme}"><meta charset="utf-8"><style>${STYLE}</style><script>${BRIDGE}</script>${html}`;
}
