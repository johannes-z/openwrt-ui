import { useState } from 'preact/hooks';
import { useData } from '../../lib/hooks';
import { readFile } from '../../lib/rpc';
import { AsyncButton, Card, ErrorBox, ListItem, Loading } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { writeFileMode } from './io';
import { addKey, keysOf, type KeyLine, parseKeyFile, serializeKeyFile } from './sshKeys';

const KEYS = '/etc/dropbear/authorized_keys';

export function SshKeys() {
  const file = useData(async () => parseKeyFile(await readFile(KEYS)));
  const [input, setInput] = useState('');
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState(false);

  const save = (lines: KeyLine[], done: string) =>
    attempt(async () => {
      // dropbear ignores an authorized_keys file that others can write; 0600 matches what LuCI creates.
      await writeFileMode(KEYS, serializeKeyFile(lines), 0o600);
      file.reload();
    }, done);

  const add = async (text: string) => {
    if (!file.data || !text.trim()) return;
    const r = addKey(file.data, text.trim());
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(undefined);
    setInput('');
    await save(r.lines, 'Key added');
  };

  const keys = keysOf(file.data ?? []);
  return (
    <Card title="SSH public keys">
      <p class="muted small" style={{ marginTop: 0 }}>
        Public keys allow passwordless SSH logins with higher security than passwords. Paste an OpenSSH public key or
        drop a .pub file on the field below.
      </p>
      <ErrorBox error={file.error} />
      {file.status === 'loading' ? (
        <Loading lines={2} />
      ) : (
        <div class="list">
          {keys.length === 0 && <p class="muted">No public keys present yet.</p>}
          {keys.map((k) => (
            <ListItem
              key={k.src}
              head={<b>{k.comment || 'Unnamed key'}</b>}
              actions={
                <AsyncButton
                  small
                  kind="danger"
                  onClick={() =>
                    file.data && confirm(`Delete the key "${k.comment || k.fingerprint}"?`)
                      ? save(
                          file.data.filter((l) => l !== k),
                          'Key deleted',
                        )
                      : Promise.resolve()
                  }
                >
                  Delete
                </AsyncButton>
              }
            >
              <span class="small">
                {k.type}, {k.strength}
                {k.options.length > 0 && (
                  <>
                    {' '}
                    / Options: <code>{k.options.join(', ')}</code>
                  </>
                )}
              </span>
              <br />
              <code class="small ellipsis" title={k.src}>
                {k.fingerprint}
              </code>
            </ListItem>
          ))}
        </div>
      )}
      <div
        class="row"
        style={{ marginTop: '12px', outline: dragging ? '2px dashed currentColor' : undefined }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer?.files[0];
          if (f) void f.text().then(add);
        }}
      >
        <input
          class="grow mono"
          style={{ width: 'auto' }}
          value={input}
          placeholder="Paste or drag SSH key file…"
          aria-label="New public key"
          onInput={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add(input);
          }}
        />
        <AsyncButton disabled={!input.trim() || !file.data} onClick={() => add(input)}>
          Add key
        </AsyncButton>
      </div>
      <ErrorBox error={error} />
    </Card>
  );
}
