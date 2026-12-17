import { useMemo, useState } from 'preact/hooks';
import { useCanWrite } from '../../lib/access';
import { systemInfo } from '../../lib/device';
import { features, invalidateFeatures } from '../../lib/features';
import { bytes, pct } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { errorText, readFile, writeFile } from '../../lib/rpc';
import {
  AsyncButton,
  Badge,
  Button,
  Card,
  Check,
  ErrorBox,
  Loading,
  Meter,
  Modal,
  Page,
  Pre,
  Search,
  Tabs,
  Table,
} from '../../ui/kit';
import { attempt, notify } from '../../ui/toast';
import { execDirect, listDir, removeFile, upload } from './io';
import {
  command,
  type DepNode,
  index,
  type ManagerName,
  type Pkg,
  type PkgIndex,
  parseApkDb,
  parseApkJson,
  parseControl,
  pkgSize,
  resolve,
  upgradable,
} from './packages';

const BIN: Record<ManagerName, string> = { apk: '/usr/bin/apk', opkg: '/bin/opkg' };
const PAGE = 100;

// cgi-io reports no exit code, so success is judged from the package database afterwards where possible.
type Outcome = 'ok' | 'failed' | 'unknown';

type Run = { title: string; command: string } & (
  { state: 'running' } | { state: 'done'; outcome: Outcome; output: string } | { state: 'failed'; error: string }
);

function RunStatus(props: { run: Run }) {
  const r = props.run;
  if (r.state === 'running') return <Badge tone="info">Running…</Badge>;
  if (r.state === 'failed' || r.outcome === 'failed') return <Badge tone="bad">Failed</Badge>;
  if (r.outcome === 'unknown') return <Badge>Finished, check the output</Badge>;
  return <Badge tone="ok">Finished</Badge>;
}

type Check = (installed: PkgIndex) => boolean;

const APK_QUERY = ['query', '--fields', 'all', '--format', 'json'];

// The package databases are readable by every role, unlike the listing commands, which accept arbitrary options.
async function loadInstalled(pm: ManagerName): Promise<PkgIndex> {
  if (pm === 'opkg') return index(parseControl(await readFile('/usr/lib/opkg/status')));
  return index(parseApkDb(await readFile('/lib/apk/db/installed')));
}

// opkg's `info` with a pattern prints every known package, including those from the downloaded lists.
async function loadAvailable(pm: ManagerName): Promise<PkgIndex> {
  if (pm === 'opkg') return index(parseControl(await execDirect(BIN.opkg, ['info', '*'])));
  return index(parseApkJson(await execDirect(BIN.apk, [...APK_QUERY, '--available', '*']), false));
}

async function loadBase() {
  const f = await features();
  const pm: ManagerName | undefined = f.apk ? 'apk' : f.opkg ? 'opkg' : undefined;
  const [installed, info] = await Promise.all([pm ? loadInstalled(pm) : undefined, systemInfo()]);
  return { pm, installed, root: info.root };
}

type Mode = 'available' | 'installed' | 'updates';

interface Row {
  name: string;
  version: string;
  size?: number;
  approx: boolean;
  description: string;
  action: 'install' | 'upgrade' | 'remove' | 'installed';
}

