import { useEffect, useState } from 'preact/hooks';
import { call, exec, session } from '../../lib/rpc';
import { AsyncButton, Card, Check, Modal, Page, Pre } from '../../ui/kit';
import { attempt } from '../../ui/toast';

const FIRMWARE = '/tmp/firmware.bin';
const BACKUP = '/tmp/backup.tar.gz';

async function upload(path: string, file: File) {
  const form = new FormData();
  form.append('sessionid', session.id);
  form.append('filename', path);
  form.append('filedata', file);
  const res = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Upload failed: HTTP ${res.status}`);
}

async function downloadBackup() {
  const res = await fetch('/cgi-bin/cgi-backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `sessionid=${encodeURIComponent(session.id)}`,
  });
  if (!res.ok) throw new Error(`Backup failed: HTTP ${res.status}`);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = `backup-${new Date().toISOString().slice(0, 10)}.tar.gz`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function Maintenance() {
  const [waiting, setWaiting] = useState<string>();
  const [firmware, setFirmware] = useState<{ check: string; ok: boolean }>();
  const [keep, setKeep] = useState(true);
  const [fwFile, setFwFile] = useState<File>();
  const [bkFile, setBkFile] = useState<File>();

  const reboot = (why: string) =>
    attempt(async () => {
      await call('system', 'reboot');
      setWaiting(why);
    });

  const restore = () =>
    attempt(async () => {
      if (!bkFile || !confirm('Restore this backup? Current settings are overwritten and the router reboots.')) return;
      await upload(BACKUP, bkFile);
      const r = await exec('/sbin/sysupgrade', ['-r', BACKUP]);
      if (r.code !== 0) throw new Error(r.stderr || 'Restore failed');
      await reboot('Restoring backup and rebooting');
    });

  const checkFirmware = () =>
    attempt(async () => {
      if (!fwFile) return;
      await upload(FIRMWARE, fwFile);
      const r = await exec('/sbin/sysupgrade', ['-T', FIRMWARE]);
      setFirmware({ check: `${r.stdout}${r.stderr}`.trim() || 'Image check passed', ok: r.code === 0 });
    });

  const flash = () =>
    attempt(async () => {
      try {
        await exec('/sbin/sysupgrade', keep ? [FIRMWARE] : ['-n', FIRMWARE]);
      } catch (e) {
        // sysupgrade kills rpcd while flashing, so only a dropped connection (fetch TypeError) means success.
        if (!(e instanceof TypeError)) throw e;
      }
      setFirmware(undefined);
      setWaiting('Flashing firmware. Do not power off the device');
    });

  const reset = () =>
    attempt(async () => {
      if (!confirm('Erase all settings and installed packages and reboot?')) return;
      const r = await exec('/sbin/firstboot', ['-y']);
      if (r.code !== 0) throw new Error(r.stderr || 'Reset failed');
      await reboot('Resetting to defaults');
    });

  return (
    <Page title="Backup & flash">
      <div class="grid-2">
        <Card title="Backup">
          <p class="muted">Download an archive of the configuration files (/etc/config and other preserved files).</p>
          <AsyncButton kind="primary" onClick={() => attempt(downloadBackup)}>
            Download backup
          </AsyncButton>
          <h2 style={{ margin: '20px 0 8px' }}>Restore</h2>
          <div class="row">
            <input
              type="file"
              accept=".tar.gz,.tgz"
              onChange={(e) => setBkFile(e.currentTarget.files?.[0])}
              style={{ width: 'auto' }}
              aria-label="Backup archive"
            />
            <AsyncButton disabled={!bkFile} onClick={restore}>
              Restore &amp; reboot
            </AsyncButton>
          </div>
        </Card>
        <Card title="Flash firmware">
          <p class="muted">Upload a sysupgrade image for this device. It is verified before anything is written.</p>
          <div class="row">
            <input
              type="file"
              accept=".bin,.itb,.img"
              onChange={(e) => {
                setFwFile(e.currentTarget.files?.[0]);
                setFirmware(undefined);
              }}
              style={{ width: 'auto' }}
              aria-label="Firmware image"
            />
            <AsyncButton kind="primary" disabled={!fwFile} onClick={checkFirmware}>
              Upload &amp; verify
            </AsyncButton>
          </div>
        </Card>
        <Card title="Reboot">
          <p class="muted">Restart the router. Clients lose connectivity for about a minute.</p>
          <AsyncButton onClick={() => (confirm('Reboot now?') ? reboot('Rebooting') : Promise.resolve())}>
            Reboot
          </AsyncButton>
        </Card>
        <Card title="Factory reset">
          <p class="muted">Erase all settings and installed packages, then reboot into the defaults.</p>
          <AsyncButton kind="danger" onClick={reset}>
            Reset to defaults
          </AsyncButton>
        </Card>
      </div>
      {firmware && (
        <Modal
          title="Flash firmware"
          onClose={() => setFirmware(undefined)}
          footer={
            <AsyncButton kind="primary" disabled={!firmware.ok} onClick={flash}>
              Flash image
            </AsyncButton>
          }
        >
          <div class={firmware.ok ? 'note' : 'error-box'}>
            {firmware.ok ? 'The image passed verification.' : 'The image failed verification and cannot be flashed.'}
          </div>
          <Pre text={firmware.check} />
          <Check label="Keep settings" checked={keep} onChange={setKeep} />
        </Modal>
      )}
      {waiting && <Waiting reason={waiting} />}
    </Page>
  );
}

function Waiting(props: { reason: string }) {
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => {
      if (Date.now() - started < 20000) return;
      // Failed fetches are expected while the device is down; keep polling until it answers.
      fetch(location.pathname, { cache: 'no-store' }).then(
        (r) => r.ok && location.reload(),
        () => undefined,
      );
    }, 5000);
    return () => clearInterval(id);
  }, []);
  return (
    <Modal title={props.reason} onClose={() => location.reload()}>
      <p>Waiting for the device to come back. This page reloads automatically.</p>
      <div class="skeleton">
        <div />
      </div>
    </Modal>
  );
}
