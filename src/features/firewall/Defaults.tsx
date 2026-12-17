import { useDraft } from '../../lib/draft';
import { features } from '../../lib/features';
import { useData } from '../../lib/hooks';
import * as uci from '../../lib/uci';
import { options, type Section } from '../../lib/uci';
import { AsyncButton, Card, Check, Select } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { type OffloadType, offloadType, POLICIES, synflood, withOffload, withSynflood } from './model';

const OFFLOAD: [OffloadType, string][] = [
  ['0', 'None'],
  ['1', 'Software flow offloading'],
  ['2', 'Hardware flow offloading'],
];

// Empty values mean unset, as saveDiff treats them.
const normalized = (o: uci.Options) =>
  JSON.stringify(
    Object.entries(o)
      .filter(([, v]) => v !== '' && !(Array.isArray(v) && !v.length))
      .sort(([a], [b]) => a.localeCompare(b)),
  );

export function Defaults(props: { s: Section }) {
  const before = options(props.s);
  const d = useDraft(before);
  const env = useData(features);
  const dirty = normalized(d.draft) !== normalized(before);
  const offload = offloadType(d.draft);
  const replace = (next: uci.Options) => {
    for (const [k, v] of Object.entries(next)) if (JSON.stringify(v) !== JSON.stringify(d.draft[k])) d.set(k, v);
  };
  return (
    <Card
      title="General settings"
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={!dirty}
          onClick={() => attempt(() => uci.saveDiff('firewall', props.s['.name'], before, d.draft), 'Changes staged')}
        >
          Save
        </AsyncButton>
      }
    >
      <div class="grid-2" style={{ gap: '0 24px' }}>
        <div>
          <Select
            label="Default input"
            value={d.str('input') || 'DROP'}
            onChange={(v) => d.set('input', v)}
            options={POLICIES}
          />
          <Select
            label="Default output"
            value={d.str('output') || 'DROP'}
            onChange={(v) => d.set('output', v)}
            options={POLICIES}
          />
          <Select
            label="Default forward"
            value={d.str('forward') || 'DROP'}
            onChange={(v) => d.set('forward', v)}
            options={POLICIES}
          />
        </div>
        <div>
          <Check
            label="SYN-flood protection"
            checked={synflood(d.draft)}
            onChange={(v) => replace(withSynflood(d.draft, v))}
          />
          <Check
            label="Drop invalid packets"
            checked={d.flag('drop_invalid')}
            onChange={(v) => d.setFlag('drop_invalid', v)}
          />
          {env.data?.offloading && (
            <Select
              label="Routing/NAT offloading"
              value={offload}
              onChange={(v) => replace(withOffload(d.draft, OFFLOAD.find(([t]) => t === v)?.[0] ?? '0'))}
              options={OFFLOAD}
              hint={
                offload === '2'
                  ? 'Hardware based offloading for routing with or without NAT; requires hardware NAT support. Not fully compatible with QoS/SQM.'
                  : 'Speeds up routing and NAT on slow CPUs. Not fully compatible with QoS/SQM.'
              }
            />
          )}
        </div>
      </div>
    </Card>
  );
}
