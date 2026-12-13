import { plural } from '../lib/format';
import * as uci from '../lib/uci';
import { AsyncButton, Button } from '../ui/kit';
import { attempt } from '../ui/toast';
import { useApply } from './useApply';

// Always in view while changes are staged, so applying never depends on finding the right button.
export function ApplyBar(props: { pending: number; onReview: () => void }) {
  const { applying, apply } = useApply();
  const revert = () =>
    confirm('Discard all unsaved changes?')
      ? attempt(async () => uci.revert(Object.keys(await uci.changes())), 'Changes reverted')
      : Promise.resolve();
  return (
    <div class="apply-bar" role="region" aria-label="Unsaved changes">
      <span>
        <b>{plural(props.pending, 'unsaved change')}</b>
        <span class="muted small"> · rolls back by itself if the router becomes unreachable</span>
      </span>
      <span class="row">
        <Button small onClick={props.onReview}>
          Review
        </Button>
        <AsyncButton small kind="danger" disabled={applying} onClick={revert}>
          Revert
        </AsyncButton>
        <AsyncButton small kind="primary" disabled={applying} onClick={() => apply(true)}>
          {applying ? 'Applying… waiting for router' : 'Apply now'}
        </AsyncButton>
      </span>
    </div>
  );
}
