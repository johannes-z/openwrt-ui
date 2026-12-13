import { shellQuote as quote } from './format';

// A change as reported by rpcd's `uci changes`: [op, section, option?, value?]
export type Change = [string, string, string?, string?];

// Renders staged changes as a runnable shell script, using variables for anonymous sections created by `uci add`.
export function toCommands(all: Record<string, Change[]>): string[] {
  const out: string[] = [];
  for (const [config, ops] of Object.entries(all)) {
    const added = new Set<string>();
    const ref = (s: string) => (added.has(s) ? `${config}.$${s}` : `${config}.${s}`);
    for (const [op, sec, o, v] of ops) {
      const path = o === undefined ? ref(sec) : `${ref(sec)}.${o}`;
      switch (op) {
        case 'add':
          added.add(sec);
          out.push(`${sec}=$(uci add ${config} ${o ?? ''})`);
          break;
        case 'set':
          out.push(v === undefined ? `uci set ${ref(sec)}=${o ?? ''}` : `uci set ${path}=${quote(v)}`);
          break;
        case 'remove':
          out.push(`uci delete ${path}`);
          break;
        case 'list-add':
          out.push(`uci add_list ${path}=${quote(v ?? '')}`);
          break;
        case 'list-del':
          out.push(`uci del_list ${path}=${quote(v ?? '')}`);
          break;
        case 'rename':
          out.push(`uci rename ${o === undefined || v === undefined ? ref(sec) : path}=${quote(v ?? o ?? '')}`);
          break;
        case 'order':
          out.push(`uci reorder ${ref(sec)}=${o ?? '0'}`);
          break;
        default:
          out.push(`# unsupported change: ${op} ${sec} ${o ?? ''} ${v ?? ''}`);
      }
    }
    out.push(`uci commit ${config}`);
  }
  return out;
}
