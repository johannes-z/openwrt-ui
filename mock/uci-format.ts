// Parser/serializer for /etc/config/* files (the libuci text format).

export interface MockSection {
  name: string;
  type: string;
  anonymous: boolean;
  options: Record<string, string | string[]>;
}

function tokenize(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === ' ' || c === '\t') {
      i++;
      continue;
    }
    if (c === '#') break;
    let tok = '';
    while (i < line.length && line[i] !== ' ' && line[i] !== '\t') {
      const q = line[i];
      if (q === "'" || q === '"') {
        i++;
        while (i < line.length && line[i] !== q) {
          if (q === '"' && line[i] === '\\' && i + 1 < line.length) i++;
          tok += line[i++];
        }
        i++;
      } else if (q === '\\' && i + 1 < line.length) {
        tok += line[i + 1];
        i += 2;
      } else tok += line[i++];
    }
    out.push(tok);
  }
  return out;
}

export function anonymousName(index: number, type: string) {
  let h = 0;
  for (const ch of type) h = (h * 31 + ch.charCodeAt(0)) & 0xffff;
  return `cfg${(index & 0xff).toString(16).padStart(2, '0')}${h.toString(16).padStart(4, '0')}`;
}

export function parse(text: string): MockSection[] {
  const sections: MockSection[] = [];
  let cur: MockSection | undefined;
  for (const raw of text.split('\n')) {
    const [kw, a, b] = tokenize(raw);
    if (!kw) continue;
    if (kw === 'package') continue;
    if (kw === 'config' && a) {
      cur = { type: a, name: b ?? anonymousName(sections.length, a), anonymous: !b, options: {} };
      sections.push(cur);
    } else if (cur && kw === 'option' && a !== undefined) {
      cur.options[a] = b ?? '';
    } else if (cur && kw === 'list' && a !== undefined) {
      const prev = cur.options[a];
      cur.options[a] = [...(Array.isArray(prev) ? prev : prev ? [prev] : []), b ?? ''];
    }
  }
  return sections;
}

const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

export function serialize(sections: MockSection[]): string {
  return (
    sections
      .map((s) => {
        const head = `config ${s.type}${s.anonymous ? '' : ` ${q(s.name)}`}`;
        const body = Object.entries(s.options).flatMap(([k, v]) =>
          Array.isArray(v) ? v.map((x) => `\tlist ${k} ${q(x)}`) : [`\toption ${k} ${q(v)}`],
        );
        return [head, ...body].join('\n');
      })
      .join('\n\n') + '\n'
  );
}
