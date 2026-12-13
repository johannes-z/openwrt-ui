import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { isHostname, isIp4, isIp6 } from '../../lib/net';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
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
  Table,
  Tabs,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { useDhcp } from './data';

export function Dns() {
  const x = useDhcp();
  const [tab, setTab] = useState<'settings' | 'records'>('settings');
  return (
    <Page title="DNS">
      <Tabs
        tabs={[
          ['settings', 'Resolver settings'],
          ['records', 'Local records'],
        ]}
        value={tab}
        onChange={setTab}
      />
      <ErrorBox error={x.error} />
      {!x.ready ? (
        <Loading lines={8} />
      ) : tab === 'settings' ? (
        x.dnsmasq ? (
          <Settings key={x.dnsmasq['.name']} s={x.dnsmasq} />
        ) : (
          <Card>
            <p class="muted">dnsmasq is not configured.</p>
          </Card>
        )
      ) : (
        <Records dhcp={x.dhcp} domain={x.domain} />
      )}
    </Page>
  );
}

function Settings(props: { s: Section }) {
  const d = useDraft(options(props.s));
  const dirty = JSON.stringify(d.draft) !== JSON.stringify(options(props.s));
  return (
    <Card
      actions={
        <AsyncButton
          kind="primary"
          disabled={!dirty}
          onClick={() =>
            attempt(() => uci.saveDiff('dhcp', props.s['.name'], options(props.s), d.draft), 'Changes staged')
          }
        >
          Save
        </AsyncButton>
      }
    >
      <Text
        label="Local domain"
        value={d.str('domain')}
        onInput={(v) => d.set('domain', v)}
        hint="Appended to DHCP hostnames, e.g. nas.lan"
      />
      <Text
        label="Local server"
        value={d.str('local')}
        onInput={(v) => d.set('local', v)}
        hint="Queries for this domain are answered locally only, e.g. /lan/"
      />
      <ListInput
        label="Upstream DNS servers"
        values={d.arr('server')}
        onChange={(v) => d.set('server', v)}
        placeholder="1.1.1.1 or /example.com/10.0.0.1"
        hint="Leave empty to use the servers your ISP provides."
      />
      <Check
        label="Ignore resolv file (use only the servers above)"
        checked={d.flag('noresolv')}
        onChange={(v) => d.setFlag('noresolv', v)}
      />
      <Check
        label="Query upstream servers in order"
        checked={d.flag('strictorder')}
        onChange={(v) => d.setFlag('strictorder', v)}
      />
      <ListInput
        label="Address overrides"
        values={d.arr('address')}
        onChange={(v) => d.set('address', v)}
        placeholder="/ads.example.com/0.0.0.0"
        hint="Answer a domain with a fixed address (e.g. for blocking)."
      />
      <Check
        label="Rebind protection"
        checked={d.flag('rebind_protection')}
        onChange={(v) => d.setFlag('rebind_protection', v)}
        hint="Discard upstream answers pointing into private address ranges."
      />
      <ListInput
        label="Rebind exceptions"
        values={d.arr('rebind_domain')}
        onChange={(v) => d.set('rebind_domain', v)}
        placeholder="/plex.direct/"
      />
      <Check
        label="Domain required (don't forward plain names)"
        checked={d.flag('domainneeded')}
        onChange={(v) => d.setFlag('domainneeded', v)}
      />
      <Check
        label="Filter private reverse lookups"
        checked={d.flag('boguspriv')}
        onChange={(v) => d.setFlag('boguspriv', v)}
      />
      <Check
        label="Only answer local subnets"
        checked={d.flag('localservice')}
        onChange={(v) => d.setFlag('localservice', v)}
      />
      <Check
        label="Authoritative DHCP"
        checked={d.flag('authoritative')}
        onChange={(v) => d.setFlag('authoritative', v)}
      />
      <Check label="Log queries" checked={d.flag('logqueries')} onChange={(v) => d.setFlag('logqueries', v)} />
      <Text label="Cache size" value={d.str('cachesize')} onInput={(v) => d.set('cachesize', v)} placeholder="150" />
    </Card>
  );
}

