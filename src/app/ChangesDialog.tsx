import { useState } from 'preact/hooks';
import { useData } from '../lib/hooks';
import * as uci from '../lib/uci';
import { toCommands } from '../lib/uci-script';
import { AsyncButton, Button, ErrorBox, Loading, Modal } from '../ui/kit';
import { attempt, notify } from '../ui/toast';

export function ChangesDialog(props: { onClose: () => void }) {
  const changes = useData(uci.changes);
  const [phase, setPhase] = useState<'idle' | 'applying'>('idle');
  const configs = Object.keys(changes.data ?? {});
  const script = toCommands(changes.data ?? {}).join('\n');

  const apply = async (rollback: boolean) => {
    setPhase('applying');
    const r = await attempt(() => uci.apply(rollback));
    setPhase('idle');
    if (!r) return;
    if (r.ok) {
      notify.ok('Configuration applied');
      props.onClose();
    } else notify.error(r.reason);
  };

  return (
    <Modal
      title="Unsaved changes"
      wide
      onClose={props.onClose}
      footer={
        <>
          <AsyncButton
            kind="danger"
            disabled={!configs.length || phase !== 'idle'}
            onClick={() => attempt(() => uci.revert(configs), 'Changes reverted')}
          >
            Revert all
          </AsyncButton>
          <Button
            disabled={!configs.length}
            onClick={() => void navigator.clipboard.writeText(script).then(() => notify.ok('Copied'), notify.error)}
          >
            Copy as script
          </Button>
          <span class="grow" />
          <AsyncButton
            disabled={!configs.length || phase !== 'idle'}
            onClick={() => apply(false)}
            title="Commit and reload without connectivity check"
          >
            Apply unchecked
          </AsyncButton>
          <AsyncButton kind="primary" disabled={!configs.length || phase !== 'idle'} onClick={() => apply(true)}>
            {phase === 'applying' ? 'Applying… waiting for device' : 'Save & Apply'}
          </AsyncButton>
        </>
      }
    >
      <ErrorBox error={changes.error} />
      {changes.status === 'loading' ? (
        <Loading />
      ) : configs.length === 0 ? (
        <p class="muted">There are no pending changes.</p>
      ) : (
        <>
          <p class="muted">
            These <code>uci</code> commands are staged on the device. <b>Save &amp; Apply</b> commits them and reloads
            services; if the device becomes unreachable it rolls back after 30 seconds.
          </p>
          <pre class="output">{script}</pre>
        </>
      )}
    </Modal>
  );
}
