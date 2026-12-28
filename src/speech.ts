// Reads text aloud with Deepgram, through its Sprites connector.

import { findGateway } from "./sprite.ts";

const VOICE = "aura-2-pandora-en"; // British

// Looked up once, because the page asks for it with every board. A new connector needs a restart.
const gateway = findGateway("deepgram");

export async function canSpeak(): Promise<boolean> {
  return Boolean(await gateway);
}

/** Returns an MP3. */
export async function speak(text: string): Promise<Buffer> {
  const response = await fetch(`${await gateway}/v1/speak?model=${VOICE}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Deepgram answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return Buffer.from(await response.arrayBuffer());
}
