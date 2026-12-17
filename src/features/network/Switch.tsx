import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { useConfigs, useData } from '../../lib/hooks';
import { exec, readFile } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, options, type Section } from '../../lib/uci';
import { AsyncButton, Button, Card, Check, ErrorBox, Loading, Page, Select } from '../../ui/kit';
import { attempt, notify } from '../../ui/toast';
import {
  deviceRenames,
  FALLBACK_PORTS,
  formatPorts,
  newSwitchVlan,
  parseSwconfigHelp,
  parseSwconfigShow,
  type PortState,
  readSwitchVlans,
  renameReferences,
  type SwitchFeatures,
  type SwitchPort,
  type SwitchVlan,
  switchTopologies,
  type Tagging,
  vlanErrors,
} from './swconfig';

const switchName = (s: Section) => opt(s, 'name') ?? s['.name'];

async function swconfig(sw: string, cmd: 'help' | 'show') {
  const r = await exec('/sbin/swconfig', ['dev', sw, cmd]);
  if (r.code !== 0) throw new Error(r.stderr || `swconfig dev ${sw} ${cmd} failed`);
  return r.stdout;
}

export function Switch() {
  const cfg = useConfigs('network');
  const sections = cfg.data?.network.filter((s) => s['.type'] === 'switch') ?? [];
  const names = sections.map(switchName);
  const hw = useData(async () => {
    const board: unknown = JSON.parse((await readFile('/etc/board.json')) || '{}');
    const features = await Promise.all(names.map(async (n) => parseSwconfigHelp(await swconfig(n, 'help'))));
    return { topologies: switchTopologies(board), features };
  }, [names.join()]);
  const state = useData(
    async () => Promise.all(names.map(async (n) => parseSwconfigShow(await swconfig(n, 'show')))),
    [names.join()],
    5000,
  );

  return (
    <Page title="Switch">
      <p class="muted">
        The ports of this switch can be grouped into VLANs. Ports in the same VLAN reach each other directly; the CPU
        ports connect the VLANs to the router, where interfaces use them as devices such as <code>eth0.1</code>.
      </p>
      <ErrorBox error={cfg.error ?? hw.error} />
      {cfg.status === 'loading' || (hw.status === 'loading' && !hw.data) ? (
        <Loading lines={8} />
      ) : sections.length === 0 ? (
        <Card>
          <p class="muted">This router has no swconfig switch.</p>
        </Card>
      ) : (
        sections.map((s, i) => (
          <SwitchCard
            // Remounts with fresh drafts whenever the staged switch configuration changes.
            key={JSON.stringify(
              cfg.data?.network.filter(
                (x) => x === s || (x['.type'] === 'switch_vlan' && opt(x, 'device') === switchName(s)),
              ),
            )}
            section={s}
            network={cfg.data?.network ?? []}
            features={hw.data?.features[i]}
            ports={hw.data?.topologies[switchName(s)]}
            portState={state.data?.[i] ?? []}
          />
        ))
      )}
    </Page>
  );
}

function PortTile(props: { port: SwitchPort; state?: PortState }) {
  const st = props.state;
  return (
    <div class={`port-tile ${st?.link ? 'up' : ''}`}>
      <b>{props.port.label}</b>
      <span>
        {st?.link
          ? `${st.speed ? `${st.speed} baseT` : 'up'}, ${st.duplex ? 'full' : 'half'} duplex`
          : st
            ? 'no link'
            : 'unknown'}
      </span>
    </div>
  );
}

