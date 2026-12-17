import { expect, test } from 'bun:test';
import { hasRootfsData, parseMtd, storageSize } from './flash';

const C7 =
  'dev:    size   erasesize  name\nmtd0: 00020000 00010000 "u-boot"\nmtd1: 00fd0000 00010000 "firmware"\nmtd2: 00285000 00010000 "kernel"\nmtd5: 00010000 00010000 "art"\n';

test('parses /proc/mtd', () => {
  expect(parseMtd(C7)).toEqual([
    { index: 0, name: 'u-boot', size: 0x20000 },
    { index: 1, name: 'firmware', size: 0xfd0000 },
    { index: 2, name: 'kernel', size: 0x285000 },
    { index: 5, name: 'art', size: 0x10000 },
  ]);
  expect(parseMtd('dev:    size   erasesize  name\n')).toEqual([]);
});

test('finds the firmware size on NOR flash, split kernel/rootfs and disks', () => {
  expect(storageSize(C7, '', '')).toBe(0xfd0000);
  expect(storageSize('mtd2: 00400000 00020000 "kernel"\nmtd3: 07000000 00020000 "ubi"\n', '', '')).toBe(0x7400000);
  const parts = ' 179        0    7634944 mmcblk0\n 179        1        512 mmcblk0p1\n   8        0   15633408 sda\n';
  expect(storageSize('', parts, '')).toBe(15633408 * 1024 + 512);
  expect(storageSize('', ' 179        0    7634944 mmcblk0\n', '')).toBe(0);
  expect(storageSize('', parts, '/dev/mmcblk0p1 /boot vfat rw 0 0\n')).toBe(7634944 * 1024 + 512);
  expect(storageSize('', '   8        0   15633408 sda\n   8        1    100000 sda1\n', '')).toBe(
    15633408 * 1024 + 512,
  );
});

test('detects an overlay that a factory reset can erase', () => {
  expect(hasRootfsData('mtd4: 00a10000 00010000 "rootfs_data"', '')).toBe(true);
  expect(hasRootfsData('', 'overlayfs:/overlay / overlay rw 0 0')).toBe(true);
  expect(hasRootfsData('', '/dev/sda2 / ext4 rw 0 0')).toBe(false);
});
