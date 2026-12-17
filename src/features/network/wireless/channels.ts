// Graph columns as in LuCI's create_channel_graph: one per 5 MHz channel number, sub-band gaps squeezed to three.

export interface Axis {
  pos: Map<number, number>;
  columns: number;
  labels: { x: number; text: string }[];
  gaps: number[];
}

export function channelAxis(channels: number[], band: number): Axis {
  const pos = new Map<number, number>();
  const labels: { x: number; text: string }[] = [];
  const gaps: number[] = [];
  let cur = 1;
  channels.forEach((ch, i) => {
    pos.set(ch, cur + 1);
    labels.push({ x: cur + 1, text: String(ch) });
    cur++;
    const next = channels[i + 1];
    if (band === 2 || next === undefined) return;
    if (next - ch === 4) {
      for (let j = 1; j < 4; j++) pos.set(ch + j, ++cur);
    } else {
      pos.set(ch + 1, ++cur);
      pos.set(next - 2, ++cur);
      gaps.push(cur);
      pos.set(next - 1, ++cur);
    }
  });
  return { pos, columns: band === 2 ? channels.length + 3 : channels.length * 4, labels, gaps };
}

export function colorOf(key: string) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 45%)`;
}
