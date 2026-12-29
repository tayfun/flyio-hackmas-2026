// Runs the app and a headless Chrome for the browser tests. Nothing here touches the real dashboard's data.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

const HOME = { label: "Trafalgar Square, London", city: "London", country: "United Kingdom", lat: 51.508, lon: -0.128 };

/** Resolves with the first match in what the program prints. */
function waitForOutput(program: ChildProcess, pattern: RegExp): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = "";
    const read = (chunk: Buffer) => {
      output += chunk;
      const match = output.match(pattern);
      if (match) resolve(match[1]!);
    };
    program.stdout!.on("data", read);
    program.stderr!.on("data", read);
    program.on("error", reject);
    program.on("exit", () => reject(new Error(`${program.spawnfile} stopped early:\n${output}`)));
  });
}

/** Starts the app with London as its city, and without an AI model, so it can't build anything. Returns its address. */
export async function startApp(t: TestContext, port: number): Promise<string> {
  const env = { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "life-data-")), MODEL: "anthropic/none" };
  const app = spawn(process.execPath, ["src/server.ts"], { env });
  t.after(() => app.kill());
  const address = await waitForOutput(app, /Life Happens is on (\S+)/);
  const response = await fetch(`${address}/api/home`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: address },
    body: JSON.stringify(HOME),
  });
  if (!response.ok) throw new Error(`Couldn't set the home: ${await response.text()}`);
  return address;
}

/** Each page gets a browser of its own, because Chrome pauses a page that's behind another. `before` runs ahead of the app. */
export async function openPage(t: TestContext, address: string, { width, height, before = "" }: { width: number; height: number; before?: string }) {
  const profile = mkdtempSync(join(tmpdir(), "life-chrome-"));
  const chrome = spawn(process.env.CHROME ?? "google-chrome", [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ]);
  t.after(() => chrome.kill());
  const browser = new URL(await waitForOutput(chrome, /DevTools listening on (\S+)/));
  const target = await (await fetch(`http://${browser.host}/json/new?about:blank`, { method: "PUT" })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  t.after(() => socket.close());

  let lastId = 0;
  const waiting = new Map<number, (message: any) => void>();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  const send = (method: string, params = {}) =>
    new Promise<any>((resolve, reject) => {
      waiting.set(++lastId, ({ result, error }) => (error ? reject(new Error(`${method}: ${error.message}`)) : resolve(result)));
      socket.send(JSON.stringify({ id: lastId, method, params }));
    });

  /** Runs code in the page and returns its value. */
  const run = async (expression: string): Promise<any> => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async (condition: string, seconds = 20) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(50)) if (await run(condition)) return;
    throw new Error(`Still not true after ${seconds} seconds: ${condition}`);
  };

  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  await send("Page.navigate", { url: address });
  return { run, until };
}
