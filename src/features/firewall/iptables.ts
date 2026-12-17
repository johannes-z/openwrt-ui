export interface IptRule {
  num: number;
  packets: number;
  bytes: number;
  target: string;
  proto: string;
  in: string;
  out: string;
  source: string;
  destination: string;
  options: string;
  comment: string;
}

export interface IptChain {
  name: string;
  policy?: { target: string; packets: number; bytes: number };
  references?: number;
  rules: IptRule[];
}

// num pkts bytes [target] prot opt in out source destination [options]; rules without a target only count.
const RULE =
  /^(\d+) +(\d+) +(\d+) +(?:(\S+) +)?(\S+) +(--|-f|!f) +(\S+) +(\S+) +(!?[a-f0-9:.]+(?:\/[a-f0-9:.]+)?) +(!?[a-f0-9:.]+(?:\/[a-f0-9:.]+)?) *(.*)$/;

export function parseIptables(text: string): IptChain[] {
  const chains: IptChain[] = [];
  let cur: IptChain | undefined;
  for (const line of text.split('\n')) {
    const pol = /^Chain (.+) \(policy (\w+) (\d+) packets, (\d+) bytes\)$/.exec(line);
    const refs = /^Chain (.+) \((\d+) references\)$/.exec(line);
    if (pol || refs) {
      cur = pol
        ? {
            name: pol[1] ?? '',
            policy: { target: pol[2] ?? '', packets: Number(pol[3]), bytes: Number(pol[4]) },
            rules: [],
          }
        : { name: refs?.[1] ?? '', references: Number(refs?.[2]), rules: [] };
      chains.push(cur);
      continue;
    }
    const m = RULE.exec(line);
    if (!m || !cur) continue;
    let comment = '';
    const options = (m[11] ?? '')
      .trim()
      .replace(/(?:^| )\/\* (.+) \*\//, (_, c: string) => {
        comment = c.replace(/^!fw3(: |$)/, '').trim();
        return '';
      })
      .trim();
    cur.rules.push({
      num: Number(m[1]),
      packets: Number(m[2]),
      bytes: Number(m[3]),
      target: m[4] ?? '',
      proto: m[5] ?? '',
      in: m[7] ?? '',
      out: m[8] ?? '',
      source: m[9] ?? '',
      destination: m[10] ?? '',
      options,
      comment,
    });
  }
  return chains;
}

export const IPT_TABLES = ['filter', 'nat', 'mangle', 'raw'] as const;
