import assert from "node:assert/strict";
import test from "node:test";
import { checkUrl, isPublicAddress, makeSafeLookup, safeFetchText, UnsafeUrlError, type HopFn } from "./safe-fetch";

test("public addresses pass, private and special ones do not (IPv4)", () => {
  for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "11.0.0.1", "100.63.255.255", "198.20.0.1"]) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of ["0.0.0.0", "10.0.0.1", "127.0.0.1", "127.255.255.254", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1", "100.127.0.1", "192.0.0.1", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.5", "224.0.0.1", "240.0.0.1", "255.255.255.255"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
});

test("public addresses pass, private and special ones do not (IPv6)", () => {
  for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001:81b::200e"]) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of ["::", "::1", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "2001:db8::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::ffff:127.0.0.1", "::ffff:10.1.2.3", "::ffff:169.254.169.254", "::ffff:7f00:1", "64:ff9b::a00:1", "2001:2::1", "2001:20::1", "3fff::1", "3fff:fff::1", "2002:7f00:1::1", "fec0::1"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  assert.equal(isPublicAddress("::ffff:8.8.8.8"), true);
  assert.equal(isPublicAddress("64:ff9b::808:808"), true);
});

test("things that are not addresses are not public", () => {
  for (const v of ["", "example.com", "999.1.1.1", "1.2.3", "gggg::1"]) assert.equal(isPublicAddress(v), false, v);
});

test("checkUrl allows an ordinary https address", () => {
  assert.equal(checkUrl("https://careers.example.com/jobs?id=1").hostname, "careers.example.com");
  assert.equal(checkUrl("https://careers.example.com:443/x").port, "");
  assert.equal(checkUrl("https://8.8.8.8/").hostname, "8.8.8.8");
});

test("checkUrl refuses everything that could reach the server's own network", () => {
  const bad = [
    "http://example.com/", "ftp://example.com/", "file:///etc/passwd", "javascript:alert(1)", "not a url", "",
    "https://example.com:8443/", "https://example.com:22/", "https://user:pw@example.com/", "https://user@example.com/",
    "https://localhost/", "https://LOCALHOST./", "https://app.localhost/", "https://printer.local/", "https://db.internal/", "https://intranet/", "https://corp.lan/",
    "https://127.0.0.1/", "https://10.0.0.5/", "https://169.254.169.254/latest/meta-data/", "https://[::1]/", "https://[fd00::1]/", "https://[::ffff:127.0.0.1]/",
    "https://2130706433/", "https://0x7f000001/", "https://0177.0.0.1/", "https://127.1/", "https://0/",
  ];
  for (const u of bad) assert.throws(() => checkUrl(u), UnsafeUrlError, u);
});

test("the connect-time lookup refuses names that resolve to a private address, even mixed with public ones", async () => {
  const run = (addresses: { address: string; family: number }[], all = false) =>
    new Promise<{ err: unknown; res: unknown[] }>((resolve) => {
      const lookup = makeSafeLookup((_h, cb) => cb(null, addresses));
      lookup("example.com", { all }, (err: unknown, ...res: unknown[]) => resolve({ err, res }));
    });
  const pub = await run([{ address: "93.184.216.34", family: 4 }]);
  assert.equal(pub.err, null);
  assert.deepEqual(pub.res, ["93.184.216.34", 4]);
  assert.deepEqual((await run([{ address: "93.184.216.34", family: 4 }], true)).res, [[{ address: "93.184.216.34", family: 4 }]]);
  assert.ok((await run([{ address: "127.0.0.1", family: 4 }])).err instanceof UnsafeUrlError);
  assert.ok((await run([{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.1", family: 4 }], true)).err instanceof UnsafeUrlError);
  assert.ok((await run([{ address: "::1", family: 6 }])).err instanceof UnsafeUrlError);
  assert.ok((await run([])).err instanceof UnsafeUrlError);
  const failing = new Promise<unknown>((resolve) => makeSafeLookup((_h, cb) => cb(Object.assign(new Error("nx"), { code: "ENOTFOUND" }), []))("x.example", {}, (e: unknown) => resolve(e)));
  assert.equal((await failing as { code: string }).code, "ENOTFOUND");
});

const ok = (text: string): Awaited<ReturnType<HopFn>> => ({ status: 200, location: null, body: Buffer.from(text) });

test("safeFetchText returns the page text and the final address", async () => {
  const r = await safeFetchText("https://example.com/jobs", { hop: async () => ok("héllo") });
  assert.deepEqual([r.status, r.text, r.finalUrl], [200, "héllo", "https://example.com/jobs"]);
});

test("safeFetchText follows redirects and checks every hop", async () => {
  const seen: string[] = [];
  const hop: HopFn = async (u) => {
    seen.push(u.toString());
    if (u.pathname === "/a") return { status: 302, location: "/b", body: Buffer.alloc(0) };
    if (u.pathname === "/b") return { status: 301, location: "https://other.example.org/c", body: Buffer.alloc(0) };
    return ok("done");
  };
  const r = await safeFetchText("https://example.com/a", { hop });
  assert.equal(r.text, "done");
  assert.deepEqual(seen, ["https://example.com/a", "https://example.com/b", "https://other.example.org/c"]);
});

test("a redirect to somewhere unsafe is refused before it is requested", async () => {
  for (const location of ["http://example.com/x", "https://127.0.0.1/", "https://169.254.169.254/latest", "https://internal/", "https://example.com:8080/", "//localhost/x", "https://u:p@example.com/"]) {
    let calls = 0;
    const hop: HopFn = async () => (++calls === 1 ? { status: 302, location, body: Buffer.alloc(0) } : ok("should not get here"));
    await assert.rejects(safeFetchText("https://example.com/", { hop }), UnsafeUrlError, location);
    assert.equal(calls, 1, location);
  }
});

test("redirect loops stop", async () => {
  let calls = 0;
  const hop: HopFn = async () => (calls++, { status: 302, location: "/again", body: Buffer.alloc(0) });
  await assert.rejects(safeFetchText("https://example.com/", { hop, maxRedirects: 3 }), /too many redirects/);
  assert.equal(calls, 4);
});

test("an unsafe first address is refused without any request", async () => {
  let calls = 0;
  await assert.rejects(safeFetchText("https://10.0.0.1/", { hop: async () => (calls++, ok("x")) }), UnsafeUrlError);
  assert.equal(calls, 0);
});

test("a non-redirect status is returned as is, and a 3xx without Location too", async () => {
  assert.equal((await safeFetchText("https://example.com/", { hop: async () => ({ status: 404, location: null, body: Buffer.from("no") }) })).status, 404);
  assert.equal((await safeFetchText("https://example.com/", { hop: async () => ({ status: 304, location: null, body: Buffer.alloc(0) }) })).status, 304);
});
