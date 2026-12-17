import { useDraft } from '../../lib/draft';
import * as uci from '../../lib/uci';
import { options, type Section } from '../../lib/uci';
import { Check, Modal, SaveFooter, Select, Text } from '../../ui/kit';
import { isCidr6, isUint } from './iface';

function globalsErrors(d: ReturnType<typeof useDraft>) {
  const duid = d.str('dhcp_default_duid');
  return {
    ula_prefix:
      d.str('ula_prefix') !== '' && !isCidr6(d.str('ula_prefix')) && 'Use an IPv6 prefix, e.g. fd12:3456:789a::/48',
    dhcp_default_duid:
      duid !== '' &&
      !(/^([0-9a-fA-F]{2})+$/.test(duid) && duid.length >= 6 && duid.length <= 260) &&
      'Use 6–260 hex digits',
    steering_flows: d.str('steering_flows') !== '' && !isUint(d.str('steering_flows')) && 'Must be a number',
  };
}

// network.globals, LuCI's "Global network options" tab.
export function GlobalsEditor(props: { network: Section[]; mptcp: boolean; onClose: () => void }) {
  const s = props.network.find((x) => x['.type'] === 'globals');
  const d = useDraft(s ? options(s) : {});
  const errors = globalsErrors(d);
  const steering = d.str('packet_steering') || '1';
  return (
    <Modal
      title="Global network options"
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={Object.values(errors).some(Boolean)}
          save={async () => {
            const id = s?.['.name'] ?? (await uci.add('network', 'globals', {}, 'globals'));
            await uci.saveDiff('network', id, s ? options(s) : {}, d.draft);
          }}
        />
      }
    >
      <datalist id="globals-flows">
        <option value="128" label="Suggested: 128" />
        <option value="256" />
      </datalist>
      <Text
        label="IPv6 ULA prefix"
        value={d.str('ula_prefix')}
        onInput={(v) => d.set('ula_prefix', v)}
        placeholder="fd00::/48"
        error={errors.ula_prefix}
        hint="Unique local addresses (RFC 4193), the IPv6 counterpart of private IPv4 ranges. Generated at first install."
      />
      <Text
        label="Default DUID"
        value={d.str('dhcp_default_duid')}
        onInput={(v) => d.set('dhcp_default_duid', v)}
        mono
        error={errors.dhcp_default_duid}
        hint="DHCP unique identifier of this device as DHCP server and client; generated at first boot."
      />
      {props.mptcp && (
        <Check
          label="Multi-Path TCP"
          checked={d.flag('multipath')}
          onChange={(v) => d.setFlag('multipath', v)}
          hint="For packets originating from this device, e.g. VPN."
        />
      )}
      <Check
        label="TCP Layer 3 master device (tcp_l3mdev) accept"
        checked={d.flag('tcp_l3mdev')}
        onChange={(v) => d.setFlag('tcp_l3mdev', v)}
        hint="TCP services in the default VRF work across all VRF domains. Off: only sockets bound to a VRF handle its traffic."
      />
      <Check
        label="UDP Layer 3 master device (udp_l3mdev) accept"
        checked={d.flag('udp_l3mdev')}
        onChange={(v) => d.setFlag('udp_l3mdev', v)}
        hint="UDP services in the default VRF work across all VRF domains. Off: only sockets bound to a VRF handle its traffic."
      />
      <Select
        label="Packet steering"
        value={steering}
        onChange={(v) => d.set('packet_steering', v)}
        options={[
          ['0', 'Disabled'],
          ['1', 'Enabled'],
          ['2', 'Enabled (all CPUs)'],
        ]}
        hint="Spread packet processing across CPUs. May help or hinder network speed."
      />
      {steering !== '0' && (
        <Text
          label="Steering flows (RPS)"
          value={d.str('steering_flows')}
          onInput={(v) => d.set('steering_flows', v)}
          placeholder="none"
          list="globals-flows"
          error={errors.steering_flows}
          hint="Directs flows to the CPU where the local service listens. Only for services on this device, not forwarding."
        />
      )}
    </Modal>
  );
}
