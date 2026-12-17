import { expect, test } from 'bun:test';
import { parseHelpers } from './helpers';

test('reads conntrack helpers from the firewall helper list', () => {
  const text = `config helper
\toption name 'ftp'
\toption description 'FTP passive connection tracking'
\toption module 'nf_conntrack_ftp'
\toption family 'any'
\toption proto 'tcp'
\toption port '21'

# comment
config helper
\toption name "sip"
\toption description 'SIP VoIP connection tracking'
\toption proto 'udp'
\toption port 5060

config other
\toption name 'x'
`;
  expect(parseHelpers(text)).toEqual([
    {
      name: 'ftp',
      description: 'FTP passive connection tracking',
      module: 'nf_conntrack_ftp',
      family: 'any',
      proto: 'tcp',
      port: '21',
    },
    { name: 'sip', description: 'SIP VoIP connection tracking', proto: 'udp', port: '5060' },
  ]);
  expect(parseHelpers('')).toEqual([]);
});