function SwitchCard(props: {
  section: Section;
  network: Section[];
  features?: SwitchFeatures;
  ports?: SwitchPort[];
  portState: PortState[];
}) {
  const sw = switchName(props.section);
  const f = props.features ?? { numVlans: 16, minVid: 0 };
  const ports = props.ports ?? FALLBACK_PORTS;
  const d = useDraft(options(props.section));
  const original = readSwitchVlans(props.network, sw, f);
  const [vlans, setVlans] = useState(original);
  const errors = vlanErrors(vlans, ports, f);
  const mirror = d.flag('enable_mirror_rx') || d.flag('enable_mirror_tx');
  const portChoices = ports.map((p): [string, string] => [String(p.num), p.label]);

  const update = (i: number, change: Partial<SwitchVlan>) =>
    setVlans((vs) => vs.map((v, j) => (j === i ? { ...v, ...change } : v)));

  const save = async () => {
    const draft = { ...d.draft };
    if (f.vlan4kOption && vlans.length) draft[f.vlan4kOption] = '1';
    await uci.saveDiff('network', props.section['.name'], options(props.section), draft);
    for (const o of original)
      if (o.section && !vlans.some((v) => v.section === o.section)) await uci.remove('network', o.section);
    for (const v of vlans) {
      const before = props.network.find((s) => s['.name'] === v.section);
      const base = before ? options(before) : {};
      const values: uci.Options = {
        ...base,
        device: sw,
        ports: formatPorts(v.ports, before ? opt(before, 'ports') : undefined),
        description: v.description,
      };
      if (!f.vidOption) values.vlan = v.vid;
      else {
        values.vlan = v.vlan;
        // Without a vid option swconfig uses the vlan index, so an equal ID needs no extra option.
        values[f.vidOption] = base[f.vidOption] === undefined && v.vid === v.vlan ? '' : v.vid;
      }
      if (v.section) await uci.saveDiff('network', v.section, base, values);
      else await uci.add('network', 'switch_vlan', Object.fromEntries(Object.entries(values).filter(([, x]) => x)));
    }
    const refs = renameReferences(props.network, deviceRenames(original, vlans, ports));
    for (const r of refs) {
      await uci.saveDiff('network', r.section, r.before, r.after);
      notify.ok(
        `${r.label}: device ${Object.values(r.before).flat().join(' ')} migrated to ${Object.values(r.after).flat().join(' ')}`,
      );
    }
  };

  return (
    <Card title={`Switch "${sw}"${f.title ? ` (${f.title})` : ''}`}>
      {!props.ports && (
        <ErrorBox
          error={`Switch ${sw} has an unknown topology (not in /etc/board.json): the VLAN settings might not be accurate.`}
        />
      )}
      {!props.features && <ErrorBox error={`swconfig does not know switch ${sw}; showing generic options.`} />}
      <div class="port-tiles">
        {ports.map((p) => (
          <PortTile key={p.num} port={p} state={props.portState.find((s) => s.port === p.num)} />
        ))}
      </div>
      {f.vlanOption && (
        <Check
          label="Enable VLAN functionality"
          checked={d.flag(f.vlanOption)}
          onChange={(v) => f.vlanOption && d.set(f.vlanOption, v ? '1' : '0')}
        />
      )}
      {f.learningOption && (
        <Check
          label="Enable learning and aging"
          checked={d.flag(f.learningOption, true)}
          onChange={(v) => f.learningOption && d.setFlag(f.learningOption, v, true)}
        />
      )}
      {f.jumboOption && (
        <Check
          label="Enable Jumbo Frame passthrough"
          checked={f.jumboOption !== undefined && d.str(f.jumboOption) === '3'}
          onChange={(v) => f.jumboOption && d.set(f.jumboOption, v ? '3' : '')}
        />
      )}
      {f.mirrorOption && (
        <>
          <Check
            label="Enable mirroring of incoming packets"
            checked={d.flag('enable_mirror_rx')}
            onChange={(v) => d.setFlag('enable_mirror_rx', v)}
          />
          <Check
            label="Enable mirroring of outgoing packets"
            checked={d.flag('enable_mirror_tx')}
            onChange={(v) => d.setFlag('enable_mirror_tx', v)}
          />
          {mirror && (
            <>
              <Select
                label="Mirror source port"
                value={d.str('mirror_source_port')}
                onChange={(v) => d.set('mirror_source_port', v)}
                options={portChoices}
              />
              <Select
                label="Mirror monitor port"
                value={d.str('mirror_monitor_port')}
                onChange={(v) => d.set('mirror_monitor_port', v)}
                options={portChoices}
              />
            </>
          )}
        </>
      )}
      <h2 style={{ margin: '18px 0 8px' }}>VLANs on "{sw}"</h2>
      <div class="table-wrap">
        <table class="vlan swvlan">
          <thead>
            <tr>
              <th scope="col">VLAN ID</th>
              <th scope="col">Description</th>
              {ports.map((p) => (
                <th
                  scope="col"
                  key={p.num}
                  title={p.device ? `${p.label}, switch port ${p.num}` : `Switch port ${p.num}`}
                >
                  {p.label}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {vlans.map((v, i) => (
              <tr key={v.section ?? `new-${v.vlan}`}>
                <td>
                  <input
                    class="vid"
                    inputMode="numeric"
                    aria-label="VLAN ID"
                    aria-invalid={errors.some((e) => e.includes(`"${v.vid}"`) || e.startsWith(`VLAN ID ${v.vid} `))}
                    value={v.vid}
                    onInput={(e) => update(i, { vid: e.currentTarget.value })}
                  />
                </td>
                <td>
                  <input
                    class="desc"
                    aria-label={`Description of VLAN ${v.vid}`}
                    value={v.description}
                    onInput={(e) => update(i, { description: e.currentTarget.value })}
                  />
                </td>
                {ports.map((p) => (
                  <td key={p.num}>
                    <select
                      class={`tag t-${v.ports[p.num] || 'off'}`}
                      aria-label={`${p.label} in VLAN ${v.vid}`}
                      value={v.ports[p.num] ?? ''}
                      onChange={(e) => {
                        const t = e.currentTarget.value;
                        const tag: Tagging = t === 'u' || t === 't' ? t : '';
                        update(i, { ports: { ...v.ports, [p.num]: tag } });
                      }}
                    >
                      <option value="">off</option>
                      {(!p.needTag || v.ports[p.num] === 'u') && <option value="u">untagged</option>}
                      <option value="t">tagged</option>
                    </select>
                  </td>
                ))}
                <td>
                  <Button
                    small
                    kind="ghost"
                    aria-label={`Remove VLAN ${v.vid}`}
                    title="Remove VLAN"
                    onClick={() => setVlans((vs) => vs.filter((_, j) => j !== i))}
                  >
                    ✕
                  </Button>
                </td>
              </tr>
            ))}
            {vlans.length === 0 && (
              <tr>
                <td colSpan={ports.length + 3} class="empty">
                  No VLANs configured.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {errors.length > 0 && <ErrorBox error={errors.join(' ')} />}
      <div class="row" style={{ marginTop: '12px' }}>
        <Button small onClick={() => setVlans((vs) => [...vs, newSwitchVlan(vs)])}>
          Add VLAN
        </Button>
        <span style={{ flex: 1 }} />
        <AsyncButton kind="primary" disabled={errors.length > 0} onClick={() => attempt(save, 'Changes staged')}>
          Save
        </AsyncButton>
      </div>
    </Card>
  );
}
