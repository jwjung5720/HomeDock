import { describe, expect, it } from "vitest";
import { hostAllowed, identityRefusal, writeRefusal } from "../server/guard.ts";

describe("writeRefusal", () => {
  it("lets reads through, whatever the site", () => {
    expect(writeRefusal("GET", { "sec-fetch-site": "cross-site" })).toBeNull();
    expect(writeRefusal(undefined, {})).toBeNull();
  });
  it("refuses writes sent from another site", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"])
      expect(writeRefusal(m, { "sec-fetch-site": "cross-site", "content-type": "application/json" })?.status, m).toBe(403);
    expect(writeRefusal("POST", { "sec-fetch-site": "same-site", "content-type": "application/json" })?.status).toBe(403);
  });
  it("refuses a POST a web page could send without a CORS check", () => {
    expect(writeRefusal("POST", { "content-type": "text/plain" })?.status).toBe(415);
    expect(writeRefusal("POST", { "content-type": "application/x-www-form-urlencoded" })?.status).toBe(415);
    expect(writeRefusal("POST", {})?.status).toBe(415);
  });
  it("accepts this app's own writes", () => {
    expect(writeRefusal("POST", { "sec-fetch-site": "same-origin", "content-type": "application/json; charset=utf-8" })).toBeNull();
    expect(writeRefusal("POST", { "content-type": "image/png", "x-file-name": "a.png" })).toBeNull(); // file upload
    expect(writeRefusal("DELETE", { "sec-fetch-site": "none" })).toBeNull();
  });
});

describe("hostAllowed", () => {
  it("accepts addresses, localhost, this computer and tailnet names", () => {
    for (const h of ["127.0.0.1:5180", "192.168.0.5:5180", "[::1]:5180", "localhost:5180", "pc.tail1234.ts.net", "nas.local", "mypc:5180", "MyPC"])
      expect(hostAllowed(h, [], "mypc"), h).toBe(true);
  });
  it("refuses other names (DNS rebinding) unless listed", () => {
    expect(hostAllowed("evil.example:5180", [], "mypc")).toBe(false);
    expect(hostAllowed("mypc.evil.example", [], "mypc")).toBe(false);
    expect(hostAllowed(undefined, [], "mypc")).toBe(false);
    expect(hostAllowed("refind.home:5180", ["refind.home"], "mypc")).toBe(true);
  });
});

describe("identityRefusal", () => {
  const me = ["me@example.com"];
  const viaServe = (login?: string) => ({ host: "box.tail1234.ts.net", ...(login ? { "tailscale-user-login": login } : {}) });
  it("is off when no login is configured", () => {
    expect(identityRefusal(viaServe(), [])).toBeNull();
    expect(identityRefusal(viaServe(), ["", " "])).toBeNull();
  });
  it("lets the owner in through Tailscale Serve (any letter case)", () => {
    expect(identityRefusal(viaServe("Me@Example.com"), me)).toBeNull();
  });
  it("refuses another Tailscale user", () => {
    expect(identityRefusal(viaServe("guest@example.com"), me)?.status).toBe(403);
  });
  it("refuses a request on the Tailscale name without an identity", () => {
    expect(identityRefusal(viaServe(), me)?.status).toBe(403);
    expect(identityRefusal({ host: "192.168.0.5:5180" }, me)?.status).toBe(403);
  });
  it("lets programs on this computer in on a local address", () => {
    for (const host of ["127.0.0.1:5180", "localhost:5180", "[::1]:5180", "localhost"]) expect(identityRefusal({ host }, me), host).toBeNull();
  });
  it("lets the home network in only when it is listed", () => {
    const lanHost = { host: "192.168.0.108:5180" };
    expect(identityRefusal(lanHost, me, "::ffff:192.168.0.20", ["192.168.0."])).toBeNull();
    expect(identityRefusal(lanHost, me, "192.168.0.20", [])?.status).toBe(403);
    expect(identityRefusal(lanHost, me, "10.0.0.5", ["192.168.0."])?.status).toBe(403);
  });
});
