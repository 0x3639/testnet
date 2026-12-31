import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rateLimitKey, resolveClientIp } from "./client-ip.js";

describe("resolveClientIp", () => {
  it("reads the visitor from CF-Connecting-IP when the peer is a Cloudflare edge", () => {
    assert.equal(resolveClientIp("172.68.1.1", "203.0.113.7"), "203.0.113.7");
    assert.equal(resolveClientIp("::ffff:172.68.1.1", " 203.0.113.7 "), "203.0.113.7");
    assert.equal(resolveClientIp("2606:4700::1111", "2001:db8::1"), "2001:db8::1");
  });

  it("ignores the header from anyone else, so it cannot be used to pick an address", () => {
    assert.equal(resolveClientIp("198.51.100.4", "203.0.113.7"), "198.51.100.4");
    assert.equal(resolveClientIp("172.18.0.3", "203.0.113.7"), "172.18.0.3");
    assert.equal(resolveClientIp("2001:db8::9", "203.0.113.7"), "2001:db8::9");
  });

  it("falls back to the peer when the header is missing or not an address", () => {
    assert.equal(resolveClientIp("172.68.1.1", undefined), "172.68.1.1");
    assert.equal(resolveClientIp("172.68.1.1", "203.0.113.7, 10.0.0.1"), "172.68.1.1");
    assert.equal(resolveClientIp(undefined, "203.0.113.7"), "unknown");
  });
});

describe("rateLimitKey", () => {
  it("keeps IPv4 addresses, unwrapping the dual-stack form", () => {
    assert.equal(rateLimitKey("203.0.113.7"), "203.0.113.7");
    assert.equal(rateLimitKey("::ffff:203.0.113.7"), "203.0.113.7");
    assert.equal(rateLimitKey("unknown"), "unknown");
  });

  it("groups IPv6 addresses by /64, however they are written", () => {
    const key = "2001:db8:1:2::/64";
    for (const address of ["2001:db8:1:2::1", "2001:0DB8:0001:0002:aaaa:bbbb:cccc:dddd", "2001:db8:1:2:0:0:0:1", key]) {
      assert.equal(rateLimitKey(address), key);
    }
    assert.equal(rateLimitKey("2001:db8::1"), "2001:db8:0:0::/64");
    assert.equal(rateLimitKey("::1"), "0:0:0:0::/64");
    assert.equal(rateLimitKey("64:ff9b::192.0.2.1"), "64:ff9b:0:0::/64");
    assert.equal(rateLimitKey("fe80::1%eth0"), "fe80:0:0:0::/64");
  });
});
