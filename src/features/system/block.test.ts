import { expect, test } from 'bun:test';
import { canUnmount, filesystems, parseBlockInfo, parseDf, rankDevices, uniqueBy } from './block';

const INFO = `/dev/mtdblock4: UUID="aa-bb" VERSION="4" MOUNT="/overlay" TYPE="jffs2"
/dev/sda1: UUID="6B2F1C3E-8D4A" LABEL="usbdisk" VERSION="1.0" TYPE="ext4"
/dev/sdb1: UUID="6b2f1c3e-8d4a" TYPE="ext4"
/dev/sda2: UUID="11-22" TYPE="swap"
`;
const PARTITIONS = `major minor  #blocks  name

  31        4      10304 mtdblock4
   8        1   15632384 sda1
   8        2     524288 sda2
`;

test('parses block info with sizes from /proc/partitions and active swap files', () => {
  const devs = parseBlockInfo(
    INFO,
    PARTITIONS,
    'Filename\tType\tSize\tUsed\tPriority\n/overlay/swapfile file 65532 0 -2\n',
  );
  expect(devs[1]).toEqual({
    dev: '/dev/sda1',
    uuid: '6B2F1C3E-8D4A',
    label: 'usbdisk',
    type: 'ext4',
    mount: undefined,
    size: 15632384 * 1024,
  });
  expect(devs.at(-1)).toEqual({ dev: '/overlay/swapfile', type: 'swap', size: 65532 * 1024 });
  expect(rankDevices(devs)[0]?.dev).toBe('/dev/mtdblock4');
  expect(uniqueBy(devs, 'uuid').map((d) => d.dev)).toEqual(['/dev/mtdblock4', '/dev/sda1', '/dev/sda2']);
  expect(uniqueBy(devs, 'uuid', true).map((d) => d.dev)).toEqual(['/dev/sda1', '/dev/sda2']);
});

test('parses df and decides which mounts may be unmounted', () => {
  const df = parseDf(
    'Filesystem           1024-blocks    Used Available Capacity Mounted on\n/dev/root                 4352      4352         0 100% /rom\ntmpfs                   0  0  0   0% /dev/shm\n/dev/sda1             15000000    120   14000000   1% /mnt/usb disk\n',
  );
  expect(df.map((m) => m.mount)).toEqual(['/rom', '/mnt/usb disk']);
  expect(df[1]?.avail).toBe(14000000 * 1024);
  expect(['/', '/rom', '/overlay', '/tmp', '/tmp/run', '/mnt/usb'].map(canUnmount)).toEqual([
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
});

test('lists real filesystems', () => {
  expect(filesystems('nodev\tsysfs\n\text4\n\tvfat\nnodev\ttmpfs\n', 'ntfs3\n')).toEqual(['ext4', 'ntfs3', 'vfat']);
});
