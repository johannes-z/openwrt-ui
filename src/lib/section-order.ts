import type { Section } from './uci';

// rpcd's `order` numbers from 0, so only the changed prefix of the whole config's section order is returned.
export function movedOrder(all: Section[], siblings: Section[], item: Section, target: Section): string[] {
  const from = siblings.indexOf(item);
  const to = siblings.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [];
  const moved = siblings.filter((s) => s !== item);
  moved.splice(to, 0, item);
  const order = all.map((s) => s['.name']);
  let last = -1;
  let k = 0;
  all.forEach((s, slot) => {
    if (!siblings.includes(s)) return;
    const name = moved[k++]?.['.name'] ?? '';
    if (order[slot] !== name) last = slot;
    order[slot] = name;
  });
  return order.slice(0, last + 1);
}
