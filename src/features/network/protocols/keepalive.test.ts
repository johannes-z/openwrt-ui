import { expect, test } from 'bun:test';
import { formatKeepalive, keepaliveErrors, parseKeepalive } from './keepalive';

test('parses "failure interval" with space or comma', () => {
  expect(parseKeepalive('5 1')).toEqual({ failure: '5', interval: '1' });
  expect(parseKeepalive('3,10')).toEqual({ failure: '3', interval: '10' });
  expect(parseKeepalive('')).toEqual({ failure: '', interval: '' });
});

test('a single number means that many failures at netifd’s 5 s interval', () => {
  expect(parseKeepalive('4')).toEqual({ failure: '4', interval: '5' });
});

test('formats like LuCI: defaults fill in, both defaults remove the option', () => {
  expect(formatKeepalive({ failure: '', interval: '' })).toBe('');
  expect(formatKeepalive({ failure: '', interval: '1' })).toBe('');
  expect(formatKeepalive({ failure: '', interval: '10' })).toBe('5 10');
  expect(formatKeepalive({ failure: '3', interval: '' })).toBe('3 1');
  expect(formatKeepalive({ failure: '0', interval: '1' })).toBe('0 1');
  expect(formatKeepalive({ failure: ' 7 ', interval: ' 2 ' })).toBe('7 2');
});

test('round-trips stored values', () => {
  for (const v of ['5 1', '0 1', '10 30']) expect(formatKeepalive(parseKeepalive(v))).toBe(v);
});

test('flags non-numeric parts and a zero interval', () => {
  expect(keepaliveErrors('')).toEqual({});
  expect(keepaliveErrors('5 1')).toEqual({ failure: undefined, interval: undefined });
  expect(keepaliveErrors('x 1').failure).toBeDefined();
  expect(keepaliveErrors('5 0').interval).toBeDefined();
});
