import { isIPv4, isIPv6 } from 'node:net';

/** Hextets of an IPv6 address (`::` expanded, embedded IPv4 converted), or undefined. */
function hextets(address: string): number[] | undefined {
  let text = address;
  const tail: number[] = [];
  const lastColon = text.lastIndexOf(':');
  const dotted = text.slice(lastColon + 1);
  if (isIPv4(dotted)) {
    const [a, b, c, d] = dotted.split('.').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    tail.push((a << 8) | b, (c << 8) | d);
    text = text.slice(0, lastColon + 1) + '0';
  }
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const parse = (part: string) =>
    part === '' ? [] : part.split(':').map((h) => Number.parseInt(h, 16));
  const head = parse(halves[0] ?? '');
  const rest = halves.length === 2 ? parse(halves[1] ?? '') : [];
  // The '0' placeholder of an embedded IPv4 stands for its two hextets.
  if (tail.length) (halves.length === 2 ? rest : head).pop();
  const fixed = [...head, ...rest, ...tail];
  if (fixed.some((h) => Number.isNaN(h))) return undefined;
  const missing = 8 - fixed.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined;
  return [...head, ...Array<number>(missing).fill(0), ...rest, ...tail];
}

/**
 * The key a client's requests are counted under: an IPv4 address as it is,
 * an IPv4-mapped IPv6 address as its IPv4 address, and any other IPv6
 * address as its /64 network. A single subscriber usually gets a whole /64,
 * so counting single IPv6 addresses would let one client rotate through
 * billions of them. `request.ip` is already resolved through TRUST_PROXY.
 */
export function clientAddressKey(ip: string | undefined): string {
  if (!ip) return 'unknown';
  if (isIPv4(ip)) return ip;
  const address = ip.split('%')[0] ?? ip;
  if (!isIPv6(address)) return 'unknown';
  const parts = hextets(address);
  if (!parts) return 'unknown';
  const mapped = parts.slice(0, 5).every((h) => h === 0) && parts[5] === 0xffff;
  if (mapped) {
    const [, , , , , , high = 0, low = 0] = parts;
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return `${parts
    .slice(0, 4)
    .map((h) => h.toString(16))
    .join(':')}::/64`;
}
