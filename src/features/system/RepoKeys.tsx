import { useState } from 'preact/hooks';
import { useCanWrite } from '../../lib/access';
import { features } from '../../lib/features';
import { useData } from '../../lib/hooks';
import { errorText, readFile } from '../../lib/rpc';
import { AsyncButton, Card, ErrorBox, Field, Loading, Page, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { listDir, removeFile, writeFileMode } from './io';
import type { ManagerName } from './packages';
import { isDuplicateKey, isProtectedKey, KEY_DIR, keyFileName, keyFormatError } from './repoKeyRules';

interface KeyFile {
  name: string;
  key: string;
}

async function load() {
  const f = await features();
  const pm: ManagerName | undefined = f.apk ? 'apk' : f.opkg ? 'opkg' : undefined;
  if (!pm) return { pm, keys: [] };
  const dir = KEY_DIR[pm];
  const entries = (await listDir(dir)).filter((e) => e.type === 'file').sort((a, b) => a.name.localeCompare(b.name));
  const keys = await Promise.all(
    entries.map(async (e): Promise<KeyFile> => ({ name: e.name, key: await readFile(`${dir}/${e.name}`) })),
  );
  return { pm, keys };
}

async function fetchKey(url: string): Promise<{ key: string; source: string }> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new Error(`Could not fetch the key (the server may not allow browser downloads): ${errorText(e)}`, {
      cause: e,
    });
  }
  if (!res.ok) throw new Error(`Could not fetch the key: HTTP ${res.status}`);
  return { key: (await res.text()).trim(), source: res.url || url };
}

export function RepoKeys() {
  const canWrite = useCanWrite();
  // The key directories are readable by administrators only.
  const data = useData(() => (canWrite ? load() : Promise.resolve(undefined)), [canWrite]);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string>();
  const pm = data.data?.pm;

  const validate = async (text: string, source?: string): Promise<{ key: string; name: string } | string> => {
    if (!pm || !data.data) return 'Still loading';
    let key = text.trim();
    let from = source;
    if (!source && /^https?:\/\/\S+$/i.test(key)) {
      try {
        ({ key, source: from } = await fetchKey(key));
      } catch (e) {
        return errorText(e);
      }
    }
    const existing = data.data.keys;
    const err =
      keyFormatError(pm, key) ??
      (isDuplicateKey(
        existing.map((k) => k.key),
        key,
      )
        ? 'This repository key is already present.'
        : undefined);
    if (err) return err;
    const name = keyFileName(pm, from, Date.now());
    if (existing.some((k) => k.name === name)) return `A key file named ${name} already exists.`;
    return { key, name };
  };

  const add = async (text: string, source?: string) => {
    const r = await validate(text, source);
    if (typeof r === 'string') {
      setError(r);
      return;
    }
    setError(undefined);
    await attempt(async () => {
      if (!pm) return;
      await writeFileMode(`${KEY_DIR[pm]}/${r.name}`, `${r.key}\n`, 0o600);
      setInput('');
      data.reload();
    }, `Key ${r.name} added`);
  };

  const remove = (k: KeyFile) =>
    pm && confirm(`Delete the repository key ${k.name}?`)
      ? attempt(async () => {
          await removeFile(`${KEY_DIR[pm]}/${k.name}`);
          data.reload();
        }, 'Key deleted')
      : Promise.resolve();

  return (
    <Page title="Repository keys">
      <ErrorBox error={data.error} />
      {canWrite === false ? (
        <p class="muted">Repository keys can be viewed and changed by administrators only.</p>
      ) : !data.data ? (
        <Loading lines={6} />
      ) : !pm ? (
        <p class="muted">No package manager is installed.</p>
      ) : (
        <>
          <Card title={`Keys in ${KEY_DIR[pm]}`}>
            <p class="muted small" style={{ marginTop: 0 }}>
              Each public key of an official or third-party repository lets {pm} install packages from lists signed by
              it. Official keys are protected.
            </p>
            <Table
              rows={data.data.keys}
              rowKey={(k) => k.name}
              empty="No repository keys."
              columns={[
                { key: 'n', label: 'Name', render: (k) => <b>{k.name}</b>, sort: (k) => k.name },
                { key: 'k', label: 'Key', render: (k) => <pre class="output small">{k.key.trim()}</pre> },
                {
                  key: 'a',
                  label: '',
                  class: 'actions',
                  render: (k) => (
                    <AsyncButton
                      small
                      kind="danger"
                      disabled={isProtectedKey(k.name)}
                      title={isProtectedKey(k.name) ? 'Official keys are protected' : undefined}
                      onClick={() => remove(k)}
                    >
                      Delete
                    </AsyncButton>
                  ),
                },
              ]}
            />
          </Card>
          <Card
            title="Add key"
            actions={
              <AsyncButton kind="primary" small disabled={!input.trim()} onClick={() => add(input)}>
                Add key
              </AsyncButton>
            }
          >
            <Field
              label="Public key"
              hint={`Paste the key file content or a URL to it, or drop a key file here. ${pm === 'apk' ? 'apk needs PEM keys.' : 'opkg needs usign keys; a dropped file keeps its name, which opkg uses to find the key.'}`}
              error={error}
            >
              {(id) => (
                <textarea
                  id={id}
                  class="mono"
                  value={input}
                  spellcheck={false}
                  placeholder="-----BEGIN PUBLIC KEY----- …, untrusted comment: … or https://…"
                  onInput={(e) => setInput(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void add(input);
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    for (const f of e.dataTransfer?.files ?? []) void f.text().then((t) => add(t, f.name));
                  }}
                />
              )}
            </Field>
          </Card>
        </>
      )}
    </Page>
  );
}
