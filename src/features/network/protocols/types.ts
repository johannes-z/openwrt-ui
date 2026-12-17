import type { ComponentType } from 'preact';
import type { useDraft } from '../../../lib/draft';
import type { Section } from '../../../lib/uci';

export type Draft = ReturnType<typeof useDraft>;

export interface ProtoFormProps {
  d: Draft;
  // UCI name of the interface; '' while a new interface has no name yet.
  iface: string;
  network: Section[];
  // Whether a protocol, of the core or a loaded add-in, creates its own device (LuCI's isVirtual).
  virtual: (proto: string) => boolean;
}

export type ProtoErrors = Record<string, string | false | undefined>;

export interface ProtoDef {
  // Options only this protocol uses; the editor clears them when the protocol changes.
  keys: readonly string[];
  // Whether the peer can hand out DNS servers (LuCI offers "Use DNS servers advertised by peer" only then).
  peerdns?: boolean;
  General?: ComponentType<ProtoFormProps>;
  Advanced?: ComponentType<ProtoFormProps>;
  validate?: (d: Draft) => ProtoErrors;
  // LuCI offers an MTU option in this protocol's form; the registry adds the field with this placeholder and range.
  mtu?: { placeholder: string; min: number; max: number };
  // Removes sections that belong to the interface (e.g. WireGuard peers), like LuCI's deleteConfiguration on delete.
  onDelete?: (iface: string) => Promise<void>;
}
