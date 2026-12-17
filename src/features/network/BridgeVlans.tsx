import { useState } from 'preact/hooks';
import { Button } from '../../ui/kit';
import { isWifi } from './deviceModel';
import {
  effectivePvid,
  makeTrunk,
  newVlan,
  nextVid,
  portSummary,
  type Vlan,
  type VlanUser,
  vidError,
  vlanWarnings,
} from './model';

const BASIC: [string, string, string][] = [
  ['', '–', 'not a member'],
  ['u*', 'U', 'untagged'],
  ['t', 'T', 'tagged'],
];
const ADVANCED: [string, string, string][] = [
  ['', '–', 'not a member'],
  ['u*', 'U*', 'untagged, default VLAN'],
  ['u', 'U', 'untagged'],
  ['t', 'T', 'tagged'],
  ['t*', 'T*', 'tagged, default VLAN'],
];

// A default VLAN that differs from the one netifd would pick on its own only shows in the advanced options.
const needsAdvanced = (vlans: Vlan[]) =>
  vlans.some((v) =>
    Object.entries(v.ports).some(([p, f]) => f === 't*' || (f === 'u' && effectivePvid(vlans, p) !== Number(v.vlan))),
  );

function VlanCell(props: {
  port: string;
  vlan: string;
  flag: string;
  advanced: boolean;
  onChange: (f: string) => void;
}) {
  const options = props.advanced ? ADVANCED : BASIC;
  const value = props.advanced ? props.flag : props.flag[0] === 'u' ? 'u*' : (props.flag[0] ?? '');
  return (
    <select
      class={`tag t-${value[0] ?? 'off'}`}
      aria-label={`${props.port} in VLAN ${props.vlan}`}
      title={options.find(([v]) => v === value)?.[2]}
      value={value}
      onChange={(e) => props.onChange(e.currentTarget.value)}
    >
      {options.map(([v, short, long]) => (
        <option key={v} value={v} title={long}>
          {short}
        </option>
      ))}
    </select>
  );
}

