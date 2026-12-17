import { expect, test } from 'bun:test';
import { buildSvcbHex, hexToText, parseSvcbHex, textToHex } from './svcb';

const hex = (s: string) => s.replace(/\s/g, '');
const built = (p: number, t: string, params: string[]) => {
  const r = buildSvcbHex(p, t, params);
  return r.ok ? r.hex : r.error;
};

// RFC 9460 Appendix D test vectors.
test('encodes AliasMode (D.1 figure 2)', () => {
  expect(built(0, 'foo.example.com.', [])).toBe(hex('0000 03 666f6f 07 6578616d706c65 03 636f6d 00'));
});

test('encodes the root target (figure 3) and a port (figure 4)', () => {
  expect(built(1, '.', [])).toBe('000100');
  expect(built(16, 'foo.example.com.', ['port=53'])).toBe(
    hex('0010 03 666f6f 07 6578616d706c65 03 636f6d 00 0003 0002 0035'),
  );
});

test('encodes quoted IPv6 hints (figure 7) and embedded IPv4 (figure 8)', () => {
  expect(built(1, 'example.com.', ['ipv6hint="2001:db8::1,2001:db8::53:1"'])).toBe(
    hex(
      '0001 07 6578616d706c65 03 636f6d 00 0006 0020 20010db8000000000000000000000001 20010db8000000000000000000530001',
    ),
  );
  expect(built(1, 'example.com.', ['ipv6hint=2001:db8:122:344::192.0.2.33'])).toBe(
    hex('0001 07 6578616d706c65 03 636f6d 00 0006 0010 20010db80122034400000000c0000221'),
  );
});

test('sorts keys in wire format (figure 9)', () => {
  expect(built(16, 'foo.example.org.', ['alpn=h2,h3-19', 'mandatory=ipv4hint,alpn', 'ipv4hint=192.0.2.1'])).toBe(
    hex(
      '0010 03 666f6f 07 6578616d706c65 03 6f7267 00 0000 0004 00010004 0001 0009 02 6832 05 68332d3139 0004 0004 c0000201',
    ),
  );
});

test('rejects the RFC failure cases (D.3)', () => {
  const bad = (params: string[]) => buildSvcbHex(1, 'foo.example.com.', params).ok;
  expect(bad(['port=53', 'port=54'])).toBe(false);
  expect(bad(['port'])).toBe(false);
  expect(bad(['alpn=h2', 'no-default-alpn=h3'])).toBe(false);
  expect(bad(['mandatory=port'])).toBe(false);
  expect(bad(['mandatory=mandatory', 'port=53'])).toBe(false);
  expect(bad(['mandatory=port,port', 'port=53'])).toBe(false);
  expect(bad(['no-default-alpn'])).toBe(false);
  expect(bad(['bogus=1'])).toBe(false);
  expect(buildSvcbHex(0, '.', []).ok).toBe(false);
  expect(buildSvcbHex(70000, '.', []).ok).toBe(false);
});

test('parses what it builds', () => {
  const params = ['mandatory=alpn', 'alpn=h2,h3', 'no-default-alpn', 'port=8443', 'ipv4hint=192.0.2.1,192.0.2.2'];
  const r = buildSvcbHex(1, 'svc.example.com.', [...params, 'ipv6hint=2001:db8::1', 'ech=AAEC', 'key667=hello']);
  if (!r.ok) throw new Error(r.error);
  expect(parseSvcbHex(r.hex)).toEqual({
    priority: 1,
    target: 'svc.example.com.',
    params: [...params, 'ech=AAEC', 'ipv6hint=2001:db8::1', 'key667=hello'],
  });
  expect(parseSvcbHex('00 01 00')).toEqual({ priority: 1, target: '.', params: [] });
});

test('rejects truncated or malformed hex', () => {
  expect(parseSvcbHex('0001')).toBeUndefined();
  expect(parseSvcbHex('000103666f')).toBeUndefined();
  expect(parseSvcbHex('zz')).toBeUndefined();
  expect(parseSvcbHex('000100000300')).toBeUndefined();
});

test('round-trips text through hex', () => {
  expect(textToHex('v=spf1')).toBe('763d73706631');
  expect(hexToText('76:3d:73 70 66 31')).toBe('v=spf1');
  expect(hexToText('ff')).toBeUndefined();
});
