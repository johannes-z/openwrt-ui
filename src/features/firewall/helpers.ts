// Read from the firewall's helper list directly, since LuCI's luci.getConntrackHelpers rpcd method is not installed.
import { readFile } from '../../lib/rpc';

export const HELPER_FILES = { fw4: '/usr/share/firewall4/helpers', fw3: '/usr/share/fw3/helpers.conf' };

export interface Helper {
  name: string;
  description: string;
  module?: string;
  family?: string;
  proto?: string;
  port?: string;
}

// Words of a UCI line, honouring single and double quotes and backslash escapes.
function words(line: string): string[] {
  const out: string[] = [];
  let cur: string | undefined;
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i] ?? '';
    if (quote) {
      if (c === quote) quote = undefined;
      else if (c === '\\' && quote === '"' && i + 1 < line.length) cur = (cur ?? '') + (line[++i] ?? '');
      else cur = (cur ?? '') + c;
    } else if (c === "'" || c === '"') {
      quote = c;
      cur ??= '';
    } else if (c === '#') break;
    else if (/\s/.test(c)) {
      if (cur !== undefined) out.push(cur);
      cur = undefined;
    } else cur = (cur ?? '') + c;
  }
  if (cur !== undefined) out.push(cur);
  return out;
}

export function parseHelpers(text: string): Helper[] {
  const sections: Record<string, string>[] = [];
  let cur: Record<string, string> | undefined;
  for (const line of text.split('\n')) {
    const [kw, a = '', b = ''] = words(line);
    if (kw === 'config') {
      cur = a === 'helper' ? {} : undefined;
      if (cur) sections.push(cur);
    } else if (cur && (kw === 'option' || kw === 'list')) cur[a] = kw === 'list' && cur[a] ? `${cur[a]} ${b}` : b;
  }
  return sections
    .filter((s) => s.name)
    .map((s) => ({
      name: s.name ?? '',
      description: s.description ?? s.name ?? '',
      ...(s.module && { module: s.module }),
      ...(s.family && { family: s.family }),
      ...(s.proto && { proto: s.proto }),
      ...(s.port && { port: s.port }),
    }));
}

export async function loadHelpers(fw4: boolean): Promise<Helper[]> {
  return parseHelpers(await readFile(fw4 ? HELPER_FILES.fw4 : HELPER_FILES.fw3));
}
