import { board } from '../../../lib/device';
import { useData } from '../../../lib/hooks';
import { check, either, hexstring, hostname } from './datatypes';
import { FlagOpt, register, SelectOpt, TextOpt } from './fields';
import type { Draft, ProtoDef, ProtoFormProps } from './types';

const validate = (d: Draft) =>
  check(d, {
    hostname: either('Expecting a hostname or *', hostname, (v) => (v === '*' ? undefined : 'no')),
    clientid: hexstring,
  });

function General({ d }: ProtoFormProps) {
  const b = useData(board);
  return (
    <TextOpt
      d={d}
      e={validate(d)}
      k="hostname"
      label="Hostname to send when requesting DHCP"
      placeholder={b.data?.hostname}
      suggestions={['*']}
      hint="Empty sends the hostname of this device, * sends no hostname."
    />
  );
}

function Advanced({ d }: ProtoFormProps) {
  const e = validate(d);
  const send = d.str('sendclientid') || 'auto';
  return (
    <>
      <FlagOpt
        d={d}
        k="broadcast"
        label="Use broadcast flag"
        hint="Required for certain ISPs, e.g. Charter with DOCSIS 3"
      />
      <SelectOpt
        d={d}
        k="sendclientid"
        label="Preferred client ID"
        dflt="auto"
        onChange={(v) => v !== 'auto' && d.set('clientid', '')}
        options={[
          ['auto', 'Automatic'],
          ['global', 'Default DUID'],
          ['hardware', 'Hardware address'],
          ['none', 'None'],
        ]}
        hint="Automatic uses the client ID below, else the default DUID of this device, else the MAC address of this interface."
      />
      {send === 'auto' && (
        <TextOpt
          d={d}
          e={e}
          k="clientid"
          label="Client ID to send when requesting DHCP"
          mono
          placeholder="hex, e.g. 01aabbccddeeff"
        />
      )}
      <TextOpt d={d} k="vendorid" label="Vendor Class to send when requesting DHCP" />
    </>
  );
}

const dhcp: ProtoDef = {
  keys: ['hostname', 'broadcast', 'sendclientid', 'clientid', 'vendorid'],
  peerdns: true,
  General,
  Advanced,
  validate,
};

export const protocols = register({ dhcp });
