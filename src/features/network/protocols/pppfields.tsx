import { useState } from 'preact/hooks';
import { Text } from '../../../ui/kit';
import { TextOpt } from './fields';
import { formatKeepalive, keepaliveErrors, parseKeepalive } from './keepalive';
import type { Draft } from './types';

export function PapChap({ d }: { d: Draft }) {
  return (
    <>
      <TextOpt d={d} k="username" label="PAP/CHAP username" />
      <TextOpt d={d} k="password" label="PAP/CHAP password" password />
    </>
  );
}

export function KeepaliveOptions({ d }: { d: Draft }) {
  // Raw text per field so partial input survives re-rendering; the option is rebuilt from both on every change.
  const [ka, setKa] = useState(() => parseKeepalive(d.str('keepalive')));
  const errors = keepaliveErrors(d.str('keepalive'));
  const update = (part: 'failure' | 'interval', v: string) => {
    const next = { ...ka, [part]: v };
    setKa(next);
    d.set('keepalive', formatKeepalive(next));
  };
  return (
    <>
      <Text
        label="LCP echo failure threshold"
        value={ka.failure}
        onInput={(v) => update('failure', v)}
        placeholder="5"
        error={errors.failure}
        hint="Presume peer to be dead after given amount of LCP echo failures, use 0 to ignore failures"
      />
      <Text
        label="LCP echo interval"
        value={ka.interval}
        onInput={(v) => update('interval', v)}
        placeholder="1"
        error={errors.interval}
        hint="Send LCP echo requests at the given interval in seconds, only effective in conjunction with failure threshold"
      />
    </>
  );
}
