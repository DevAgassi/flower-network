import { clientAddressKey } from './client-address.js';

describe('clientAddressKey', () => {
  it('keeps an IPv4 address', () => {
    expect(clientAddressKey('203.0.113.7')).toBe('203.0.113.7');
  });

  it('turns an IPv4-mapped IPv6 address into its IPv4 address', () => {
    expect(clientAddressKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientAddressKey('::FFFF:203.0.113.7')).toBe('203.0.113.7');
    expect(clientAddressKey('::ffff:cb00:7107')).toBe('203.0.113.7');
  });

  it('counts IPv6 addresses by their /64 network', () => {
    expect(clientAddressKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(clientAddressKey('2001:0DB8:0001:0002:ffff:1:2:3')).toBe(
      '2001:db8:1:2::/64',
    );
    expect(clientAddressKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(clientAddressKey('::1')).toBe('0:0:0:0::/64');
  });

  it('gives every address of one /64 the same key', () => {
    const keys = [
      '2001:db8:aa:bb::1',
      '2001:db8:aa:bb:1:2:3:4',
      '2001:db8:aa:bb:ffff:ffff:ffff:ffff',
    ].map(clientAddressKey);
    expect(new Set(keys).size).toBe(1);
    expect(clientAddressKey('2001:db8:aa:bc::1')).not.toBe(keys[0]);
  });

  it('reads IPv6 with an embedded IPv4 tail and drops a zone id', () => {
    expect(clientAddressKey('64:ff9b::203.0.113.7')).toBe('64:ff9b:0:0::/64');
    expect(clientAddressKey('1:2:3:4:5:6:1.2.3.4')).toBe('1:2:3:4::/64');
    expect(clientAddressKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  });

  it('puts a missing or unparseable address under one shared key', () => {
    expect(clientAddressKey(undefined)).toBe('unknown');
    expect(clientAddressKey('')).toBe('unknown');
    expect(clientAddressKey('not-an-ip')).toBe('unknown');
  });
});
