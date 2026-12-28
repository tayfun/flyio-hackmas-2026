// The sealed page each tile runs in. It has its own origin and no internet access, so
// tile code can only draw the data it is given. The approach comes from Pi Roam's HTML widgets
// (MIT, https://github.com/earendil-works/pi), with network access removed.

import { readFileSync } from "node:fs";
import type { Look } from "./design.ts";

const publicFile = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const STYLE = publicFile("tile.css");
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

export function framedTile(html: string, { variables }: Look): string {
  const look = Object.entries(variables).map(([name, value]) => `${name}: ${value};`).join(" ");
  return `<!doctype html><html><meta charset="utf-8"><style>:root { ${look} } ${STYLE}</style><script>${BRIDGE}</script>${html}`;
}
