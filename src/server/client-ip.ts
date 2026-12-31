import { BlockList, isIP } from "node:net";
import type { Request } from "express";

/**
 * Cloudflare's published edge ranges (https://www.cloudflare.com/ips/). If Cloudflare adds a range
 * that is missing here, its visitors are counted under the edge address again until it is added.
 */
const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32"
];

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_RANGES) {
  const [network, prefix] = range.split("/");
  cloudflare.addSubnet(network, Number(prefix), isIP(network) === 6 ? "ipv6" : "ipv4");
}

/** Node reports IPv4 peers of a dual-stack socket as "::ffff:1.2.3.4". */
function unwrapIpv4(ip: string): string {
  const match = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return match ? match[1] : ip;
}

function isCloudflare(ip: string): boolean {
  const version = isIP(ip);
  return version !== 0 && cloudflare.check(ip, version === 6 ? "ipv6" : "ipv4");
}

/**
 * The visitor's address. Behind Cloudflare the peer is a Cloudflare edge shared by many visitors,
 * and the edge puts the visitor in CF-Connecting-IP. The header is only read when the peer is an
 * edge, so a client that reaches the origin directly cannot choose its own address.
 */
export function resolveClientIp(peerIp: string | undefined, cfConnectingIp: string | undefined): string {
  if (!peerIp) return "unknown";
  const peer = unwrapIpv4(peerIp);
  const visitor = cfConnectingIp?.trim();
  return visitor && isIP(visitor) && isCloudflare(peer) ? unwrapIpv4(visitor) : peer;
}

/**
 * The key to count an address under. One IPv6 customer usually holds a whole /64, so IPv6 addresses
 * are counted per /64; anything else is counted as is.
 */
export function rateLimitKey(address: string): string {
  const ip = unwrapIpv4(address);
  if (isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const tailGroups = tail ? tail.split(":") : [];
    // A dotted IPv4 tail fills two groups.
    const tailLength = tailGroups.length + (tail.includes(".") ? 1 : 0);
    while (groups.length + tailLength < 8) groups.push("0");
    groups.push(...tailGroups);
  }
  const network = groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16));
  return `${network.join(":")}::/64`;
}

/** The rate-limit key of the visitor who sent a request. */
export function clientKey(request: Request): string {
  return rateLimitKey(resolveClientIp(request.ip, request.get("cf-connecting-ip")));
}
