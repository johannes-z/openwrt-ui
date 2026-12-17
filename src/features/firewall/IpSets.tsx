import { movedOrder } from '../../lib/section-order';
import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { useConfigs, useData } from '../../lib/hooks';
import { call, RpcError, session, UBUS_NOT_FOUND } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Button,
  Card,
  Check,
  ErrorBox,
  ListInput,
  Loading,
  Modal,
  Page,
  SaveFooter,
  Select,
  Switch,
  Table,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { ipsetErrors, matchChoices, uploadName } from './editing';
import { useFwEnv } from './env';
import { enabled } from './model';
import { cloneOptions, hasErrors, saveSection } from './widgets';

const UPLOADS = '/etc/luci-uploads';

async function uploadFile(file: File): Promise<string> {
  const name = uploadName(file.name);
  if (!name) throw new Error(`"${file.name}" cannot be used as a file name on the router`);
  const path = `${UPLOADS}/${name}`;
  const form = new FormData();
  form.append('sessionid', session.id);
  form.append('filename', path);
  form.append('filedata', file);
  const res = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Upload failed: HTTP ${res.status} ${await res.text()}`);
  return path;
}

// Files uploaded earlier; the directory only exists after the first upload.
async function listUploads(): Promise<string[]> {
  try {
    const r = await call<{ entries?: { name: string; type: string }[] }>('file', 'list', { path: UPLOADS });
    return (r.entries ?? []).filter((e) => e.type === 'file').map((e) => `${UPLOADS}/${e.name}`);
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
    throw e;
  }
}

type Editing = { s: Section } | { initial?: Section };

export function IpSets() {
  const cfg = useConfigs('firewall');
  const env = useFwEnv();
  const [editing, setEditing] = useState<Editing>();
  const fw = cfg.data?.firewall ?? [];
  const sets = fw.filter((s) => s['.type'] === 'ipset');
  return (
    <Page
      title="IP sets"
      actions={
        <Button kind="primary" onClick={() => setEditing({})}>
          Add IP set
        </Button>
      }
    >
      <ErrorBox error={cfg.error ?? env.error} />
      <p class="muted small">
        IP sets match large address lists in one rule. Reference them from traffic rules and port forwards ("Use
        ipset"). firewall4 does not support port ranges in sets.
      </p>
      <Card>
        {cfg.status === 'loading' ? (
          <Loading lines={3} />
        ) : (
          <Table
            rows={sets}
            onMove={(item, target) => {
              const order = movedOrder(fw, sets, item, target);
              if (order.length) void attempt(() => uci.reorder('firewall', order));
            }}
            rowKey={(s) => s['.name']}
            rowClass={(s) => (enabled(s) ? '' : 'disabled')}
            empty="No IP sets."
            columns={[
              {
                key: 'on',
                label: '',
                class: 'fit',
                render: (s) => (
                  <Switch
                    label="Enabled"
                    checked={enabled(s)}
                    onChange={(v) => void attempt(() => uci.set('firewall', s['.name'], { enabled: v ? null : '0' }))}
                  />
                ),
              },
              {
                key: 'name',
                label: 'Name',
                render: (s) => (
                  <>
                    <b>{opt(s, 'name') ?? opt(s, 'external') ?? '—'}</b>
                    {opt(s, 'comment') && <span class="muted small"> {opt(s, 'comment')}</span>}
                  </>
                ),
              },
              { key: 'family', label: 'Family', render: (s) => opt(s, 'family') ?? 'ipv4' },
              { key: 'match', label: 'Match', render: (s) => <code>{list(s, 'match').join(', ')}</code> },
              {
                key: 'entries',
                label: 'Entries',
                render: (s) => (
                  <span class="small">
                    {list(s, 'entry').length} {list(s, 'entry').length === 1 ? 'entry' : 'entries'}
                    {opt(s, 'loadfile') && <span class="muted"> + {opt(s, 'loadfile')}</span>}
                  </span>
                ),
              },
              {
                key: 'act',
                label: '',
                class: 'actions fit',
                render: (s) => (
                  <>
                    <Button small onClick={() => setEditing({ s })}>
                      Edit
                    </Button>{' '}
                    <Button small onClick={() => setEditing({ initial: { ...s, ...cloneOptions(s) } })}>
                      Clone
                    </Button>{' '}
                    <AsyncButton
                      small
                      kind="danger"
                      onClick={() =>
                        confirm(`Delete IP set "${opt(s, 'name') ?? s['.name']}"?`)
                          ? attempt(() => uci.remove('firewall', s['.name']), 'Deleted (staged)')
                          : Promise.resolve()
                      }
                    >
                      Delete
                    </AsyncButton>
                  </>
                ),
              },
            ]}
          />
        )}
      </Card>
      {editing && env.data && (
        <IpSetEditor
          s={'s' in editing ? editing.s : undefined}
          initial={'initial' in editing ? editing.initial : undefined}
          all={fw}
          fw4={env.data.fw4}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

function IpSetEditor(props: { s?: Section; initial?: Section; all: Section[]; fw4: boolean; onClose: () => void }) {
  const { fw4 } = props;
  const d = useDraft(
    props.s
      ? options(props.s)
      : props.initial
        ? options(props.initial)
        : { name: '', family: 'ipv4', match: ['src_ip'] },
  );
  const uploads = useData(listUploads);
  const storage = d.str('storage');
  // fw3 picks hash storage unless told otherwise.
  const method = storage || 'hash';
  const match = d.arr('match');
  const has = (re: RegExp) => match.some((m) => re.test(m));
  const external = !fw4 && d.str('external') !== '';
  const ipv4 = d.str('family') === 'ipv4' || d.str('family') === '';
  // ipsets.js dependencies of the fw3-only options on storage, family and match types.
  const fw3 = {
    iprange: (ipv4 && method === 'bitmap' && has(/_ip|_mac/)) || (method === 'hash' && has(/_ip/)),
    entry: fw4 || (method === 'hash' && has(/_ip|_net|_mac/)),
    portrange: has(/_port/) && ((ipv4 && method === 'bitmap') || method === 'hash'),
    netmask: (ipv4 && method === 'bitmap' && has(/_ip/)) || (method === 'hash' && has(/_ip/)),
    maxelem: fw4 || method === 'hash' || method === 'list',
    hashsize: method === 'hash',
  };
  // fw3 drops options whose storage or match type does not use them, like LuCI's depends; fw4 has none of them.
  const after: uci.Options = fw4
    ? d.draft
    : {
        ...d.draft,
        ...(fw3.iprange ? {} : { iprange: '' }),
        ...(fw3.entry ? {} : { entry: [] }),
        ...(fw3.portrange ? {} : { portrange: '' }),
        ...(fw3.netmask ? {} : { netmask: '' }),
        ...(fw3.maxelem ? {} : { maxelem: '' }),
        ...(fw3.hashsize ? {} : { hashsize: '' }),
        ...(external ? { name: '' } : {}),
      };
  // Validated after hiding, so values of options that no longer apply cannot block saving.
  const errors = ipsetErrors(after, fw4);
  const loadfile = d.str('loadfile');
  return (
    <Modal
      title={props.s ? 'Edit IP set' : props.initial ? 'Clone IP set' : 'Add IP set'}
      wide
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={hasErrors(errors)}
          save={() => saveSection('ipset', props.s, after, { cloneOf: props.initial, all: props.all })}
        />
      }
    >
      {!external && <Text label="Name" value={d.str('name')} onInput={(v) => d.set('name', v)} error={errors.name} />}
      {!fw4 && (
        <Text
          label="Refer to external set"
          value={d.str('external')}
          onInput={(v) => d.set('external', v)}
          placeholder="none"
          error={external ? undefined : !d.str('name') && errors.name}
          hint="Use a set created outside the firewall instead of defining one here."
        />
      )}
      <Text label="Comment" value={d.str('comment')} onInput={(v) => d.set('comment', v)} />
      <Select
        label="Family"
        value={d.str('family') || 'ipv4'}
        onChange={(v) => d.set('family', v)}
        options={[
          ['any', 'IPv4 and IPv6'],
          ['ipv4', 'IPv4'],
          ['ipv6', 'IPv6'],
        ]}
      />
      <ListInput
        label="Packet fields to match"
        values={match}
        onChange={(v) => d.set('match', v)}
        datalist="ipset-match"
        error={errors.match}
        hint="direction_datatype, e.g. src_ip or dest_net; the direction prefix is optional."
      />
      <datalist id="ipset-match">
        {matchChoices(fw4).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {!fw4 && (
        <Select
          label="Storage method"
          value={storage}
          onChange={(v) => d.set('storage', v)}
          options={[
            ['', 'automatic'],
            ['bitmap', 'bitmap'],
            ['hash', 'hash'],
            ['list', 'list'],
          ]}
          error={errors.storage}
        />
      )}
      {!fw4 && fw3.iprange && (
        <Text
          label="IP (range)"
          value={d.str('iprange')}
          onInput={(v) => d.set('iprange', v)}
          placeholder="ip[/cidr]"
          error={errors.iprange}
        />
      )}
      {fw3.entry && (
        <ListInput
          label={fw4 ? 'IPs, networks or MACs' : 'IPs or networks'}
          values={d.arr('entry')}
          onChange={(v) => d.set('entry', v)}
          placeholder="ip[/cidr] or MAC"
          error={errors.entry}
        />
      )}
      {!fw4 && fw3.portrange && (
        <Text
          label="Port range"
          value={d.str('portrange')}
          onInput={(v) => d.set('portrange', v)}
          placeholder="fromport-toport"
          error={errors.portrange}
        />
      )}
      {!fw4 && fw3.netmask && (
        <Text label="Netmask" value={d.str('netmask')} onInput={(v) => d.set('netmask', v)} error={errors.netmask} />
      )}
      {fw3.maxelem && (
        <Text
          label={fw4 ? 'Max entries' : 'Max length'}
          value={d.str('maxelem')}
          onInput={(v) => d.set('maxelem', v)}
          placeholder="65536"
          error={errors.maxelem}
        />
      )}
      {!fw4 && fw3.hashsize && (
        <Text
          label="Initial hash size"
          value={d.str('hashsize')}
          onInput={(v) => d.set('hashsize', v)}
          placeholder="1024"
          error={errors.hashsize}
        />
      )}
      <Text
        label="Include file"
        value={loadfile}
        onInput={(v) => d.set('loadfile', v)}
        list="ipset-uploads"
        placeholder="none"
        hint="File with one address, network or MAC per line."
      />
      <datalist id="ipset-uploads">
        {(uploads.data ?? []).map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <div class="field">
        <span />
        <div class="row">
          <label class="btn sm">
            Upload file…
            <input
              type="file"
              hidden
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (f)
                  void attempt(async () => {
                    d.set('loadfile', await uploadFile(f));
                    uploads.reload();
                  }, `Uploaded to ${UPLOADS}`);
              }}
            />
          </label>
          {loadfile.startsWith(`${UPLOADS}/`) && (uploads.data ?? []).includes(loadfile) && (
            <AsyncButton
              small
              kind="danger"
              onClick={() =>
                confirm(`Delete ${loadfile} from the router?`)
                  ? attempt(async () => {
                      await call('file', 'remove', { path: loadfile });
                      d.set('loadfile', '');
                      uploads.reload();
                    }, 'File deleted')
                  : Promise.resolve()
              }
            >
              Delete file
            </AsyncButton>
          )}
        </div>
      </div>
      <ErrorBox error={uploads.error} />
      <Text
        label="Timeout"
        value={d.str('timeout')}
        onInput={(v) => d.set('timeout', v)}
        placeholder="0"
        error={errors.timeout}
        hint="Seconds an entry stays in the set; 0 keeps entries permanently."
      />
      <Check label="Counters" checked={d.flag('counters')} onChange={(v) => d.setFlag('counters', v)} />
    </Modal>
  );
}
