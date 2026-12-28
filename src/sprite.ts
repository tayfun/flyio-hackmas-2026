// What the app needs from the Fly Sprite it runs on. Off a Sprite, these do nothing.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The address of a connected Sprites connector. It adds the credential, so callers send none. */
export async function findGateway(connector: string): Promise<string | undefined> {
  const output = await spriteEnv("connectors", "find", connector);
  if (!output) return undefined;
  const found = JSON.parse(output);
  if (found.match === "connected") return found.connector.gateway_base_url;
  console.warn(`Connector "${connector}" is ${found.match}. ${JSON.stringify(found.next_step ?? "")}`);
  return undefined;
}

/** A Sprite sleeps after 30 quiet seconds, even while the agent works. */
export async function keepAwake(minutes: number): Promise<void> {
  await spriteEnv("keep-awake", "--for", `${minutes}m`);
}

export async function allowSleep(): Promise<void> {
  await spriteEnv("keep-awake", "--release");
}

async function spriteEnv(...args: string[]): Promise<string | undefined> {
  try {
    return (await run("sprite-env", args)).stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("sprite-env failed:", error);
    return undefined;
  }
}
