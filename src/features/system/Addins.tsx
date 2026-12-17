import { useState } from 'preact/hooks';
import { ADDIN_HELPER, CATALOG, type CatalogEntry } from '../../addins/catalog';
import { type AddinStatus, installedAddins } from '../../addins/registry';
import { useCanWrite } from '../../lib/access';
import { exec, logout } from '../../lib/rpc';
import { AsyncButton, Badge, Button, Card, ErrorBox, Page, Table } from '../../ui/kit';
import { attempt } from '../../ui/toast';

type Action = 'install' | 'remove';

interface Row {
  id: string;
  entry?: CatalogEntry;
  status?: AddinStatus;
  // Done in this session; it takes effect at the next login.
  changed?: Action;
}

async function runHelper(action: Action, id: string) {
  const r = await exec(ADDIN_HELPER, [action, id]);
  if (r.code !== 0)
    throw new Error(r.stderr.trim() || r.stdout.trim() || `${ADDIN_HELPER} ${action} ${id} exited with code ${r.code}`);
}

function StatusCell({ row }: { row: Row }) {
  if (row.changed === 'install') return <Badge tone="info">installed, log in again</Badge>;
  if (row.changed === 'remove') return <Badge tone="info">removed, log in again</Badge>;
  const s = row.status;
  if (!s) return <Badge>not installed</Badge>;
  if (s.state === 'active') return <Badge tone="ok">active {s.addin.version}</Badge>;
  return (
    <>
      <Badge tone="bad">not loaded{s.version ? ` (${s.version})` : ''}</Badge>
      <div class="muted">{s.error}</div>
    </>
  );
}

export function Addins() {
  const canWrite = useCanWrite();
  const installed = installedAddins();
  const [changed, setChanged] = useState<Record<string, Action>>({});
  const rows: Row[] = [
    ...CATALOG.map((entry) => ({ id: entry.id, entry })),
    ...installed.addins.filter((s) => !CATALOG.some((c) => c.id === s.id)).map((s) => ({ id: s.id })),
  ].map((r) => ({ ...r, status: installed.addins.find((s) => s.id === r.id), changed: changed[r.id] }));

  const act = (action: Action, row: Row) =>
    attempt(
      async () => {
        await runHelper(action, row.id);
        setChanged((c) => ({ ...c, [row.id]: action }));
      },
      `${row.entry?.title ?? row.id} ${action === 'install' ? 'installed' : 'removed'}`,
    );

  const isInstalled = (r: Row) => (r.changed ? r.changed === 'install' : r.status !== undefined);

  return (
    <Page title="Add-ins">
      <ErrorBox error={installed.error && `Could not list the installed add-ins: ${installed.error}`} />
      {Object.keys(changed).length > 0 && (
        <div class="warnbox row">
          <span class="grow">
            Log in again to apply the changes: add-ins are loaded, and their router permissions granted, at login.
          </span>
          <Button
            small
            kind="primary"
            onClick={() =>
              void attempt(async () => {
                await logout();
                location.reload();
              })
            }
          >
            Log in again
          </Button>
        </div>
      )}
      <Card>
        <p class="muted">
          Add-ins are optional features that are installed on demand. Installing downloads the add-in of this OpenWrt UI
          version from its GitHub release, so the router needs internet access.
        </p>
        <Table
          rows={rows}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 'name',
              label: 'Add-in',
              render: (r) => (
                <>
                  <b>{r.entry?.title ?? r.id}</b>
                  <div class="muted">{r.entry?.description ?? 'Not part of this OpenWrt UI version.'}</div>
                </>
              ),
            },
            {
              key: 'provides',
              label: 'Provides',
              render: (r) =>
                r.entry
                  ? Object.values(r.entry.protocols)
                      .map((l) => `${l} protocol`)
                      .join(', ') || '—'
                  : '—',
            },
            { key: 'size', label: 'Size', render: (r) => (r.entry ? `about ${r.entry.sizeKb} KB` : '—') },
            { key: 'status', label: 'Status', render: (r) => <StatusCell row={r} /> },
            {
              key: 'actions',
              label: '',
              class: 'actions',
              // Only catalog ids have a granted helper command line; read-only logins get no buttons.
              render: (r) =>
                canWrite &&
                r.entry &&
                (isInstalled(r) ? (
                  <>
                    {r.status?.state === 'failed' && !r.changed && (
                      <AsyncButton small onClick={() => act('install', r)}>
                        Reinstall
                      </AsyncButton>
                    )}{' '}
                    <AsyncButton small kind="danger" onClick={() => act('remove', r)}>
                      Remove
                    </AsyncButton>
                  </>
                ) : (
                  <AsyncButton small kind="primary" onClick={() => act('install', r)}>
                    Install
                  </AsyncButton>
                )),
            },
          ]}
        />
      </Card>
    </Page>
  );
}
