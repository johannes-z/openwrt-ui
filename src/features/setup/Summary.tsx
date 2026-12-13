import * as uci from '../../lib/uci';
import { AsyncButton, Card } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import type { Op } from './plan';

// Stages every planned section; the apply bar then reviews and applies them together.
async function stage(ops: Op[]) {
  for (const o of ops) await uci.add(o.config, o.type, o.values, o.name);
}

export function Summary(props: { ops: Op[]; invalid: boolean; action: string; onDone: () => void }) {
  return (
    <Card title="What will be created">
      <ol style={{ margin: '0 0 14px', paddingLeft: '20px', display: 'grid', gap: '6px' }}>
        {props.ops.map((o, i) => (
          <li key={i}>{o.what}</li>
        ))}
      </ol>
      <p class="muted small">
        Nothing changes until you apply. The changes are staged and can be reviewed or reverted first.
      </p>
      <AsyncButton
        kind="primary"
        disabled={props.invalid || props.ops.length === 0}
        onClick={() =>
          attempt(async () => {
            await stage(props.ops);
            props.onDone();
          }, `${props.action}: ${props.ops.length} changes staged. Use Apply now to activate.`)
        }
      >
        {props.action}
      </AsyncButton>
    </Card>
  );
}
