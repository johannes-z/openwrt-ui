import { useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { useConfigs, useData, useRoute } from '../../lib/hooks';
import { ip4ToInt, normMac } from '../../lib/net';
import { zoneOfIp } from '../../lib/order';
import { list, opt, type Section } from '../../lib/uci';
import { Card, Check, ErrorBox, Loading, Page, Select, Text } from '../../ui/kit';
import { type ExposeInput, exposeErrors, planExpose, SERVICES, wanZones } from './plan';
import { Summary } from './Summary';

interface Device {
  mac: string;
  ip: string;
  hostname: string;
  reserved: boolean;
}

// Static reservations first, then current leases not yet reserved; sorted by address.
function devices(hosts: Section[], leases: dev.Lease[]): Device[] {
  const reserved = hosts.flatMap((h) => {
    const ip = opt(h, 'ip');
    return ip
      ? list(h, 'mac').map((m) => ({ mac: normMac(m), ip, hostname: opt(h, 'name') ?? '', reserved: true }))
      : [];
  });
  const dynamic = leases
    .filter((l) => !reserved.some((r) => r.mac === l.mac))
    .map((l) => ({ mac: l.mac, ip: l.ip, hostname: l.hostname, reserved: false }));
  return [...reserved, ...dynamic].sort((a, b) => (ip4ToInt(a.ip) ?? 0) - (ip4ToInt(b.ip) ?? 0));
}

export function ExposeWizard() {
  const cfg = useConfigs('network', 'firewall', 'dhcp');
  const leases = useData(dev.leases);
  if (!cfg.data || !leases.data)
    return (
      <Page title="Expose a device">
        <ErrorBox error={cfg.error ?? leases.error} />
        <Loading lines={6} />
      </Page>
    );
  return <Form {...cfg.data} leases={leases.data} />;
}

function Form(props: { network: Section[]; firewall: Section[]; dhcp: Section[]; leases: dev.Lease[] }) {
  const all = devices(
    props.dhcp.filter((s) => s['.type'] === 'host'),
    props.leases,
  );
  const preset = all.find((d) => d.mac === normMac(useRoute().params.get('mac') ?? ''));
  const [mac, setMac] = useState(preset?.mac ?? '');
  const [service, setService] = useState('https');
  const [input, setInput] = useState<Omit<ExposeInput, 'ip' | 'mac' | 'hostname' | 'reserve'>>({
    name: `${preset?.hostname || 'device'}-https`,
    proto: 'tcp',
    externalPort: '443',
    internalPort: '',
  });
  const [reserve, setReserve] = useState(true);
  const [done, setDone] = useState(false);
  const device = all.find((d) => d.mac === mac);
  const wan = opt(wanZones(props.firewall)[0], 'name');
  const full: ExposeInput = {
    ...input,
    ip: device?.ip ?? '',
    mac,
    hostname: device?.hostname ?? '',
    reserve: reserve && !!device && !device.reserved,
  };
  const errors = exposeErrors(
    full,
    props.firewall.filter((s) => s['.type'] === 'redirect'),
  );
  const ops = wan && device ? planExpose(full, wan, zoneOfIp(device.ip, props.network, props.firewall)) : [];
  const pickService = (id: string) => {
    const s = SERVICES.find((x) => x.id === id);
    setService(id);
    if (s)
      setInput((i) => ({
        ...i,
        proto: s.proto,
        externalPort: s.port,
        name: `${device?.hostname || 'device'}-${s.id}`,
      }));
  };
  const pickDevice = (m: string) => {
    const d = all.find((x) => x.mac === m);
    setMac(m);
    setInput((i) => ({ ...i, name: `${d?.hostname || 'device'}-${service}` }));
  };

  return (
    <Page title="Expose a device">
      {done && (
        <div class="note">
          Staged. Use <b>Apply now</b> at the bottom to open the port, or review the exact changes first.
        </div>
      )}
      {!wan && (
        <div class="error-box">No internet (masquerading) zone exists, so there is nothing to forward from.</div>
      )}
      <div class="wizard">
        <div class="stack">
          <Card title="Device">
            <Select
              label="Device"
              value={mac}
              onChange={pickDevice}
              error={!mac && errors.ip}
              options={[
                ['', '— pick a device —'],
                ...all.map((d): [string, string] => [
                  d.mac,
                  `${d.hostname || 'unknown'} · ${d.ip}${d.reserved ? ' · reserved' : ''}`,
                ]),
              ]}
            />
            {device && !device.reserved && (
              <Check
                label={`Reserve ${device.ip} for this device`}
                checked={reserve}
                onChange={setReserve}
                hint="Recommended: without a reservation the device may get another address and the forward stops working."
              />
            )}
          </Card>
          <Card title="Service">
            <Select
              label="What runs on it"
              value={service}
              onChange={pickService}
              options={SERVICES.map((s) => [s.id, s.label])}
            />
            <Select
              label="Protocol"
              value={input.proto}
              onChange={(v) => setInput((i) => ({ ...i, proto: v }))}
              options={[
                ['tcp', 'TCP'],
                ['udp', 'UDP'],
                ['tcp udp', 'TCP + UDP'],
              ]}
            />
            <Text
              label="Port on the internet"
              value={input.externalPort}
              onInput={(v) => setInput((i) => ({ ...i, externalPort: v }))}
              error={input.externalPort !== '' && errors.externalPort}
            />
            <Text
              label="Port on the device"
              value={input.internalPort}
              onInput={(v) => setInput((i) => ({ ...i, internalPort: v }))}
              placeholder="same as on the internet"
              error={errors.internalPort}
            />
            <Text
              label="Name"
              value={input.name}
              onInput={(v) => setInput((i) => ({ ...i, name: v }))}
              error={errors.name}
            />
          </Card>
        </div>
        <div class="wizard-side">
          <Summary
            ops={ops}
            invalid={!wan || Object.values(errors).some(Boolean)}
            action="Open port"
            onDone={() => setDone(true)}
          />
        </div>
      </div>
    </Page>
  );
}