export function BridgeVlans(props: {
  bridge: string;
  filtering: boolean;
  onFiltering: (on: boolean) => void;
  vlans: Vlan[];
  onChange: (vlans: Vlan[]) => void;
  ports: string[];
  users: Map<number, VlanUser[]>;
  ssids: Record<string, string>;
}) {
  const { vlans, onChange, bridge, ports } = props;
  const [advanced, setAdvanced] = useState(() => needsAdvanced(vlans));
  const update = (i: number, patch: Partial<Vlan>) => onChange(vlans.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const setFlag = (i: number, port: string, flag: string) =>
    onChange(
      vlans.map((v, j) => {
        if (j === i) return { ...v, ports: { ...v.ports, [port]: flag } };
        // A port has a single PVID, so marking one VLAN as default clears the mark elsewhere.
        if (flag.endsWith('*') && v.ports[port]?.endsWith('*'))
          return { ...v, ports: { ...v.ports, [port]: v.ports[port]?.replace('*', '') ?? '' } };
        return v;
      }),
    );
  const warnings = props.filtering
    ? vlanWarnings({
        bridge,
        vlans,
        // netifd gives hotplugged Wi-Fi members that no VLAN names the bridge's local VLAN (bridge_member_local_flags).
        ports: ports.filter((p) => !isWifi(p)),
        users: props.users,
        host: location.hostname,
      })
    : [];
  const warnedPorts = new Set(warnings.flatMap((w) => (w.port ? [w.port] : [])));
  const warnedVids = new Set(warnings.flatMap((w) => (w.vid ? [w.vid] : [])));
  const portLabel = (p: string) => (props.ssids[p] ? `${p} (${props.ssids[p]})` : p);

  return (
    <>
      <label class="vlan-enable">
        <input
          type="checkbox"
          checked={props.filtering}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            props.onFiltering(on);
            // Starting with every port untagged in VLAN 1 keeps the network working as it did without filtering.
            if (on && vlans.length === 0) onChange([newVlan('1', Object.fromEntries(ports.map((p) => [p, 'u*'])))]);
          }}
        />
        Enable VLAN filtering
      </label>
      <p class="muted small vlan-hint">
        {props.filtering || vlans.length === 0
          ? 'Splits the ports into separate networks. Starts with VLAN 1 on every port, so nothing changes until you add VLANs.'
          : `${vlans.length === 1 ? 'One VLAN is' : `${vlans.length} VLANs are`} kept but inactive while filtering is off.`}
      </p>
      {props.filtering && (
        <>
          {warnings.length > 0 && (
            <div class="warnbox" role="status">
              <ul>
                {warnings.map((w) => (
                  <li key={w.message}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}
          {vlans.length > 0 && (
            <>
              <p class="muted small">
                <b>U</b> untagged, for ordinary devices · <b>T</b> tagged, for switches and access points that
                understand VLANs
                {advanced && (
                  <>
                    {' '}
                    · <b>*</b> default VLAN for untagged traffic
                  </>
                )}{' '}
                · <b>Router</b>: the router joins the VLAN as <code>{bridge}.ID</code>
              </p>
              <div class="table-wrap">
                <table class="vlan bvlan">
                  <thead>
                    <tr>
                      <th scope="col">VLAN ID</th>
                      <th scope="col" title={`The router joins the VLAN, so an interface can use ${bridge}.ID`}>
                        Router
                      </th>
                      {ports.map((p) => (
                        <th
                          scope="col"
                          key={p}
                          class={`vcol ${warnedPorts.has(p) ? 'warn' : ''}`}
                          title={`${portLabel(p)}: ${portSummary(p, vlans, props.users)}`}
                        >
                          {p}
                          {props.ssids[p] && <small class="ssid">{props.ssids[p]}</small>}
                        </th>
                      ))}
                      <th>
                        <span class="visually-hidden">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {vlans.map((v, i) => {
                      const err = vidError(v, vlans);
                      const users = props.users.get(Number(v.vlan)) ?? [];
                      const errId = `vlan-err-${i}`;
                      return (
                        <tr key={v.section ?? `new-${i}`}>
                          <th scope="row" class={warnedVids.has(Number(v.vlan)) ? 'warn' : ''}>
                            <input
                              class="vid"
                              inputMode="numeric"
                              aria-label="VLAN ID"
                              aria-invalid={!!err}
                              aria-describedby={err ? errId : undefined}
                              value={v.vlan}
                              onInput={(e) => update(i, { vlan: e.currentTarget.value })}
                            />
                            {err ? (
                              <small class="err" id={errId}>
                                {err}
                              </small>
                            ) : (
                              users.length > 0 && (
                                <small>
                                  {users.map((u) => (u.address ? `${u.name} · ${u.address}` : u.name)).join(', ')}
                                </small>
                              )
                            )}
                          </th>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Router joins VLAN ${v.vlan}`}
                              checked={v.local}
                              onChange={(e) => update(i, { local: e.currentTarget.checked })}
                            />
                          </td>
                          {ports.map((p) => (
                            <td key={p}>
                              <VlanCell
                                port={p}
                                vlan={v.vlan}
                                flag={v.ports[p] ?? ''}
                                advanced={advanced}
                                onChange={(f) => setFlag(i, p, f)}
                              />
                            </td>
                          ))}
                          <td>
                            <Button
                              small
                              kind="ghost"
                              aria-label={`Remove VLAN ${v.vlan}`}
                              title="Remove VLAN"
                              onClick={() => onChange(vlans.filter((_, j) => j !== i))}
                            >
                              ✕
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {vlans.length > 1 && (
                    <tfoot>
                      <tr>
                        <th scope="row" class="muted small">
                          Trunk
                        </th>
                        <td />
                        {ports.map((p) => (
                          <td key={p}>
                            <Button
                              small
                              kind="ghost"
                              title={`Tag ${p} in every VLAN where it is not untagged, for a cable to a VLAN-aware switch or access point`}
                              aria-label={`Make ${p} a trunk`}
                              onClick={() => onChange(makeTrunk(vlans, p))}
                            >
                              T all
                            </Button>
                          </td>
                        ))}
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </>
          )}
          <div class="vlan-foot">
            <Button small onClick={() => onChange([...vlans, newVlan(nextVid(vlans))])}>
              Add VLAN
            </Button>
            {vlans.length > 0 && (
              <label class="small">
                <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.currentTarget.checked)} />
                Choose the default VLAN per port
              </label>
            )}
            <a class="small" href="#/network/interfaces">
              Create an interface for a VLAN
            </a>
          </div>
        </>
      )}
    </>
  );
}
