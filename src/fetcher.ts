// The only code that fetches URLs chosen by the agent. Everything it returns is untrusted.
//
// Connector gateways need no key, so a fetch from this machine to a gateway would act as the
// user. That is why private addresses and Fly's own hosts are refused, on every redirect too.

import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;
const BLOCKED_DOMAINS = ["localhost", "local", "internal", "sprites.dev", "sprites.app", "fly.io", "fly.dev"];

const privateAddresses = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) {
  privateAddresses.addSubnet(network, prefix, "ipv4");
}

export type Fetched = { contentType: string; data: unknown };

/** Throws with a reason if the URL may not be fetched. */
export function checkUrl(input: string): URL {
  const url = new URL(input);
  if (url.protocol !== "https:") throw new Error("Only https URLs are allowed");
  if (url.port || url.username || url.password) throw new Error("URLs can't contain a port or a login");
  const host = url.hostname.replace(/\.$/, "");
  if (isIP(host.replace(/^\[|\]$/g, ""))) throw new Error("Use a host name, not an IP address");
  if (BLOCKED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    throw new Error(`${host} is not allowed`);
  }
  return url;
}

export function isPublicAddress(address: string): boolean {
  return isIP(address) === 4 && !privateAddresses.check(address, "ipv4");
}

/** Fetches public https data. JSON is parsed; anything else comes back as text. */
export async function fetchPublic(input: string): Promise<Fetched> {
  const { contentType, body } = await follow(input);
  return { contentType, data: parseBody(body.toString("utf8")) };
}

/** Fetches a public https photo. SVG is left out, because it can contain scripts. */
export async function fetchImage(input: string): Promise<{ contentType: string; body: Buffer }> {
  const { contentType, body } = await follow(input);
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"].includes(type)) throw new Error("That isn't a photo");
  return { contentType: type, body };
}

async function follow(input: string): Promise<RawResponse> {
  let url = checkUrl(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const answer = await get(url);
    const { status, location, body } = answer;
    if (status >= 300 && status < 400 && location) {
      url = checkUrl(new URL(location, url).href);
      continue;
    }
    if (status !== 200) throw new Error(`${url.host} answered ${status}: ${body.toString("utf8").slice(0, 200)}`);
    return answer;
  }
  throw new Error("Too many redirects");
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

type RawResponse = { status: number; location?: string; contentType: string; body: Buffer };

function get(url: URL): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        headers: { "user-agent": "life-dashboard/0.1", accept: "application/json, */*;q=0.5", "accept-encoding": "identity" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        // Checking inside the connection's own lookup leaves no gap for the address to change.
        lookup: (host, options, done) =>
          lookup(host, { ...options, family: 4, all: true }, (error, addresses) => {
            if (error) return done(error, "", 4);
            const blocked = addresses.find(({ address }) => !isPublicAddress(address));
            if (blocked || !addresses[0]) return done(new Error(`${host} is not a public address`), "", 4);
            if (options.all) done(null, addresses);
            else done(null, addresses[0].address, 4);
          }),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) response.destroy(new Error("The response is larger than 2 MB"));
          else chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            location: response.headers.location,
            contentType: response.headers["content-type"] ?? "",
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}
