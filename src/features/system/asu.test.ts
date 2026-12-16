import { expect, test } from 'bun:test';
import {
  apkTopLevel,
  applyPackageChanges,
  branchOf,
  compareVersions,
  newerReleases,
  opkgTopLevel,
  revisionNumber,
  selectImage,
} from './asu';

test('orders releases numerically, release candidates before the release', () => {
  expect(compareVersions('24.10.10', '24.10.2')).toBeGreaterThan(0);
  expect(compareVersions('25.12.0-rc5', '25.12.0')).toBeLessThan(0);
  expect(compareVersions('25.12.0', '24.10.5')).toBeGreaterThan(0);
  expect(compareVersions('25.12.6', '25.12.6')).toBe(0);
});

test('offers newer releases, newest first, and none for snapshots', () => {
  expect(newerReleases('24.10.4', ['25.12.6', '24.10.5', '24.10.4', 'SNAPSHOT'])).toEqual(['25.12.6', '24.10.5']);
  expect(newerReleases('25.12.6', ['25.12.6', '24.10.5'])).toEqual([]);
  expect(newerReleases('25.12-SNAPSHOT', ['25.12.6'])).toEqual([]);
});

test('derives branch and revision number', () => {
  expect(branchOf('25.12.6')).toBe('25.12');
  expect(branchOf('25.12-SNAPSHOT')).toBe('25.12');
  expect(revisionNumber('r28427-6df0e3d02a')).toBe(28427);
});

test('lists apk packages from the world file, without ABI suffixes or version constraints', () => {
  const installed = [
    'P:luci-app-sqm\nV:1.0-r1\n',
    'P:libubox20240329\nV:2024.03.29-r1\ng:openwrt:abiversion=20240329\n',
    'P:libjson-c5\nV:0.18-r1\ng:openwrt:abiversion=5\n',
    'P:busybox\nV:1.37.0-r2\n',
  ].join('\n');
  const world = 'busybox\nlibubox20240329\nluci-app-sqm=1.0-r1\nmissing-package\n';
  expect(apkTopLevel(installed, world)).toEqual(['busybox', 'libubox', 'luci-app-sqm']);
});

test('lists opkg packages marked as user installed', () => {
  const status = [
    'Package: tcpdump\nVersion: 4.99\nStatus: install user installed\n',
    'Package: libpcap1\nVersion: 1.10\nABIVersion: 1\nStatus: install ok installed\n',
    'Package: libubox20240329\nABIVersion: 20240329\nStatus: install user installed\n',
  ].join('\n');
  expect(opkgTopLevel(status)).toEqual(['libubox', 'tcpdump']);
});

test('applies package renames and removals up to the target revision', () => {
  const changes = [
    { source: 'old-name', target: 'new-name', revision: 100 },
    { source: 'dropped', revision: 100 },
    { source: 'later', target: 'later-new', revision: 300 },
  ];
  expect(applyPackageChanges(['old-name', 'dropped', 'later', 'kept'], changes, 200)).toEqual([
    'new-name',
    'later',
    'kept',
  ]);
});

test('picks the sysupgrade image for the running filesystem, and the EFI image on EFI targets', () => {
  const images = [
    { name: 'factory.bin', type: 'factory', filesystem: 'squashfs', sha256: 'a' },
    { name: 'ext4-sysupgrade.bin', type: 'sysupgrade', filesystem: 'ext4', sha256: 'b' },
    { name: 'squashfs-sysupgrade.bin', type: 'sysupgrade', filesystem: 'squashfs', sha256: 'c' },
  ];
  expect(selectImage(images, 'squashfs', 'mediatek/filogic', false)?.name).toBe('squashfs-sysupgrade.bin');
  expect(selectImage(images, 'erofs', 'mediatek/filogic', false)).toBeUndefined();

  const x86 = [
    { name: 'combined.img.gz', type: 'combined', filesystem: 'ext4', sha256: 'd' },
    { name: 'combined-efi.img.gz', type: 'combined-efi', filesystem: 'ext4', sha256: 'e' },
  ];
  expect(selectImage(x86, 'ext4', 'x86/64', true)?.name).toBe('combined-efi.img.gz');
  expect(selectImage(x86, 'ext4', 'x86/64', false)?.name).toBe('combined.img.gz');
});
