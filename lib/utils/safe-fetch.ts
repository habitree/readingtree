import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

export function isPrivateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  const address = mapped ?? ip;
  const family = isIP(address);
  return family === 0 || blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

/**
 * 사용자가 입력한 URL 을 서버에서 가져올 때 사용한다.
 * 내부망 주소로 향하는 요청을 막고, 리다이렉트마다 다시 검사한다.
 */
export async function fetchPublicUrl(url: string, init: RequestInit, maxRedirects = 3): Promise<Response> {
  let target = new URL(url);
  for (let i = 0; i <= maxRedirects; i++) {
    if (target.protocol !== "https:" && target.protocol !== "http:") throw new Error("허용되지 않는 URL");
    const addresses = await lookup(target.hostname.replace(/^\[|\]$/g, ""), { all: true });
    if (addresses.some(({ address }) => isPrivateAddress(address))) throw new Error("허용되지 않는 URL");

    const res = await fetch(target, { ...init, redirect: "manual" });
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return res;
    target = new URL(location, target);
  }
  throw new Error("리다이렉트가 너무 많습니다");
}
