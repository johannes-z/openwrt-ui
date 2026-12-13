import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { useConfigs, useData } from '../../lib/hooks';
import { ifaceCidr, sortedZones, sortInterfaces } from '../../lib/order';
import { exec } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { list, opt, options, type Section } from '../../lib/uci';
import { AsyncButton, Button, Card, Check, ErrorBox, Loading, Modal, Page, Pre, Select, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { ZoneBadge } from '../../ui/ZoneBadge';
import { anyZoneRules, hasForwarding, POLICIES, type Reach, reach } from './model';

const ROUTER = '';

function Cell(props: { r: Reach; title: string; onToggle?: () => void; href?: string }) {
  const r = props.r;
  const body =
    r.kind === 'self' ? (
      <span class="muted small">same zone</span>
    ) : r.kind === 'yes' ? (
      <>
        <b class="reach-yes">✓ Yes</b>
        {r.except.length > 0 && <span class="small">except {r.except.join(', ')}</span>}
      </>
    ) : r.kind === 'some' ? (
      <>
        <b class="reach-some">Some</b>
        <span class="small">{r.allows.join(', ')}</span>
      </>
    ) : (
      <b class="reach-no">✕ No</b>
    );
  if (props.onToggle)
    return (
      <button type="button" class="reach-cell" title={props.title} onClick={props.onToggle}>
        {body}
      </button>
    );
  if (props.href)
    return (
      <a class="reach-cell" href={props.href} title={props.title}>
        {body}
      </a>
    );
  return <div class="reach-cell">{body}</div>;
}

const tone = (r: Reach) => `reach-${r.kind}`;

export function Zones() {
  const cfg = useConfigs('firewall', 'network');
  const [editing, setEditing] = useState<Section | 'new'>();
  const [ruleset, setRuleset] = useState(false);
  const fw = cfg.data?.firewall ?? [];
  const network = cfg.data?.network ?? [];
  const zones = sortedZones(network, fw);
  const names = zones.map((z) => opt(z, 'name') ?? '');
  const defaults = fw.find((s) => s['.type'] === 'defaults');
  const global = anyZoneRules(fw);
  const ifaces = sortInterfaces(
    network.filter((s) => s['.type'] === 'interface' && s['.name'] !== 'loopback'),
    (s) => s['.name'],
    network,
    fw,
  ).map((s) => s['.name']);

  const toggleFwd = (src: string, dest: string) =>
    attempt(async () => {
      const f = fw.find((s) => s['.type'] === 'forwarding' && opt(s, 'src') === src && opt(s, 'dest') === dest);
      if (f) await uci.remove('firewall', f['.name']);
      else await uci.add('firewall', 'forwarding', { src, dest });
    }, `${src} → ${dest}: change staged`);

  const removeZone = async (z: Section) => {
    const name = opt(z, 'name') ?? '';
    const refs = fw.filter((s) => s !== z && (opt(s, 'src') === name || opt(s, 'dest') === name));
    if (
      !confirm(
        `Delete zone "${name}"${refs.length ? ` and ${refs.length} forwarding/rule entries that reference it` : ''}?`,
      )
    )
      return false;
    const done = await attempt(async () => {
      for (const r of refs) await uci.remove('firewall', r['.name']);
      await uci.remove('firewall', z['.name']);
      return true;
    }, 'Zone deleted (staged)');
    return done === true;
  };

  return (
    <Page
      title="Firewall zones"
      actions={
        <>
          <Button onClick={() => setRuleset(true)}>Show active ruleset</Button>
          <Button kind="primary" onClick={() => setEditing('new')}>
            Add zone
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error} />
      {cfg.status === 'loading' ? (
        <Loading lines={8} />
      ) : (
        <>
          <p class="muted small">
            Read a row left to right: may devices in this zone start connections to that column? Replies always come
            back. Click a zone cell to allow or block it; router cells open the rules behind them.
          </p>
          <Card>
            <div class="table-wrap">
              <table class="reach">
                <thead>
                  <tr>
                    <th scope="col" class="muted small">
                      FROM ↓ TO →
                    </th>
                    <th scope="col">
                      <span class="zone router">this router</span>
                    </th>
                    {names.map((n) => (
                      <th scope="col" key={n}>
                        <ZoneBadge name={n} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {zones.map((z) => {
                    const src = opt(z, 'name') ?? '';
                    return (
                      <tr key={z['.name']}>
                        <th scope="row">
                          <div class="reach-head">
                            <span class="row">
                              <ZoneBadge name={src} />
                              <Button small kind="ghost" onClick={() => setEditing(z)}>
                                Edit
                              </Button>
                            </span>
                            {sortInterfaces(list(z, 'network'), (n) => n, network, fw).map((n) => (
                              <span key={n} class="small muted">
                                {ifaceCidr(network.find((s) => s['.name'] === n))?.text ?? n}
                              </span>
                            ))}
                            {uci.bool(z, 'masq') && <span class="small muted">uplink · NAT</span>}
                          </div>
                        </th>
                        <td class={tone(reach(fw, network, src, ROUTER))}>
                          <Cell
                            r={reach(fw, network, src, ROUTER)}
                            title={`Rules for ${src} → this router`}
                            href={`#/firewall/rules?zone=${encodeURIComponent(src)}`}
                          />
                        </td>
                        {names.map((dest) => {
                          const r = reach(fw, network, src, dest);
                          return (
                            <td key={dest} class={tone(r)}>
                              <Cell
                                r={r}
                                title={
                                  hasForwarding(fw, src, dest)
                                    ? `Click to block ${src} → ${dest}`
                                    : `Click to allow everything ${src} → ${dest}`
                                }
                                onToggle={r.kind === 'self' ? undefined : () => void toggleFwd(src, dest)}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <div class="legend">
            <span>
              <b class="reach-yes">✓ Yes</b> may start connections
            </span>
            <span>
              <b class="reach-some">Some</b> only what the listed rules or port forwards allow
            </span>
            <span>
              <b class="reach-no">✕ No</b> blocked
            </span>
          </div>
          {global.length > 0 && (
            <p class="muted small">
              Rules for any zone: {global.map((r) => opt(r, 'name') ?? r['.name']).join(', ')} (
              <a href="#/firewall/rules">traffic rules</a>)
            </p>
          )}
          {defaults && <Defaults key={defaults['.name']} s={defaults} />}
        </>
      )}
      {editing && (
        <ZoneEditor
          s={editing === 'new' ? undefined : editing}
          zones={zones}
          ifaces={ifaces}
          onDelete={editing === 'new' ? undefined : () => removeZone(editing)}
          onClose={() => setEditing(undefined)}
        />
      )}
      {ruleset && <Ruleset onClose={() => setRuleset(false)} />}
    </Page>
  );
}

function Defaults(props: { s: Section }) {
  const d = useDraft(options(props.s));
  const dirty = JSON.stringify(d.draft) !== JSON.stringify(options(props.s));
  return (
    <Card
      title="Default policies (traffic not covered by a zone)"
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={!dirty}
          onClick={() =>
            attempt(() => uci.saveDiff('firewall', props.s['.name'], options(props.s), d.draft), 'Changes staged')
          }
        >
          Save
        </AsyncButton>
      }
    >
      <div class="grid-2" style={{ gap: '0 24px' }}>
        <div>
          <Select
            label="Default input"
            value={d.str('input') || 'DROP'}
            onChange={(v) => d.set('input', v)}
            options={POLICIES}
          />
          <Select
            label="Default output"
            value={d.str('output') || 'DROP'}
            onChange={(v) => d.set('output', v)}
            options={POLICIES}
          />
          <Select
            label="Default forward"
            value={d.str('forward') || 'DROP'}
            onChange={(v) => d.set('forward', v)}
            options={POLICIES}
          />
        </div>
        <div>
          <Check
            label="SYN-flood protection"
            checked={d.flag('syn_flood')}
            onChange={(v) => d.setFlag('syn_flood', v)}
          />
          <Check
            label="Drop invalid packets"
            checked={d.flag('drop_invalid')}
            onChange={(v) => d.setFlag('drop_invalid', v)}
          />
          <Check
            label="Software flow offloading"
            checked={d.flag('flow_offloading')}
            onChange={(v) => d.setFlag('flow_offloading', v)}
            hint="Speeds up routing/NAT on slow CPUs."
          />
          {d.flag('flow_offloading') && (
            <Check
              label="Hardware flow offloading"
              checked={d.flag('flow_offloading_hw')}
              onChange={(v) => d.setFlag('flow_offloading_hw', v)}
            />
          )}
        </div>
      </div>
    </Card>
  );
}

function ZoneEditor(props: {
  s?: Section;
  zones: Section[];
  ifaces: string[];
  onDelete?: () => Promise<boolean>;
  onClose: () => void;
}) {
  const d = useDraft(props.s ? options(props.s) : { name: '', input: 'REJECT', output: 'ACCEPT', forward: 'REJECT' });
  const name = d.str('name');
  const taken = props.zones.some((z) => z !== props.s && opt(z, 'name') === name);
  const errors = {
    name: !/^[a-zA-Z_][\w]{0,10}$/.test(name)
      ? 'Up to 11 letters, digits or underscores'
      : taken && 'Zone name already exists',
  };
  return (
    <Modal
      title={props.s ? `Zone ${opt(props.s, 'name') ?? ''}` : 'Add zone'}
      onClose={props.onClose}
      footer={
        <>
          {props.onDelete && (
            <AsyncButton
              kind="danger"
              onClick={async () => {
                if (await props.onDelete?.()) props.onClose();
              }}
            >
              Delete zone
            </AsyncButton>
          )}
          <span class="grow" />
          <Button onClick={props.onClose}>Cancel</Button>
          <AsyncButton
            kind="primary"
            disabled={!!errors.name}
            onClick={() =>
              attempt(async () => {
                const sec = props.s?.['.name'] ?? (await uci.add('firewall', 'zone', {}));
                await uci.saveDiff('firewall', sec, props.s ? options(props.s) : {}, d.draft);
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
        label="Name"
        value={name}
        onInput={(v) => d.set('name', v)}
        error={name !== '' && errors.name}
        hint={props.s ? 'Renaming does not update rules that reference the old name.' : undefined}
      />
      <div class="field">
        <label>Covered interfaces</label>
        <div class="row">
          {props.ifaces.map((i) => (
            <label class="check" key={i}>
              <input
                type="checkbox"
                checked={d.arr('network').includes(i)}
                onChange={(e) =>
                  d.set(
                    'network',
                    e.currentTarget.checked ? [...d.arr('network'), i] : d.arr('network').filter((x) => x !== i),
                  )
                }
              />
              {i}
            </label>
          ))}
        </div>
      </div>
      <Select
        label="Input (to this router)"
        value={d.str('input') || 'DROP'}
        onChange={(v) => d.set('input', v)}
        options={POLICIES}
      />
      <Select
        label="Output (from this router)"
        value={d.str('output') || 'DROP'}
        onChange={(v) => d.set('output', v)}
        options={POLICIES}
      />
      <Select
        label="Forward (within zone)"
        value={d.str('forward') || 'DROP'}
        onChange={(v) => d.set('forward', v)}
        options={POLICIES}
      />
      <Check
        label="Masquerading (NAT)"
        checked={d.flag('masq')}
        onChange={(v) => d.setFlag('masq', v)}
        hint="Usually enabled on the WAN zone only."
      />
      <Check label="MSS clamping" checked={d.flag('mtu_fix')} onChange={(v) => d.setFlag('mtu_fix', v)} />
      <Check label="Log dropped/rejected traffic" checked={d.flag('log')} onChange={(v) => d.setFlag('log', v)} />
    </Modal>
  );
}

function Ruleset(props: { onClose: () => void }) {
  const rules = useData(async () => {
    const r = await exec('/usr/sbin/fw4', ['print']);
    if (r.code !== 0) throw new Error(r.stderr || 'fw4 print failed');
    return r.stdout;
  });
  return (
    <Modal title="Active nftables ruleset (fw4)" wide onClose={props.onClose}>
      <ErrorBox error={rules.error} />
      {rules.data !== undefined ? <Pre text={rules.data} /> : !rules.error && <Loading lines={10} />}
    </Modal>
  );
}
