import { useState } from 'preact/hooks';
import { board } from '../../lib/device';
import { features } from '../../lib/features';
import { useData, usePendingCount } from '../../lib/hooks';
import { useCanWrite } from '../../lib/access';
import { call, exec } from '../../lib/rpc';
import { AsyncButton, Button, Card, ErrorBox, Loading, Modal, Page, Pre, Select } from '../../ui/kit';
import { attempt, notify } from '../../ui/toast';
import { FileEditor } from './FileEditor';
import { checkImage, FIRMWARE, FlashModal, flashEnv, type ImageCheck, Waiting } from './firmware';
import { parseMtd } from './flash';
import { downloadBackup, downloadFile, removeFile, upload } from './io';

const BACKUP = '/tmp/backup.tar.gz';

async function load() {
  const [env, f, b] = await Promise.all([flashEnv(), features(), board()]);
  return { env, sysupgrade: f.sysupgrade, hostname: b.hostname, mtdParts: parseMtd(env.mtd) };
}

type WaitState = { reason: string; defaults?: boolean };

export function Maintenance() {
  const canWrite = useCanWrite();
  const data = useData(load);
  const pending = usePendingCount();
  const [waiting, setWaiting] = useState<WaitState>();
  const [firmware, setFirmware] = useState<ImageCheck>();
  const [restore, setRestore] = useState<string>();
  const [backupList, setBackupList] = useState<string[]>();
  const [mtd, setMtd] = useState<string>();

  const reboot = () =>
    attempt(async () => {
      await call('system', 'reboot');
      setWaiting({ reason: 'Rebooting' });
    });

  const uploadBackup = (file: File) =>
    attempt(async () => {
      await upload(BACKUP, file);
      const r = await exec('/bin/tar', ['-tzf', BACKUP]);
      if (r.code !== 0) {
        await removeFile(BACKUP);
        throw new Error('The uploaded backup archive is not readable');
      }
      setRestore(r.stdout);
    });

  const cancelRestore = () => {
    setRestore(undefined);
    void removeFile(BACKUP).catch(notify.error);
  };

  const confirmRestore = () =>
    attempt(async () => {
      const r = await exec('/sbin/sysupgrade', ['--restore-backup', BACKUP]);
      if (r.code !== 0) throw new Error(r.stderr || `The restore command failed with code ${r.code}`);
      await call('system', 'reboot');
      setRestore(undefined);
      setWaiting({ reason: 'Restoring backup and rebooting' });
    });

  const uploadFirmware = (file: File) =>
    attempt(async () => {
      const res = await upload(FIRMWARE, file);
      setFirmware(await checkImage({ ...res, size: res.size ?? file.size }));
    });

  const showBackupList = () =>
    attempt(async () => {
      const r = await exec('/sbin/sysupgrade', ['--list-backup']);
      if (r.code !== 0) throw new Error(r.stderr || `sysupgrade failed with code ${r.code}`);
      setBackupList(r.stdout.trim().split('\n').filter(Boolean));
    });

  const reset = () =>
    attempt(async () => {
      if (!confirm('Erase all settings and installed packages and reboot?')) return;
      try {
        const r = await exec('/sbin/firstboot', ['-r', '-y']);
        if (r.code !== 0) throw new Error(r.stderr || `firstboot failed with code ${r.code}`);
      } catch (e) {
        // firstboot -r reboots right away, which may drop the connection before it answers.
        if (!(e instanceof TypeError)) throw e;
      }
      setWaiting({ reason: 'Resetting to defaults', defaults: true });
    });

  const d = data.data;
  const part = d?.mtdParts.find((p) => String(p.index) === (mtd ?? String(d.mtdParts[0]?.index)));

  return (
    <Page title="Backup & flash">
      <ErrorBox error={data.error} />
      {canWrite === false ? (
        <p class="muted">Backups, restores, flashing and reboots need an administrator login.</p>
      ) : !d || canWrite === undefined ? (
        <Loading lines={8} />
      ) : (
        <div class="grid-2">
          <Card title="Backup">
            <p class="muted">Download an archive of the configuration files (/etc/config and other preserved files).</p>
            <div class="row">
              <AsyncButton kind="primary" onClick={() => attempt(downloadBackup)}>
                Download backup
              </AsyncButton>
              <AsyncButton onClick={showBackupList}>Show backup file list</AsyncButton>
            </div>
            <h2 style={{ margin: '20px 0 8px' }}>Restore</h2>
            <p class="muted small">
              Custom files (certificates, scripts) may remain on the system. Perform a factory reset first to prevent
              this.
            </p>
            <label class="btn">
              Upload archive…
              <input
                type="file"
                accept=".tar.gz,.tgz"
                hidden
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (f) void uploadBackup(f);
                }}
              />
            </label>
          </Card>
          <Card title="Flash firmware">
            {d.sysupgrade ? (
              <>
                <p class="muted">
                  Upload a sysupgrade image for this device. It is verified before anything is written.
                </p>
                <label class="btn primary">
                  Flash image…
                  <input
                    type="file"
                    hidden
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (f) void uploadFirmware(f);
                    }}
                  />
                </label>
              </>
            ) : (
              <p class="muted">
                This device has no sysupgrade support; a new firmware image must be flashed manually. See the device's
                page in the OpenWrt wiki.
              </p>
            )}
          </Card>
          <Card title="Reboot">
            <p class="muted">Restart the router. Clients lose connectivity for about a minute.</p>
            {pending > 0 && (
              <div class="warnbox">
                There are unsaved changes that will be lost on reboot. Apply or revert them first.
              </div>
            )}
            <AsyncButton onClick={() => (confirm('Reboot now?') ? reboot() : Promise.resolve())}>Reboot</AsyncButton>
          </Card>
          {d.env.rootfsData && (
            <Card title="Factory reset">
              <p class="muted">Erase all settings and installed packages, then reboot into the defaults.</p>
              <AsyncButton kind="danger" onClick={reset}>
                Reset to defaults
              </AsyncButton>
            </Card>
          )}
          {d.mtdParts.length > 0 && part && (
            <Card title="Save mtdblock contents">
              <p class="muted">
                Download the raw contents of a flash partition. For experts, e.g. to keep the calibration data.
              </p>
              <Select
                label="Partition"
                value={String(part.index)}
                onChange={setMtd}
                options={d.mtdParts.map((p): [string, string] => [String(p.index), `mtd${p.index}: ${p.name}`])}
              />
              <AsyncButton
                onClick={() =>
                  attempt(() =>
                    downloadFile(
                      `/dev/mtdblock${part.index}`,
                      `${d.hostname}.mtd${part.index}.${part.name.replace(/[^a-zA-Z0-9]+/g, '-')}.bin`,
                    ),
                  )
                }
              >
                Download mtdblock
              </AsyncButton>
            </Card>
          )}
          <FileEditor
            path="/etc/sysupgrade.conf"
            title="Backup file patterns"
            hint="Shell glob patterns of files and directories to keep during sysupgrade and include in backups. Changed files in /etc/config and other essential files are kept anyway."
          />
        </div>
      )}
      {restore !== undefined && (
        <Modal
          title="Apply backup?"
          wide
          onClose={cancelRestore}
          footer={
            <>
              <Button onClick={cancelRestore}>Cancel</Button>
              <AsyncButton kind="primary" onClick={confirmRestore}>
                Restore &amp; reboot
              </AsyncButton>
            </>
          }
        >
          <p style={{ marginTop: 0 }}>
            The archive is valid and contains the files below. Restoring overwrites them and reboots the router.
          </p>
          <Pre text={restore} />
        </Modal>
      )}
      {backupList && (
        <Modal title="Backup file list" wide onClose={() => setBackupList(undefined)}>
          <p style={{ marginTop: 0 }}>
            Changed configuration files, essential base files and the files matching the backup patterns:
          </p>
          <Pre text={backupList.join('\n')} />
        </Modal>
      )}
      {firmware && d && <FlashModal check={firmware} env={d.env} onClose={() => setFirmware(undefined)} />}
      {waiting && <Waiting reason={waiting.reason} defaults={waiting.defaults} />}
    </Page>
  );
}
