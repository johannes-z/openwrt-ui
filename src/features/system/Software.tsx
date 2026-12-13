import { useState } from 'preact/hooks';
import { bytes } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { call, exec, readFile, RpcError, UBUS_NOT_FOUND } from '../../lib/rpc';
import { AsyncButton, Badge, Card, ErrorBox, Loading, Modal, Page, Pre, Search, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';

interface Pkg {
  name: string;
  version: string;
  size?: number;
}

interface Manager {
  name: 'apk' | 'opkg';
  bin: string;
  db: string;
  update: string[];
  search: (q: string) => string[];
  install: (p: string[]) => string[];
  remove: (p: string[]) => string[];
  parse: (db: string) => Pkg[];
}

const APK: Manager = {
  name: 'apk',
  bin: '/usr/bin/apk',
  db: '/lib/apk/db/installed',
  update: ['update'],
  search: (q) => ['search', q],
  install: (p) => ['add', ...p],
  remove: (p) => ['del', ...p],
  parse: (db) => parseDb(db, 'P:', 'V:', 'I:'),
};

const OPKG: Manager = {
  name: 'opkg',
  bin: '/bin/opkg',
  db: '/usr/lib/opkg/status',
  update: ['update'],
  search: (q) => ['find', `*${q}*`],
  install: (p) => ['install', ...p],
  remove: (p) => ['remove', ...p],
  parse: (db) => parseDb(db, 'Package: ', 'Version: ', 'Installed-Size: '),
};

function parseDb(db: string, nameKey: string, verKey: string, sizeKey: string): Pkg[] {
  return db
    .split(/\n\n+/)
    .flatMap((block) => {
      const get = (k: string) =>
        block
          .split('\n')
          .find((l) => l.startsWith(k))
          ?.slice(k.length)
          .trim();
      const name = get(nameKey);
      return name ? [{ name, version: get(verKey) ?? '', size: Number(get(sizeKey)) || undefined }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// OpenWrt 25+ ships apk; earlier releases ship opkg.
async function detect(): Promise<Manager> {
  try {
    await call('file', 'stat', { path: APK.bin });
    return APK;
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return OPKG;
    throw e;
  }
}

export function Software() {
  const data = useData(async () => {
    const pm = await detect();
    return { pm, pkgs: pm.parse(await readFile(pm.db)) };
  });
  const [q, setQ] = useState('');
  const [install, setInstall] = useState('');
  const [output, setOutput] = useState<{ title: string; text: string }>();
  const pm = data.data?.pm;

  const run = (title: string, args: string[]) =>
    attempt(async () => {
      if (!pm) return;
      setOutput({ title, text: `$ ${pm.name} ${args.join(' ')}\n…` });
      const r = await exec(pm.bin, args);
      setOutput({
        title,
        text: `$ ${pm.name} ${args.join(' ')}\n${r.stdout}${r.stderr}${r.code ? `\n(exit code ${r.code})` : ''}`,
      });
      data.reload();
    });
  const names = install.split(/[\s,]+/).filter(Boolean);
  const rows = (data.data?.pkgs ?? []).filter((p) => !q || p.name.includes(q.toLowerCase()));

  return (
    <Page title="Software" actions={pm && <Badge tone="info">{pm.name}</Badge>}>
      <ErrorBox error={data.error} />
      <Card
        title="Install packages"
        actions={
          pm && (
            <AsyncButton small onClick={() => run('Update package lists', pm.update)}>
              Update lists
            </AsyncButton>
          )
        }
      >
        <div class="row">
          <input
            class="grow"
            style={{ width: 'auto' }}
            value={install}
            onInput={(e) => setInstall(e.currentTarget.value)}
            placeholder="package names, e.g. tcpdump nano"
            aria-label="Packages to install or search"
          />
          <AsyncButton
            disabled={!names.length || !pm}
            onClick={() => (pm ? run(`Search ${names[0] ?? ''}`, pm.search(names[0] ?? '')) : Promise.resolve())}
          >
            Search
          </AsyncButton>
          <AsyncButton
            kind="primary"
            disabled={!names.length || !pm}
            onClick={() => (pm ? run(`Install ${names.join(', ')}`, pm.install(names)) : Promise.resolve())}
          >
            Install
          </AsyncButton>
        </div>
        <p class="muted small">
          Run “Update lists” first after a reboot. Installed packages use flash space, check free space on the Overview
          page.
        </p>
      </Card>
      <Card title={`${data.data?.pkgs.length ?? '…'} installed packages`} actions={<Search value={q} onInput={setQ} />}>
        {data.status === 'loading' ? (
          <Loading lines={10} />
        ) : (
          <Table
            rows={rows}
            rowKey={(p) => p.name}
            columns={[
              { key: 'n', label: 'Package', render: (p) => <b>{p.name}</b>, sort: (p) => p.name },
              { key: 'v', label: 'Version', render: (p) => <code>{p.version}</code> },
              {
                key: 's',
                label: 'Size',
                render: (p) => (p.size ? bytes(p.size) : ''),
                sort: (p) => p.size ?? 0,
                class: 'right',
              },
              {
                key: 'a',
                label: '',
                class: 'actions',
                render: (p) => (
                  <AsyncButton
                    small
                    kind="danger"
                    onClick={() =>
                      pm && confirm(`Remove ${p.name}?`)
                        ? run(`Remove ${p.name}`, pm.remove([p.name]))
                        : Promise.resolve()
                    }
                  >
                    Remove
                  </AsyncButton>
                ),
              },
            ]}
          />
        )}
      </Card>
      {output && (
        <Modal title={output.title} wide onClose={() => setOutput(undefined)}>
          <Pre text={output.text} />
        </Modal>
      )}
    </Page>
  );
}
