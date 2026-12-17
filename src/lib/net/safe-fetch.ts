// Fetch a page for the watchlist check without letting a user point the server at its own network.
// Anyone with an account can save any URL to their watchlist and the cron job then requests it, so each request:
//   - must be https on port 443, with no user:password in the address;
//   - must not name a private, loopback, link-local or otherwise non-public host or address;
//   - resolves its host through a lookup that refuses non-public addresses AT CONNECT TIME, so a name that
//     answers with a public address first and a private one later (DNS rebinding) is still refused;
//   - follows redirects itself, applying all of the above to every hop (at most 5);
//   - gives up after a timeout and reads at most a fixed number of bytes.
// Server-only (node:https, node:dns).
import { lookup as dnsLookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

function v4Octets(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n >= 0 && n <= 255) ? o : null;
}

function isPublicV4(o: number[]): boolean {
  const [a, b, c] = o;
  if (a === 0 || a === 10 || a === 127) return false; // this network, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF protocol, documentation
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay
  if (a === 192 && b === 168) return false; // private
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // documentation
  if (a === 203 && b === 0 && c === 113) return false; // documentation
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

/** Expands an IPv6 address to 8 16-bit groups, or null if it isn't one. */
function v6Groups(ip: string): number[] | null {
  let s = ip.split("%")[0].toLowerCase();
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (tail) {
    const o = v4Octets(tail[1]);
    if (!o) return null;
    s = s.slice(0, -tail[1].length) + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill("0"), ...rest];
  if (all.length !== 8) return null;
  const nums = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

/** True only for an address on the public internet. Anything that can't be read is not public. */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const o = v4Octets(ip);
    return !!o && isPublicV4(o);
  }
  if (kind === 6) {
    const g = v6Groups(ip);
    if (!g) return false;
    const embedded = (hi: number, lo: number) => isPublicV4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
    if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return embedded(g[6], g[7]); // ::ffff:a.b.c.d, ::a.b.c.d, and :: and ::1 (which read as 0.0.0.x)
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return embedded(g[6], g[7]); // 64:ff9b::/96 (NAT64)
    if (g[0] === 0x2002) return embedded(g[1], g[2]); // 6to4
    if (g[0] === 0x2001 && g[1] === 0) return false; // Teredo
    if (g[0] === 0x2001 && g[1] === 0xdb8) return false; // documentation
    if ((g[0] & 0xfe00) === 0xfc00) return false; // unique local
    if ((g[0] & 0xffc0) === 0xfe80) return false; // link-local
    if ((g[0] & 0xff00) === 0xff00) return false; // multicast
    if (g[0] === 0x2001 && g[1] === 0x2 && g[2] === 0) return false; // benchmarking 2001:2::/48
    if (g[0] === 0x2001 && g[1] >= 0x10 && g[1] <= 0x2f) return false; // ORCHID / ORCHIDv2 2001:10::/28, 2001:20::/28
    if (g[0] === 0x3fff && g[1] <= 0x0fff) return false; // documentation 3fff::/20
    return (g[0] & 0xe000) === 0x2000; // only global unicast 2000::/3 is public
  }
  return false;
}

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".lan", ".home", ".corp", ".intranet", ".private"];

/** Checks the address itself: scheme, port, credentials and the host's name (before any lookup). Returns the URL. */
export function checkUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = typeof raw === "string" ? new URL(raw) : raw;
  } catch {
    throw new UnsafeUrlError("not a valid URL");
  }
  if (url.protocol !== "https:") throw new UnsafeUrlError("only https is allowed");
  if (url.username || url.password) throw new UnsafeUrlError("credentials in the URL are not allowed");
  if (url.port && url.port !== "443") throw new UnsafeUrlError("only port 443 is allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) throw new UnsafeUrlError("no host");
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new UnsafeUrlError("address is not public");
  } else {
    if (host === "localhost" || !host.includes(".") || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw new UnsafeUrlError("host is not public");
    // Numeric shorthands such as 0x7f.1 or 2130706433 are parsed by URL into an IPv4 address already; anything left must be a name.
    if (/^[0-9.]+$/.test(host) || /^0x/i.test(host)) throw new UnsafeUrlError("host is not public");
  }
  return url;
}

type Resolver = (host: string, cb: (err: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void) => void;

/** A `lookup` for https.request that only ever returns public addresses. */
export function makeSafeLookup(resolve: Resolver = (host, cb) => dnsLookup(host, { all: true }, cb)) {
  return (host: string, options: { all?: boolean; family?: number | string }, callback: (...args: unknown[]) => void) => {
    resolve(host, (err, addresses) => {
      if (err) return callback(err);
      const ok = addresses.filter((a) => isPublicAddress(a.address));
      if (ok.length === 0 || ok.length !== addresses.length) {
        const e: NodeJS.ErrnoException = new UnsafeUrlError("host resolves to a non-public address");
        e.code = "EUNSAFE";
        return callback(e);
      }
      if (options?.all) return callback(null, ok);
      return callback(null, ok[0].address, ok[0].family);
    });
  };
}

export type Hop = { status: number; location: string | null; body: Buffer };
export type HopFn = (url: URL, o: { timeoutMs: number; maxBytes: number }) => Promise<Hop>;

/** One request, no redirect following, at most maxBytes of body, connecting only to public addresses. */
export const httpsHop: HopFn = (url, { timeoutMs, maxBytes }) =>
  new Promise<Hop>((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: "GET",
        timeout: timeoutMs,
        // Identity encoding keeps the body readable without a decompression step that could expand a small reply a lot.
        headers: { "accept-encoding": "identity", accept: "*/*", "user-agent": "node" },
        lookup: makeSafeLookup() as never,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new UnsafeUrlError("response is too large"));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, location: (res.headers.location as string | undefined) ?? null, body: Buffer.concat(chunks) }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timed out")));
    // The socket timeout only measures silence; this one is wall-clock, so a slow trickle cannot hold the batch open.
    const deadline = setTimeout(() => req.destroy(new Error("timed out")), timeoutMs);
    req.on("close", () => clearTimeout(deadline));
    req.on("error", reject);
    req.end();
  });

export type SafeFetchResult = { status: number; text: string; finalUrl: string };

/** GET a page as text, applying every rule above to the first request and to each redirect. */
export async function safeFetchText(
  rawUrl: string,
  opts: { timeoutMs?: number; maxBytes?: number; maxRedirects?: number; hop?: HopFn } = {},
): Promise<SafeFetchResult> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? 8_000_000;
  const maxRedirects = opts.maxRedirects ?? 5;
  const hop = opts.hop ?? httpsHop;
  let url = checkUrl(rawUrl);
  const endsAt = Date.now() + timeoutMs; // one deadline for the whole chain of redirects
  for (let i = 0; i <= maxRedirects; i++) {
    const left = endsAt - Date.now();
    if (left <= 0) throw new Error("timed out");
    const res = await hop(url, { timeoutMs: left, maxBytes });
    if (res.status >= 300 && res.status < 400 && res.location) {
      let next: URL;
      try {
        next = new URL(res.location, url);
      } catch {
        throw new UnsafeUrlError("bad redirect");
      }
      url = checkUrl(next);
      continue;
    }
    return { status: res.status, text: new TextDecoder("utf-8").decode(res.body), finalUrl: url.toString() };
  }
  throw new UnsafeUrlError("too many redirects");
}
