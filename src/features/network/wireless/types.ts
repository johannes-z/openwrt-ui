import type { IwEncryption } from '../../../lib/wifi';

export interface Freq {
  band?: number;
  channel: number;
  mhz: number;
  restricted?: boolean;
  flags?: string[];
  no_outdoor?: boolean;
  active?: boolean;
}

export interface TxPower {
  dbm: number;
  mw: number;
  active?: boolean;
}

export interface Country {
  code: string;
  iso3166: string;
  country: string;
  active?: boolean;
}

export interface ScanResult {
  ssid?: string;
  bssid: string;
  mode?: string;
  band?: number;
  channel: number;
  mhz?: number;
  signal: number;
  quality?: number;
  quality_max?: number;
  encryption?: IwEncryption;
  ht_operation?: { secondary_channel_offset?: string; channel_width?: number };
  vht_operation?: { channel_width?: number; center_freq_1?: number; center_freq_2?: number };
  he_operation?: { channel_width?: number; center_freq_1?: number; center_freq_2?: number };
  eht_operation?: { channel_width?: number; center_freq_1?: number; center_freq_2?: number };
}

export interface RadioStatus {
  up: boolean;
  interfaces: { section: string; ifname?: string }[];
}