export function Software() {
  const base = useData(loadBase);
  const pm = base.data?.pm;
  const canWrite = useCanWrite();
  const admin = canWrite === true;
  const lists = useData(() => (pm && admin ? loadAvailable(pm) : Promise.resolve(undefined)), [pm, admin]);
  const [tab, setMode] = useState<Mode>('available');
  // Listing available packages needs commands only administrators may run.
  const mode: Mode = admin ? tab : 'installed';
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [run, setRun] = useState<Run>();
  const [dialog, setDialog] = useState<
    | { kind: 'install'; pkg: Pkg; action: 'install' | 'upgrade' }
    | { kind: 'remove'; pkg: Pkg }
    | { kind: 'manual'; target: string }
    | { kind: 'uploaded'; path: string; name: string; size: number; sha256: string }
    | { kind: 'config' }
  >();
  const [manual, setManual] = useState('');

  const installed = base.data?.installed;
  const available = lists.data;
  const updates = useMemo(
    () => (installed && available ? upgradable(installed, available) : []),
    [installed, available],
  );

  const rows = useMemo((): Row[] => {
    if (!installed) return [];
    const avail = available?.pkgs ?? new Map<string, Pkg>();
    const needle = q.toLowerCase();
    const match = (name: string, desc: string) =>
      !needle || name.includes(needle) || desc.toLowerCase().includes(needle);
    const firstLine = (d: string) => {
      const lines = d.split('\n');
      return (lines[0] ?? '').trim() + (lines.length > 1 ? '…' : '');
    };
    const out: Row[] = [];
    if (mode === 'updates') {
      for (const u of updates) {
        const a = avail.get(u.name);
        const desc = firstLine(a?.description ?? '');
        if (match(u.name, desc))
          out.push({
            name: u.name,
            version: `${u.from} » ${u.to}`,
            size: a?.size,
            approx: false,
            description: desc,
            action: 'upgrade',
          });
      }
    } else if (mode === 'installed') {
      for (const p of installed.pkgs.values()) {
        if (!p.installed) continue;
        const a = avail.get(p.name);
        const desc = firstLine(p.description || a?.description || '');
        if (match(p.name, desc))
          out.push({
            name: p.name,
            version: p.version,
            size: p.size ?? a?.size,
            approx: !p.size && !!a?.size,
            description: desc,
            action: 'remove',
          });
      }
    } else {
      for (const p of avail.values()) {
        const desc = firstLine(p.description);
        if (!match(p.name, desc)) continue;
        const inst = installed.pkgs.get(p.name);
        const action = !inst?.installed ? 'install' : inst.version !== p.version ? 'upgrade' : 'installed';
        out.push({ name: p.name, version: p.version, size: p.size, approx: false, description: desc, action });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [installed, available, updates, mode, q]);

  if (!base.data || canWrite === undefined) {
    return (
      <Page title="Software">
        <ErrorBox error={base.error} />
        <Loading lines={10} />
      </Page>
    );
  }
  if (!pm || !installed) {
    return (
      <Page title="Software">
        <p class="muted">Neither opkg nor apk is installed.</p>
      </Page>
    );
  }

  const reloadAll = () => {
    invalidateFeatures();
    base.reload();
    lists.reload();
  };

  // Output and failures go to the open dialog; cgi-io avoids rpcd's 120 s file.exec timeout that large installs exceed.
  const execute = async (title: string, args: string[], check?: Check, after?: () => Promise<unknown>) => {
    setDialog(undefined);
    const cmd = `$ ${pm} ${args.join(' ')}`;
    setRun({ title, command: cmd, state: 'running' });
    try {
      const output = await execDirect(BIN[pm], args, true);
      const outcome: Outcome = check ? (check(await loadInstalled(pm)) ? 'ok' : 'failed') : 'unknown';
      setRun({ title, command: cmd, state: 'done', outcome, output });
    } catch (e) {
      setRun({ title, command: cmd, state: 'failed', error: errorText(e) });
    } finally {
      await after?.().catch(notify.error);
      reloadAll();
    }
  };

  const free = base.data.root ? base.data.root.free * 1024 : undefined;
  const pageRows = rows.slice(page * PAGE, (page + 1) * PAGE);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const open = (r: Row) => {
    if (r.action === 'remove') {
      const p = installed.pkgs.get(r.name);
      if (p) setDialog({ kind: 'remove', pkg: p });
    } else if (r.action !== 'installed') {
      const p = available?.pkgs.get(r.name);
      if (p) setDialog({ kind: 'install', pkg: p, action: r.action });
    }
  };

  const uploadPkg = (file: File) =>
    attempt(async () => {
      const path = `/tmp/upload.${pm === 'apk' ? 'apk' : 'ipk'}`;
      const res = await upload(path, file);
      setDialog({ kind: 'uploaded', path, name: file.name, size: file.size, sha256: res.sha256sum });
    });

  return (
    <Page title="Software" actions={<Badge tone="info">{pm}</Badge>}>
      <ErrorBox error={base.error ?? lists.error} />
      <Card
        title="Package manager"
        actions={
          admin && (
            <>
              <AsyncButton small onClick={() => execute('Update package lists', command(pm, 'update'))}>
                Update lists
              </AsyncButton>
              <label class="btn sm">
                Upload package…
                <input
                  type="file"
                  accept={pm === 'apk' ? '.apk' : '.ipk'}
                  hidden
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (f) void uploadPkg(f);
                  }}
                />
              </label>
              <Button small onClick={() => setDialog({ kind: 'config' })}>
                Configure {pm}
              </Button>
            </>
          )
        }
      >
        {base.data.root && (
          <div style={{ marginBottom: '12px' }}>
            <div class="row small">
              <span>Disk space</span>
              <span class="muted">
                {pct(base.data.root.used, base.data.root.total)}% used ({bytes(base.data.root.used * 1024)} of{' '}
                {bytes(base.data.root.total * 1024)}, {bytes(base.data.root.free * 1024)} free)
              </span>
            </div>
            <Meter value={base.data.root.used} max={base.data.root.total} />
          </div>
        )}
        {admin ? (
          <div class="row">
            <input
              class="grow"
              style={{ width: 'auto' }}
              value={manual}
              onInput={(e) => setManual(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && manual.trim()) setDialog({ kind: 'manual', target: manual.trim() });
              }}
              placeholder="Package name or URL"
              aria-label="Download and install package"
            />
            <Button disabled={!manual.trim()} onClick={() => setDialog({ kind: 'manual', target: manual.trim() })}>
              Install…
            </Button>
          </div>
        ) : (
          <p class="muted small">Available packages, updates and package changes need an administrator login.</p>
        )}
        {admin && (
          <p class="muted small">
            Package operations can break your system: upgrading core packages one by one is not supported, use a
            firmware upgrade instead. After a reboot, run “Update lists” before installing.
          </p>
        )}
      </Card>
      <Card
        title={
          <Tabs
            tabs={
              admin
                ? [
                    ['available', `Available${available ? ` (${available.pkgs.size})` : ''}`],
                    ['installed', 'Installed'],
                    ['updates', `Updates${available ? ` (${updates.length})` : ''}`],
                  ]
                : [['installed', 'Installed']]
            }
            value={mode}
            onChange={(m) => {
              setMode(m);
              setPage(0);
            }}
          />
        }
        actions={
          <Search
            value={q}
            onInput={(v) => {
              setQ(v);
              setPage(0);
            }}
          />
        }
      >
        {mode !== 'installed' && lists.status === 'loading' ? (
          <Loading lines={10} />
        ) : (
          <>
            {mode !== 'installed' && available?.pkgs.size === 0 && (
              <div class="note">No package lists yet. Run “Update lists” to download them.</div>
            )}
            <Table
              rows={pageRows}
              rowKey={(r) => r.name}
              empty={q ? `No packages matching “${q}”.` : 'No packages.'}
              columns={[
                { key: 'n', label: 'Package', render: (r) => <b>{r.name}</b> },
                { key: 'v', label: 'Version', render: (r) => <code class="small">{r.version}</code> },
                {
                  key: 's',
                  label: `Size (.${pm === 'apk' ? 'apk' : 'ipk'})`,
                  class: 'right nowrap',
                  render: (r) => (r.size ? `${r.approx ? '~' : ''}${bytes(r.size)}` : '—'),
                },
                { key: 'd', label: 'Description', render: (r) => <span class="small">{r.description || '—'}</span> },
                {
                  key: 'a',
                  label: '',
                  class: 'actions',
                  render: (r) =>
                    !admin ? null : r.action === 'installed' ? (
                      <Badge>Installed</Badge>
                    ) : (
                      <Button small kind={r.action === 'remove' ? 'danger' : 'primary'} onClick={() => open(r)}>
                        {r.action === 'remove' ? 'Remove…' : r.action === 'upgrade' ? 'Upgrade…' : 'Install…'}
                      </Button>
                    ),
                },
              ]}
            />
            {pages > 1 && (
              <div class="row" style={{ justifyContent: 'center', marginTop: '8px' }}>
                <Button small disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page">
                  «
                </Button>
                <span class="small">
                  {page * PAGE + 1}–{Math.min(rows.length, (page + 1) * PAGE)} of {rows.length}
                </span>
                <Button small disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page">
                  »
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
      {dialog?.kind === 'install' && available && (
        <InstallDialog
          pm={pm}
          pkg={dialog.pkg}
          action={dialog.action}
          installed={installed}
          available={available}
          free={free}
          onClose={() => setDialog(undefined)}
          onRun={(args) =>
            execute(
              `${dialog.action === 'upgrade' ? 'Upgrade' : 'Install'} ${dialog.pkg.name}`,
              args,
              (i) => i.pkgs.get(dialog.pkg.name)?.version === dialog.pkg.version,
            )
          }
        />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveDialog
          pm={pm}
          pkg={dialog.pkg}
          avail={available?.pkgs.get(dialog.pkg.name)}
          onClose={() => setDialog(undefined)}
          onRun={(args) => execute(`Remove ${dialog.pkg.name}`, args, (i) => !i.pkgs.get(dialog.pkg.name)?.installed)}
        />
      )}
      {dialog?.kind === 'manual' && (
        <ManualDialog
          target={dialog.target}
          known={!!available?.providers.has(dialog.target)}
          onClose={() => setDialog(undefined)}
          onRun={() => {
            setManual('');
            const t = dialog.target;
            return execute(
              `Install ${t}`,
              command(pm, 'install', [t]),
              t.includes('/') ? undefined : (i) => i.pkgs.get(t)?.installed === true,
            );
          }}
        />
      )}
      {dialog?.kind === 'uploaded' && (
        <Modal
          title="Install uploaded package"
          onClose={() => {
            removeFile(dialog.path).catch(notify.error);
            setDialog(undefined);
          }}
          footer={
            <>
              <Button
                onClick={() => {
                  removeFile(dialog.path).catch(notify.error);
                  setDialog(undefined);
                }}
              >
                Cancel
              </Button>
              <AsyncButton
                kind="primary"
                onClick={() =>
                  execute(`Install ${dialog.name}`, command(pm, 'install', [dialog.path]), undefined, () =>
                    removeFile(dialog.path),
                  )
                }
              >
                Install
              </AsyncButton>
            </>
          }
        >
          <div class="warnbox">Installing packages from untrusted sources is a potential security risk.</div>
          <ul>
            <li>File: {dialog.name}</li>
            <li>Size: {bytes(dialog.size, 2)}</li>
            <li>
              SHA-256: <code class="small">{dialog.sha256}</code>
            </li>
          </ul>
        </Modal>
      )}
      {dialog?.kind === 'config' && <FeedConfig pm={pm} onClose={() => setDialog(undefined)} />}
      {run && (
        <Modal title={run.title} wide onClose={() => setRun(undefined)} footer={<RunStatus run={run} />}>
          <Pre
            text={`${run.command}\n${run.state === 'done' ? run.output : run.state === 'failed' ? run.error : ''}`}
          />
        </Modal>
      )}
    </Page>
  );
}

const STATUS_LABEL: Record<DepNode['status'], [string, 'ok' | 'warn' | 'bad' | 'info' | 'muted']> = {
  installed: ['Installed', 'ok'],
  install: ['Not installed', 'info'],
  upgrade: ['Needs upgrade', 'warn'],
  incompatible: ['Version incompatible', 'bad'],
  missing: ['Not available', 'bad'],
};

function DepTree(props: { nodes: DepNode[] }) {
  if (!props.nodes.length) return null;
  return (
    <ul class="small" style={{ paddingLeft: '1.2em', margin: '4px 0' }}>
      {props.nodes.map((n) => (
        <li key={n.name}>
          {n.pkg?.name ?? n.name}
          {n.constraint && <span class="muted"> ({n.constraint})</span>}
          {n.pkg && pkgSize(n.pkg) > 0 && <span class="muted"> {bytes(pkgSize(n.pkg))}</span>}{' '}
          <Badge tone={STATUS_LABEL[n.status][1]}>{STATUS_LABEL[n.status][0]}</Badge>
          {n.alternatives.length > 0 && <span class="muted"> or {n.alternatives.join(' | ')}</span>}
          <DepTree nodes={n.children} />
        </li>
      ))}
    </ul>
  );
}

function InstallDialog(props: {
  pm: ManagerName;
  pkg: Pkg;
  action: 'install' | 'upgrade';
  installed: PkgIndex;
  available: PkgIndex;
  free?: number;
  onClose: () => void;
  onRun: (args: string[]) => Promise<unknown>;
}) {
  const [overwrite, setOverwrite] = useState(false);
  const p = props.pkg;
  const r = useMemo(() => resolve(p.depends, props.installed, props.available), [p, props.installed, props.available]);
  const total = pkgSize(p) + r.install.reduce((n, x) => n + pkgSize(x), 0);
  const tooBig = props.free !== undefined && total > props.free;
  return (
    <Modal
      title={`${props.action === 'upgrade' ? 'Upgrade' : 'Install'} ${p.name}`}
      wide
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="primary"
            onClick={() => props.onRun(command(props.pm, props.action, [p.name], { overwrite }))}
          >
            {props.action === 'upgrade' ? 'Upgrade' : 'Install'}
          </AsyncButton>
        </>
      }
    >
      <ul>
        <li>
          <b>Version:</b> {p.version}
        </li>
        <li>
          <b>Size:</b>{' '}
          {p.installedSize
            ? `~${bytes(p.installedSize)} installed`
            : p.size
              ? `~${bytes(p.size)} compressed`
              : 'unknown'}
        </li>
        {r.tree.length > 0 && (
          <li>
            <b>Dependencies:</b>
            <DepTree nodes={r.tree} />
          </li>
        )}
      </ul>
      {p.description && <p style={{ whiteSpace: 'pre-line' }}>{p.description}</p>}
      {r.errors.length > 0 ? (
        <div class="error-box">
          {r.errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      ) : (
        <p>
          Requires about {bytes(total)} for {r.install.length + 1} package{r.install.length ? 's' : ''}
          {props.free !== undefined && <>, {bytes(props.free)} free</>}.
        </p>
      )}
      {tooBig && <div class="warnbox">The packages probably do not fit into the free space.</div>}
      <Check label="Allow overwriting conflicting package files" checked={overwrite} onChange={setOverwrite} />
    </Modal>
  );
}

function RemoveDialog(props: {
  pm: ManagerName;
  pkg: Pkg;
  avail?: Pkg;
  onClose: () => void;
  onRun: (args: string[]) => Promise<unknown>;
}) {
  // apk always removes dependencies nothing else needs.
  const [autoremove, setAutoremove] = useState(true);
  const a = props.avail;
  return (
    <Modal
      title={`Remove ${props.pkg.name}`}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="danger"
            onClick={() => props.onRun(command(props.pm, 'remove', [props.pkg.name], { autoremove }))}
          >
            Remove
          </AsyncButton>
        </>
      }
    >
      <ul>
        <li>
          <b>Version:</b> {props.pkg.version}
        </li>
        <li>
          <b>Size:</b>{' '}
          {props.pkg.installedSize
            ? bytes(props.pkg.installedSize)
            : a?.installedSize
              ? `~${bytes(a.installedSize)} installed`
              : a?.size
                ? `~${bytes(a.size)} compressed`
                : 'unknown'}
        </li>
      </ul>
      {(props.pkg.description || a?.description) && (
        <p style={{ whiteSpace: 'pre-line' }}>{props.pkg.description || a?.description}</p>
      )}
      <p class="muted small">Packages that depend on {props.pkg.name} are removed as well.</p>
      {props.pm === 'opkg' ? (
        <Check label="Automatically remove unused dependencies" checked={autoremove} onChange={setAutoremove} />
      ) : (
        <p class="muted small">apk removes dependencies that are no longer needed automatically.</p>
      )}
    </Modal>
  );
}

function ManualDialog(props: { target: string; known: boolean; onClose: () => void; onRun: () => Promise<unknown> }) {
  const url = props.target.includes('/');
  const blocked = !url && !props.known;
  return (
    <Modal
      title="Install package"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          {!blocked && (
            <AsyncButton kind="primary" onClick={props.onRun}>
              Install
            </AsyncButton>
          )}
        </>
      }
    >
      {url ? (
        <div class="warnbox">
          Installing packages from untrusted sources is a potential security risk. Really install{' '}
          <code>{props.target}</code>?
        </div>
      ) : blocked ? (
        <p>
          The package <code>{props.target}</code> is not available in any configured repository. Run “Update lists” if
          the lists are outdated.
        </p>
      ) : (
        <p>
          Install <code>{props.target}</code>?
        </p>
      )}
    </Modal>
  );
}

async function feedFiles(pm: ManagerName): Promise<Record<string, string>> {
  const paths =
    pm === 'apk'
      ? [
          '/etc/apk/repositories.d/customfeeds.list',
          '/etc/apk/repositories.d/distfeeds.list',
          ...(await listDir('/etc/apk'))
            .filter((e) => e.type === 'file' && e.name === 'repositories')
            .map(() => '/etc/apk/repositories'),
        ]
      : [
          '/etc/opkg.conf',
          ...(await listDir('/etc/opkg'))
            .filter((e) => e.type === 'file' && e.name.endsWith('.conf'))
            .map((e) => `/etc/opkg/${e.name}`),
        ];
  const texts = await Promise.all(paths.map(async (p): Promise<[string, string]> => [p, await readFile(p)]));
  return Object.fromEntries(texts.sort(([a], [b]) => a.localeCompare(b)));
}

function FeedConfig(props: { pm: ManagerName; onClose: () => void }) {
  const files = useData(() => feedFiles(props.pm));
  const [edits, setEdits] = useState<Record<string, string>>({});
  const changed = Object.entries(edits).filter(([p, t]) => t !== files.data?.[p]);
  const save = async () => {
    await Promise.all(changed.map(([p, t]) => writeFile(p, t.endsWith('\n') || !t ? t : `${t}\n`)));
    props.onClose();
  };
  return (
    <Modal
      title={`${props.pm} configuration`}
      wide
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton kind="primary" disabled={!changed.length} onClick={() => attempt(save, 'Configuration saved')}>
            Save
          </AsyncButton>
        </>
      }
    >
      <p class="muted small" style={{ marginTop: 0 }}>
        {props.pm === 'apk'
          ? 'Repository lists used by apk. Add your own repositories to customfeeds.list; changes to the other files are usually not kept by sysupgrade.'
          : 'Configuration files of opkg. Use opkg.conf for global settings and customfeeds.conf for your own repositories; changes to the other files are usually not kept by sysupgrade.'}
      </p>
      <ErrorBox error={files.error} />
      {!files.data ? (
        <Loading lines={6} />
      ) : (
        Object.entries(files.data).map(([path, text]) => (
          <div key={path} style={{ marginBottom: '12px' }}>
            <h3 class="small mono">{path}</h3>
            <textarea
              class="mono"
              aria-label={path}
              spellcheck={false}
              rows={Math.min(Math.max((edits[path] ?? text).split('\n').length, 3), 10) + 1}
              value={edits[path] ?? text}
              onInput={(e) => {
                const v = e.currentTarget.value;
                setEdits((x) => ({ ...x, [path]: v }));
              }}
            />
          </div>
        ))
      )}
    </Modal>
  );
}
