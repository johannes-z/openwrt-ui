import { useEffect, useState } from 'preact/hooks';
import { exec, session } from '../../lib/rpc';
import { AsyncButton, Check, Modal, Pre } from '../../ui/kit';
import { attempt } from '../../ui/toast';

export const FIRMWARE = '/tmp/firmware.bin';

export async function upload(path: string, file: Blob): Promise<{ sha256sum: string }> {
  const form = new FormData();
  form.append('sessionid', session.id);
  form.append('filename', path);
  form.append('filedata', file);
  const res = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Upload failed: HTTP ${res.status}`);
  return (await res.json()) as { sha256sum: string };
}

export interface ImageCheck {
  output: string;
  ok: boolean;
}

export async function checkImage(): Promise<ImageCheck> {
  const r = await exec('/sbin/sysupgrade', ['-T', FIRMWARE]);
  return { output: `${r.stdout}${r.stderr}`.trim() || 'Image check passed', ok: r.code === 0 };
}

// Shows the result of checkImage() and flashes the image at FIRMWARE once confirmed.
export function FlashModal(props: { check: ImageCheck; onClose: () => void }) {
  const [keep, setKeep] = useState(true);
  const [flashing, setFlashing] = useState(false);

  const flash = () =>
    attempt(async () => {
      try {
        await exec('/sbin/sysupgrade', keep ? [FIRMWARE] : ['-n', FIRMWARE]);
      } catch (e) {
        // sysupgrade kills rpcd while flashing, so only a dropped connection (fetch TypeError) means success.
        if (!(e instanceof TypeError)) throw e;
      }
      setFlashing(true);
    });

  if (flashing) return <Waiting reason="Flashing firmware. Do not power off the device" />;
  return (
    <Modal
      title="Flash firmware"
      onClose={props.onClose}
      footer={
        <AsyncButton kind="primary" disabled={!props.check.ok} onClick={flash}>
          Flash image
        </AsyncButton>
      }
    >
      <div class={props.check.ok ? 'note' : 'error-box'}>
        {props.check.ok ? 'The image passed verification.' : 'The image failed verification and cannot be flashed.'}
      </div>
      <Pre text={props.check.output} />
      <Check label="Keep settings" checked={keep} onChange={setKeep} />
    </Modal>
  );
}

export function Waiting(props: { reason: string }) {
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
