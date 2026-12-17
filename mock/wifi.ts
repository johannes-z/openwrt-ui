export function encryptionInfo(enc: string) {
  const base = enc.split('+')[0] ?? 'none';
  const cipher = enc.includes('+gcmp256') ? 'gcmp-256' : enc.includes('+tkip') ? 'tkip' : 'ccmp';
  const wpa = (versions: number[], auth: string[]) => ({
    enabled: true,
    wpa: versions,
    authentication: auth,
    ciphers: [cipher],
  });
  switch (base) {
    case 'none':
      return { enabled: false };
    case 'owe':
      return wpa([3], ['owe']);
    case 'psk':
      return wpa([1], ['psk']);
    case 'psk2':
      return wpa([2], ['psk']);
    case 'psk-mixed':
      return wpa([1, 2], ['psk']);
    case 'sae':
      return wpa([3], ['sae']);
    case 'sae-mixed':
    case 'sae-compat':
      return wpa([2, 3], ['psk', 'sae']);
    case 'wpa':
      return wpa([1], ['802.1x']);
    case 'wpa2':
      return wpa([2], ['802.1x']);
    case 'wpa3':
    case 'wpa3-192':
      return wpa([3], ['802.1x']);
    case 'wpa3-mixed':
      return wpa([2, 3], ['802.1x']);
    case 'wep-open':
    case 'wep-shared':
      return { enabled: true, wep: [base === 'wep-open' ? 'open' : 'shared'], ciphers: ['wep-104'] };
    default:
      return { enabled: true };
  }
}

export function widthOf(htmode: string) {
  return Number(htmode.replace(/^[EV]*H[TE]/, '')) || 20;
}

// Center of the channel block a primary channel belongs to (5 GHz blocks start at 36, 100, 149).
export function centerChannel(channel: number, band: string, mhz: number) {
  if (band === '2g') return mhz >= 40 ? (channel <= 7 ? channel + 2 : channel - 2) : channel;
  if (mhz <= 20) return channel;
  const span = mhz / 5;
  const base = channel >= 149 ? 149 : channel >= 100 ? 100 : 36;
  return base + Math.floor((channel - base) / span) * span + span / 2 - 2;
}

const enc = (wpa: number[], auth: string[]) => ({ enabled: true, wpa, authentication: auth, ciphers: ['ccmp'] });

export function scanResults(band: string) {
  const common = { mode: 'Master', quality_max: 70 };
  if (band === '5g')
    return [
      {
        ...common,
        ssid: 'Neighbor-5G',
        bssid: '00:11:22:33:44:55',
        band: 5,
        channel: 44,
        mhz: 5220,
        signal: -71,
        quality: 39,
        encryption: enc([2], ['psk']),
        ht_operation: { primary_channel: 44, secondary_channel_offset: 'below', channel_width: 2040 },
        vht_operation: { channel_width: 80, center_freq_1: 42, center_freq_2: 0 },
      },
      {
        ...common,
        ssid: 'FRITZ!Box 7590 XY',
        bssid: '3c:a6:2f:11:22:35',
        band: 5,
        channel: 100,
        mhz: 5500,
        signal: -79,
        quality: 31,
        encryption: enc([2, 3], ['psk', 'sae']),
        ht_operation: { primary_channel: 100, secondary_channel_offset: 'above', channel_width: 2040 },
        vht_operation: { channel_width: 80, center_freq_1: 106, center_freq_2: 114 },
        he_operation: { channel_width: 160, center_freq_1: 106, center_freq_2: 114 },
      },
      {
        ...common,
        ssid: 'Office',
        bssid: '9c:53:22:0a:bb:01',
        band: 5,
        channel: 36,
        mhz: 5180,
        signal: -84,
        quality: 26,
        encryption: { enabled: true, wpa: [2], authentication: ['802.1x'], ciphers: ['ccmp'] },
        ht_operation: { primary_channel: 36, secondary_channel_offset: 'no secondary', channel_width: 20 },
      },
    ];
  return [
    {
      ...common,
      ssid: 'FRITZ!Box 7590 XY',
      bssid: '3c:a6:2f:11:22:33',
      band: 2,
      channel: 1,
      mhz: 2412,
      signal: -78,
      quality: 32,
      encryption: enc([2, 3], ['psk', 'sae']),
      ht_operation: { primary_channel: 1, secondary_channel_offset: 'above', channel_width: 2040 },
      he_operation: { channel_width: 40, center_freq_1: 3, center_freq_2: 0 },
    },
    {
      ...common,
      bssid: '9e:a6:2f:11:22:34',
      band: 2,
      channel: 1,
      mhz: 2412,
      signal: -80,
      quality: 30,
      encryption: enc([2], ['psk']),
      ht_operation: { primary_channel: 1, secondary_channel_offset: 'no secondary', channel_width: 20 },
    },
    {
      ...common,
      ssid: 'CoffeeShop',
      bssid: 'f4:f2:6d:aa:bb:cc',
      band: 2,
      channel: 11,
      mhz: 2462,
      signal: -85,
      quality: 25,
      encryption: { enabled: false },
      ht_operation: { primary_channel: 11, secondary_channel_offset: 'no secondary', channel_width: 2040 },
    },
    {
      ssid: 'old-printer',
      bssid: '02:1a:11:f0:00:01',
      mode: 'Ad-Hoc',
      band: 2,
      channel: 6,
      mhz: 2437,
      signal: -88,
      quality: 22,
      quality_max: 70,
      encryption: { enabled: true, wep: ['open'], ciphers: ['wep-40'] },
    },
  ];
}

export function clientSecurity(enc: string) {
  const base = enc.split('+')[0] ?? 'none';
  if (base === 'none') return undefined;
  const akm = ['sae', 'sae-mixed', 'sae-compat'].includes(base) ? 'SAE' : base === 'owe' ? 'OWE' : 'PSK';
  return { akm, pairwise_cipher: 'CCMP', auth_alg: 'open' };
}
