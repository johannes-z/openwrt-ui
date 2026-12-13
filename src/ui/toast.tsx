import { useEffect, useState } from 'preact/hooks';
import { errorText, SessionExpiredError } from '../lib/rpc';

interface Toast {
  id: number;
  kind: 'ok' | 'error';
  text: string;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function push(kind: Toast['kind'], text: string) {
  const t = { id: nextId++, kind, text };
  toasts = [...toasts, t];
  listeners.forEach((l) => l());
  setTimeout(
    () => {
      toasts = toasts.filter((x) => x !== t);
      listeners.forEach((l) => l());
    },
    kind === 'error' ? 8000 : 3000,
  );
}

export const notify = {
  ok: (text: string) => push('ok', text),
  // An ended session is reported once by the log-in-again dialog, not by every action it interrupted.
  error: (e: unknown) => {
    if (!(e instanceof SessionExpiredError)) push('error', errorText(e));
  },
};

// Wraps an async UI action so failures always surface to the user.
export async function attempt<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (success) notify.ok(success);
    return r;
  } catch (e) {
    notify.error(e);
    return undefined;
  }
}

export function Toasts() {
  const [list, setList] = useState(toasts);
  useEffect(() => {
    const l = () => setList(toasts);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return (
    <div class="toasts" role="status">
      {list.map((t) => (
        <div key={t.id} class={`toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
