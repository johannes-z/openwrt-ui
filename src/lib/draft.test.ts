import { expect, test } from 'bun:test';
import { flagValue } from './draft';

test('a flag cleared back to its default reads as the default', () => {
  expect(flagValue('', true)).toBe(true);
  expect(flagValue('', false)).toBe(false);
  expect(flagValue(undefined, true)).toBe(true);
});

test('stored values override the default', () => {
  expect(flagValue('0', true)).toBe(false);
  expect(flagValue('1', false)).toBe(true);
  expect(flagValue('enabled', false)).toBe(true);
  expect(flagValue('off', true)).toBe(false);
});
