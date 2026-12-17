import { useEffect, useState } from 'preact/hooks';
import { proc } from '../../lib/device';
import { bytes } from '../../lib/format';
import { call, exec } from '../../lib/rpc';
import { AsyncButton, Button, Check, Modal, Pre } from '../../ui/kit';
import { attempt, notify } from '../../ui/toast';
import { hasRootfsData, storageSize } from './flash';
import { catOptional, removeFile, type Uploaded } from './io';

export const FIRMWARE = '/tmp/firmware.bin';

export interface ImageCheck {
  upload: Uploaded;
  valid: boolean;
  forceable: boolean;
  allowBackup: boolean;
  testCode: number;
  testOutput: string;
}

// Same two checks as LuCI, one after the other: procd's metadata validation, then `sysupgrade --test`.
export async function checkImage(uploaded: Uploaded): Promise<ImageCheck> {
  const v = await call<{ valid?: boolean; forceable?: boolean; allow_backup?: boolean }>(
    'system',
    'validate_firmware_image',
    { path: FIRMWARE },
  );
  const t = await exec('/sbin/sysupgrade', ['--test', FIRMWARE]);
  return {
    upload: uploaded,
    valid: v.valid === true,
    forceable: v.forceable !== false,
    allowBackup: v.allow_backup === true,
    testCode: t.code,
    testOutput: `${t.stdout}${t.stderr}`.trim(),
  };
}

export async function flashEnv() {
  const [mtd, partitions, mounts] = await Promise.all([
    // Devices without raw flash (x86, eMMC-only) have no /proc/mtd.
    catOptional('/proc/mtd'),
    proc('/proc/partitions'),
    proc('/proc/mounts'),
  ]);
  return { storage: storageSize(mtd, partitions, mounts), rootfsData: hasRootfsData(mtd, mounts), mtd };
}

export type FlashEnv = Awaited<ReturnType<typeof flashEnv>>;

export function FlashModal(props: { check: ImageCheck; env: FlashEnv; onClose: () => void }) {
  const env = props.env;
  const c = props.check;
  const [keep, setKeep] = useState(c.allowBackup);
  const [force, setForce] = useState(false);
  const [skipOrig, setSkipOrig] = useState(false);
  const [backupPkgs, setBackupPkgs] = useState(false);
  const [flashing, setFlashing] = useState<boolean>();

  const size = c.upload.size;
  const tooBig = env.storage > 0 && size !== undefined && size > env.storage;
  const failed = !c.valid || tooBig || c.testCode !== 0;
  const blocked = failed && (!c.forceable || !force);

  const cancel = () => {
    void removeFile(FIRMWARE).catch(notify.error);
    props.onClose();
  };

  const flash = () =>
    attempt(async () => {
      const args = [
        ...(keep ? [] : ['-n']),
        ...(failed && force ? ['--force'] : []),
        ...(keep && skipOrig ? ['-u'] : []),
        ...(keep && backupPkgs ? ['-k'] : []),
        FIRMWARE,
      ];
      try {
        const r = await exec('/sbin/sysupgrade', args);
        if (r.code !== 0) throw new Error(r.stderr || `sysupgrade failed with code ${r.code}`);
      } catch (e) {
        // sysupgrade kills rpcd while flashing, so a dropped connection (fetch TypeError) means it started.
        if (!(e instanceof TypeError)) throw e;
      }
      setFlashing(keep);
    });

  if (flashing !== undefined)
    return <Waiting reason="Flashing firmware. Do not power off the device" defaults={!flashing} />;
  return (
    <Modal
      title="Flash firmware"
      wide
      onClose={cancel}
      footer={
        <>
          <Button onClick={cancel}>Cancel</Button>
          <AsyncButton kind="primary" disabled={blocked} onClick={flash}>
            Continue
          </AsyncButton>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>Compare the size and checksums with the original file before flashing.</p>
      <ul>
        {size !== undefined && <li>Size: {bytes(size, 2)}</li>}
        {c.upload.checksum && (
          <li>
            MD5: <code class="small">{c.upload.checksum}</code>
          </li>
        )}
        <li>
          SHA-256: <code class="small">{c.upload.sha256sum}</code>
        </li>
      </ul>
      <>
        {tooBig && (
          <div class="error-box">
            The image is larger than the flash memory ({bytes(env.storage)}). Check that it is the right file.
          </div>
        )}
        {!c.valid && (
          <div class="error-box">
            The image does not contain a supported format. Use the sysupgrade image for this device.
          </div>
        )}
        {c.testCode !== 0 && (
          <div class="error-box">
            Image check failed:
            <Pre text={c.testOutput || `sysupgrade --test exited with ${c.testCode}`} />
          </div>
        )}
        {c.allowBackup ? (
          <>
            <Check label="Keep settings and retain the current configuration" checked={keep} onChange={setKeep} />
            {keep && env.rootfsData && (
              <Check
                label="Skip files that are equal to those in /rom from the backup"
                checked={skipOrig}
                onChange={setSkipOrig}
              />
            )}
            {keep && (
              <Check
                label="Include a list of installed packages at /etc/backup/installed_packages.txt"
                checked={backupPkgs}
                onChange={setBackupPkgs}
              />
            )}
          </>
        ) : (
          <div class="warnbox">This image does not allow keeping the current configuration.</div>
        )}
        {failed && c.forceable && (
          <div class="warnbox">
            <Check label="Force upgrade" checked={force} onChange={setForce} />
            Flashes the image although the checks failed. Use only if you are sure it is meant for this device.
          </div>
        )}
        {failed && !c.forceable && <div class="error-box">This image cannot be flashed.</div>}
      </>
    </Modal>
  );
}

// After a reset or a flash without settings the router comes back with OpenWrt's default address.
const DEFAULT_HOSTS = ['192.168.1.1', 'openwrt.lan'];

export function Waiting(props: { reason: string; defaults?: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const started = Date.now();
    const hosts = [location.host, ...(props.defaults ? DEFAULT_HOSTS.filter((h) => h !== location.host) : [])];
    const id = setInterval(() => {
      const waited = Date.now() - started;
      if (waited > 150000) setSlow(true);
      if (waited < 20000) return;
      // Failed fetches are expected while the device is down; keep polling until one address answers.
      for (const host of hosts) {
        const url = `${location.protocol}//${host}/`;
        if (host === location.host)
          fetch(location.pathname, { cache: 'no-store' }).then(
            (r) => r.ok && location.reload(),
            () => undefined,
          );
        else
          fetch(url, { cache: 'no-store', mode: 'no-cors' }).then(
            () => (location.href = url),
            () => undefined,
          );
      }
    }, 5000);
    return () => clearInterval(id);
  }, [props.defaults]);
  return (
    <Modal title={props.reason} onClose={() => location.reload()}>
      <p>Waiting for the device to come back. This page reloads automatically.</p>
      {props.defaults && (
        <p class="muted small">
          The settings are reset, so the device returns at {DEFAULT_HOSTS.join(' or ')}. You may need to renew your
          computer's address to reach it.
        </p>
      )}
      {slow && <div class="warnbox">The device is still unreachable. Still waiting…</div>}
      <div class="skeleton">
        <div />
      </div>
    </Modal>
  );
}
