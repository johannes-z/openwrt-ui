import { useState } from 'preact/hooks';
import { useConfigs } from '../../lib/hooks';
import { sortedZones } from '../../lib/order';
import { bool, opt, type Section } from '../../lib/uci';
import { Card, Check, ErrorBox, Field, Loading, Page, Segmented, Text } from '../../ui/kit';
import {
  freeName,
  type NetworkInput,
  type NetworkKind,
  networkErrors,
  planNetwork,
  PRESETS,
  suggestSubnet,
  wanZones,
} from './plan';
import { Summary } from './Summary';

const KINDS: [NetworkKind, string][] = [
  ['guest', 'Guest network'],
  ['iot', 'IoT / smart home'],
];

const INTRO: Record<NetworkKind, string> = {
  guest: 'For visitors: internet only, cut off from your devices and from each other.',
  iot: 'For smart-home devices: kept apart from your main network, which may still control them.',
};

export function NetworkWizard() {
  const cfg = useConfigs('network', 'firewall', 'dhcp', 'wireless');
  if (!cfg.data)
    return (
      <Page title="Add a network">
        <ErrorBox error={cfg.error} />
        <Loading lines={8} />
      </Page>
    );
  return <Form {...cfg.data} />;
}

function Form(props: { network: Section[]; firewall: Section[]; dhcp: Section[]; wireless: Section[] }) {
  const radios = props.wireless.filter((s) => s['.type'] === 'wifi-device' && !bool(s, 'disabled'));
  const internal = sortedZones(props.network, props.firewall)
    .filter((z) => !bool(z, 'masq'))
    .map((z) => opt(z, 'name') ?? '');
  const wan = opt(wanZones(props.firewall)[0], 'name');
  const fresh = (kind: NetworkKind): NetworkInput => ({
    ...PRESETS[kind],
    name: freeName(PRESETS[kind].name, props.network, props.firewall, props.dhcp),
    cidr: suggestSubnet(props.network),
    radios: radios.map((r) => r['.name']),
    ssid: '',
    key: '',
    reachableFrom: kind === 'iot' && internal.includes('lan') ? ['lan'] : [],
  });
  const [input, setInput] = useState(() => fresh('guest'));
  const [done, setDone] = useState(false);
  const set = <K extends keyof NetworkInput>(k: K, v: NetworkInput[K]) => setInput((i) => ({ ...i, [k]: v }));
  const toggle = (k: 'radios' | 'reachableFrom', v: string, on: boolean) =>
    set(k, on ? [...input[k], v] : input[k].filter((x) => x !== v));
  const errors = networkErrors(input, props.network, props.firewall, props.dhcp);
  const ops = planNetwork(input, wan);

  return (
    <Page title="Add a network">
      {done && (
        <div class="note">
          Staged. Use <b>Apply now</b> at the bottom to create the network, or review the exact changes first.
        </div>
      )}
      <div class="wizard">
        <div class="stack">
          <Card title="Kind of network">
            <Segmented
              label="Kind of network"
              value={input.kind}
              onChange={(v) => setInput(fresh(v === 'iot' ? 'iot' : 'guest'))}
              options={KINDS}
            />
            <p class="muted" style={{ marginBottom: 0 }}>
              {INTRO[input.kind]}
            </p>
          </Card>
          <Card title="Network">
            <Text label="Name" value={input.name} onInput={(v) => set('name', v)} error={errors.name} />
            <Text
              label="Router address"
              value={input.cidr}
              onInput={(v) => set('cidr', v)}
              error={errors.cidr}
              hint="Suggested: the first free range. Devices get addresses from .100 to .249."
              mono
            />
            <Text
              label="Lease time"
              value={input.leasetime}
              onInput={(v) => set('leasetime', v)}
              hint="e.g. 2h, 12h, 7d"
            />
          </Card>
          <Card title="Wi-Fi">
            {radios.length === 0 ? (
              <p class="muted">This router has no enabled radio. Add a port to the bridge later under Devices.</p>
            ) : (
              <>
                <Field label="Broadcast on">
                  {() => (
                    <div class="row">
                      {radios.map((r) => (
                        <label class="check" key={r['.name']}>
                          <input
                            type="checkbox"
                            checked={input.radios.includes(r['.name'])}
                            onChange={(e) => toggle('radios', r['.name'], e.currentTarget.checked)}
                          />
                          {r['.name']} (
                          {opt(r, 'band') === '5g' ? '5 GHz' : opt(r, 'band') === '6g' ? '6 GHz' : '2.4 GHz'})
                        </label>
                      ))}
                    </div>
                  )}
                </Field>
                {input.radios.length > 0 && (
                  <>
                    <Text
                      label="Wi-Fi name"
                      value={input.ssid}
                      onInput={(v) => set('ssid', v)}
                      error={input.ssid !== '' && errors.ssid}
                    />
                    <Text
                      label="Password"
                      password
                      value={input.key}
                      onInput={(v) => set('key', v)}
                      error={input.key !== '' && errors.key}
                    />
                    <Check
                      label="Isolate clients"
                      checked={input.isolate}
                      onChange={(v) => set('isolate', v)}
                      hint="Devices on this Wi-Fi cannot see each other."
                    />
                  </>
                )}
              </>
            )}
          </Card>
          <Card title="Access">
            <Check
              label="Devices may go online"
              checked={input.internet}
              onChange={(v) => set('internet', v)}
              hint={wan ? undefined : 'No internet zone found; add the forwarding later under Zones.'}
            />
            {internal.length > 0 && (
              <Field
                label="May connect to these devices"
                hint="For example to control smart-home devices from your main network."
              >
                {() => (
                  <div class="row">
                    {internal.map((z) => (
                      <label class="check" key={z}>
                        <input
                          type="checkbox"
                          checked={input.reachableFrom.includes(z)}
                          onChange={(e) => toggle('reachableFrom', z, e.currentTarget.checked)}
                        />
                        from {z}
                      </label>
                    ))}
                  </div>
                )}
              </Field>
            )}
          </Card>
        </div>
        <div class="wizard-side">
          <Summary
            ops={ops}
            invalid={Object.values(errors).some(Boolean)}
            action={`Create ${input.name || 'network'}`}
            onDone={() => setDone(true)}
          />
        </div>
      </div>
    </Page>
  );
}
