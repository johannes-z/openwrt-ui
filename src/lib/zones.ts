// Firewall zone helpers shared by the network and firewall features.
import * as uci from './uci';
import { list, opt, type Section } from './uci';

const FIXED: Record<string, string> = { lan: '#90f090', wan: '#f09090', guest: '#90c8f0' };

export function zoneColor(name: string) {
  if (FIXED[name]) return FIXED[name];
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 78%)`;
}

export function zones(firewall: Section[]) {
  return firewall.filter((s) => s['.type'] === 'zone');
}

export function zoneOf(firewall: Section[], iface: string): Section | undefined {
  return zones(firewall).find((s) => list(s, 'network').includes(iface));
}

// Moves an interface into exactly one firewall zone ('' = none), editing the zones' network lists.
export async function assignZone(firewall: Section[], iface: string, zone: string) {
  for (const z of zones(firewall)) {
    const nets = list(z, 'network');
    const has = nets.includes(iface);
    const want = opt(z, 'name') === zone;
    if (has && !want) await uci.set('firewall', z['.name'], { network: nets.filter((n) => n !== iface) });
    if (!has && want) await uci.set('firewall', z['.name'], { network: [...nets, iface] });
  }
}