function Records(props: { dhcp: Section[]; domain: string }) {
  const [editing, setEditing] = useState<{ type: 'domain' | 'cname'; s?: Section }>();
  const domains = props.dhcp.filter((s) => s['.type'] === 'domain');
  const cnames = props.dhcp.filter((s) => s['.type'] === 'cname');
  const del = (s: Section) => attempt(() => uci.remove('dhcp', s['.name']), 'Record removed (staged)');
  return (
    <div class="stack">
      <Card
        title="Host records (A/AAAA)"
        actions={
          <Button small kind="primary" onClick={() => setEditing({ type: 'domain' })}>
            Add record
          </Button>
        }
      >
        <Table
          rows={domains}
          rowKey={(s) => s['.name']}
          empty="No host records."
          columns={[
            {
              key: 'n',
              label: 'Name',
              render: (s) => (
                <code>
                  {opt(s, 'name')}
                  {opt(s, 'name')?.includes('.') ? '' : `.${props.domain}`}
                </code>
              ),
            },
            { key: 'ip', label: 'Address', render: (s) => <code>{opt(s, 'ip')}</code> },
            {
              key: 'a',
              label: '',
              class: 'actions',
              render: (s) => (
                <>
                  <Button small onClick={() => setEditing({ type: 'domain', s })}>
                    Edit
                  </Button>{' '}
                  <AsyncButton small kind="danger" onClick={() => del(s)}>
                    Delete
                  </AsyncButton>
                </>
              ),
            },
          ]}
        />
      </Card>
      <Card
        title="Aliases (CNAME)"
        actions={
          <Button small kind="primary" onClick={() => setEditing({ type: 'cname' })}>
            Add alias
          </Button>
        }
      >
        <Table
          rows={cnames}
          rowKey={(s) => s['.name']}
          empty="No aliases."
          columns={[
            { key: 'n', label: 'Alias', render: (s) => <code>{opt(s, 'cname')}</code> },
            { key: 't', label: 'Target', render: (s) => <code>{opt(s, 'target')}</code> },
            {
              key: 'a',
              label: '',
              class: 'actions',
              render: (s) => (
                <>
                  <Button small onClick={() => setEditing({ type: 'cname', s })}>
                    Edit
                  </Button>{' '}
                  <AsyncButton small kind="danger" onClick={() => del(s)}>
                    Delete
                  </AsyncButton>
                </>
              ),
            },
          ]}
        />
      </Card>
      {editing && <RecordEditor {...editing} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

function RecordEditor(props: { type: 'domain' | 'cname'; s?: Section; onClose: () => void }) {
  const d = useDraft(props.s ? options(props.s) : {});
  const [k1, k2] = props.type === 'domain' ? ['name', 'ip'] : ['cname', 'target'];
  const errors = {
    a: !isHostname(d.str(k1)) && 'Invalid hostname',
    b:
      props.type === 'domain'
        ? !(isIp4(d.str(k2)) || isIp6(d.str(k2))) && 'Invalid IP address'
        : !isHostname(d.str(k2)) && 'Invalid hostname',
  };
  return (
    <Modal
      title={props.type === 'domain' ? 'Host record' : 'Alias'}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="primary"
            disabled={Object.values(errors).some(Boolean)}
            onClick={() =>
              attempt(async () => {
                const sec = props.s?.['.name'] ?? (await uci.add('dhcp', props.type, {}));
                await uci.saveDiff('dhcp', sec, props.s ? options(props.s) : {}, d.draft);
                props.onClose();
              }, 'Changes staged')
            }
          >
            Save
          </AsyncButton>
        </>
      }
    >
      <Text
        label={props.type === 'domain' ? 'Hostname' : 'Alias'}
        value={d.str(k1)}
        onInput={(v) => d.set(k1, v)}
        error={d.str(k1) !== '' && errors.a}
      />
      <Text
        label={props.type === 'domain' ? 'IP address' : 'Target hostname'}
        value={d.str(k2)}
        onInput={(v) => d.set(k2, v)}
        error={d.str(k2) !== '' && errors.b}
      />
    </Modal>
  );
}
