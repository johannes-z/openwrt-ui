import { useId, useState } from 'preact/hooks';
import { errorText } from '../../../lib/rpc';
import { Field, Text } from '../../../ui/kit';
import { uploadCert } from './api';

export function CertField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  canWrite: boolean;
  error?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const id = useId();
  return (
    <>
      <Text
        label={props.label}
        mono
        value={props.value}
        onInput={props.onChange}
        placeholder="/etc/luci-uploads/…"
        error={props.error ?? err}
      />
      {props.canWrite && (
        <div class="field">
          <span />
          <div>
            <label class="btn sm" for={id} aria-busy={busy}>
              {busy ? 'Uploading…' : 'Upload file…'}
            </label>
            <input
              id={id}
              type="file"
              class="visually-hidden"
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (!file) return;
                setBusy(true);
                setErr(undefined);
                uploadCert(file)
                  .then(props.onChange, (x: unknown) => setErr(errorText(x)))
                  .finally(() => setBusy(false));
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}

export function NetworkSelect(props: {
  value: string[];
  networks: string[];
  onChange: (v: string[]) => void;
  newName: string;
  onNewName: (v: string) => void;
  newError?: string;
}) {
  const all = [...new Set([...props.networks, ...props.value])];
  return (
    <>
      <Field label="Network" hint="The interfaces this Wi-Fi network bridges into.">
        {(id) => (
          <div class="check-list" id={id} role="group">
            {all.map((n) => (
              <label class="check" key={n}>
                <input
                  type="checkbox"
                  checked={props.value.includes(n)}
                  onChange={(e) =>
                    props.onChange(e.currentTarget.checked ? [...props.value, n] : props.value.filter((x) => x !== n))
                  }
                />
                <span>{n}</span>
              </label>
            ))}
            {all.length === 0 && <span class="muted">No interfaces configured.</span>}
          </div>
        )}
      </Field>
      <Text
        label="Create network"
        mono
        value={props.newName}
        onInput={props.onNewName}
        placeholder="optional, e.g. iot"
        error={props.newError}
        hint="Adds an unconfigured interface with this name and attaches this Wi-Fi network to it."
      />
    </>
  );
}
