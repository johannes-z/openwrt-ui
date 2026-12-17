import { useState } from 'preact/hooks';
import { useConfigs, useData } from '../../lib/hooks';
import { ifaceCidr, sortedInterfaces, sortedZones, sortInterfaces } from '../../lib/order';
import { exec } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { list, opt, type Section } from '../../lib/uci';
import { Button, Card, ErrorBox, Loading, Modal, Page, Pre } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { ZoneBadge } from '../../ui/ZoneBadge';
import { CustomRules } from './CustomRules';
import { Defaults } from './Defaults';
import { useFwEnv } from './env';
import { SnatMigration } from './Migration';
import { anyZoneRules, hasForwarding, type Reach, reach, zoneRefs } from './model';
import { ZoneEditor } from './ZoneEditor';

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
  const env = useFwEnv();
  const [editing, setEditing] = useState<Section | 'new'>();
  const [ruleset, setRuleset] = useState(false);
  const fw = cfg.data?.firewall ?? [];
  const network = cfg.data?.network ?? [];
  const zones = sortedZones(network, fw);
  const names = zones.map((z) => opt(z, 'name') ?? '');
  const defaults = fw.find((s) => s['.type'] === 'defaults');
  const global = anyZoneRules(fw);
  const ifaces = sortedInterfaces(network, fw).map((s) => s['.name']);

  const toggleFwd = (src: string, dest: string) =>
    attempt(async () => {
      const f = fw.find((s) => s['.type'] === 'forwarding' && opt(s, 'src') === src && opt(s, 'dest') === dest);
      if (f) await uci.remove('firewall', f['.name']);
      else await uci.add('firewall', 'forwarding', { src, dest });
    }, `${src} → ${dest}: change staged`);

  const removeZone = async (z: Section) => {
    const name = opt(z, 'name') ?? '';
    const refs = zoneRefs(fw, name);
    if (
      !confirm(
        `Delete zone "${name}"${refs.length ? ` and the ${refs.length} forwardings, rules, port forwards and NAT rules that use it` : ''}?`,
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
          <Button onClick={() => setRuleset(true)}>Show generated ruleset</Button>
          <Button kind="primary" onClick={() => setEditing('new')}>
            Add zone
          </Button>
        </>
      }
    >
      <ErrorBox error={cfg.error ?? env.error} />
      <SnatMigration fw={fw} />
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
          {env.data && !env.data.fw4 && <CustomRules />}
        </>
      )}
      {editing && env.data && (
        <ZoneEditor
          s={editing === 'new' ? undefined : editing}
          fw={fw}
          network={network}
          zones={zones}
          ifaces={ifaces}
          env={env.data}
          onDelete={editing === 'new' ? undefined : () => removeZone(editing)}
          onClose={() => setEditing(undefined)}
        />
      )}
      {ruleset && env.data && <Ruleset fw4={env.data.fw4} onClose={() => setRuleset(false)} />}
    </Page>
  );
}

function Ruleset(props: { fw4: boolean; onClose: () => void }) {
  const tool = props.fw4 ? '/sbin/fw4' : '/sbin/fw3';
  const rules = useData(async () => {
    const r = await exec(tool, ['print']);
    if (r.code !== 0) throw new Error(r.stderr || `${tool} print failed`);
    return r.stdout;
  });
  return (
    <Modal
      title={props.fw4 ? 'Generated nftables ruleset (fw4 print)' : 'Generated iptables rules (fw3 print)'}
      wide
      onClose={props.onClose}
    >
      <ErrorBox error={rules.error} />
      {rules.data !== undefined ? <Pre text={rules.data} /> : !rules.error && <Loading lines={10} />}
    </Modal>
  );
}
