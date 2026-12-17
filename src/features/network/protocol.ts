import { protocolProvider } from '../../addins/catalog';
import { loadProtocol, protocolInfo } from './protocols';

const STATIC_KEYS = ['ipaddr', 'netmask', 'gateway', 'broadcast', 'ip6addr', 'ip6gw', 'ip6prefix'];

// static is built into netifd, so it has no entry in PROTOCOLS; an add-in that is not installed still names its protocols.
export const protoLabel = (proto: string) =>
  proto === 'static'
    ? 'Static address'
    : (protocolInfo(proto)?.label ?? protocolProvider(proto)?.protocols[proto] ?? proto);

export const protoKeys = async (proto: string): Promise<readonly string[]> =>
  proto === 'static' ? STATIC_KEYS : ((await loadProtocol(proto))?.keys ?? []);
