export interface RawLed {
  name: string;
  trigger: string;
  brightness?: number;
  max_brightness?: number;
  multi_index?: string;
}

export interface Led {
  name: string;
  triggers: string[];
  active?: string;
  brightness: number;
  maxBrightness: number;
  colors: string[];
}

// The kernel lists all triggers and brackets the active one: "none [timer] heartbeat".
export function parseLed(raw: RawLed): Led {
  const words = raw.trigger.split(/\s+/).filter(Boolean);
  return {
    name: raw.name,
    triggers: words.map((t) => t.replace(/^\[|\]$/g, '')),
    active: words.find((t) => t.startsWith('['))?.slice(1, -1),
    brightness: raw.brightness ?? 0,
    maxBrightness: raw.max_brightness ?? 0,
    colors: (raw.multi_index ?? '').split(/\s+/).filter(Boolean),
  };
}

// LuCI ships forms for these triggers; others (usbport, switch0, phy*tpt, …) keep their options untouched.
export const KNOWN_TRIGGERS: Record<string, { label: string; hint: string; options: string[] }> = {
  none: {
    label: 'Static (none)',
    hint: 'The LED stays in the configured default state, on or off.',
    options: ['default'],
  },
  'default-on': { label: 'Always on (default-on)', hint: 'The LED is always on.', options: [] },
  heartbeat: {
    label: 'Heartbeat (heartbeat)',
    hint: 'Flashes like a heartbeat, faster with higher 1-minute CPU load.',
    options: ['inverted'],
  },
  timer: {
    label: 'Custom flash interval (timer)',
    hint: 'Blinks with the configured on and off times.',
    options: ['delayon', 'delayoff'],
  },
  netdev: {
    label: 'Network device activity (netdev)',
    hint: 'Shows link status and activity of the selected device.',
    options: ['dev', 'mode', 'interval'],
  },
};

export const NETDEV_MODES: [string, string][] = [
  ['link', 'Link on'],
  ['link_10', 'Link 10M on'],
  ['link_100', 'Link 100M on'],
  ['link_1000', 'Link 1G on'],
  ['link_2500', 'Link 2.5G on'],
  ['link_5000', 'Link 5G on'],
  ['link_10000', 'Link 10G on'],
  ['half_duplex', 'Half duplex'],
  ['full_duplex', 'Full duplex'],
  ['tx', 'Transmit'],
  ['rx', 'Receive'],
];

const COMMON = ['name', 'sysfs', 'trigger', 'brightness'];

// Options of a led section that belong to neither the common set, the chosen trigger's form nor a color.
export function foreignOptions(opts: Record<string, string | string[]>, trigger: string): [string, string][] {
  const own = KNOWN_TRIGGERS[trigger]?.options ?? [];
  return Object.entries(opts)
    .filter(([k]) => !COMMON.includes(k) && !own.includes(k) && !k.startsWith('color_'))
    .map(([k, v]) => [k, Array.isArray(v) ? v.join(' ') : v]);
}

// Options a trigger change leaves behind: the old trigger's form options, as LuCI removes inactive fields.
export function staleOptions(from: string, to: string): string[] {
  return (KNOWN_TRIGGERS[from]?.options ?? []).filter((o) => !(KNOWN_TRIGGERS[to]?.options ?? []).includes(o));
}
