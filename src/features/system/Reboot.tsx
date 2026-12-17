import { useState } from 'preact/hooks';
import { useCanWrite } from '../../lib/access';
import { usePendingCount } from '../../lib/hooks';
import { call } from '../../lib/rpc';
import { AsyncButton, Card, Loading, Page } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { Waiting } from './firmware';

export function Reboot() {
  const canWrite = useCanWrite();
  const pending = usePendingCount();
  const [waiting, setWaiting] = useState(false);

  const reboot = () =>
    attempt(async () => {
      if (!confirm('Reboot now?')) return;
      await call('system', 'reboot');
      setWaiting(true);
    });

  return (
    <Page title="Reboot">
      {canWrite === false ? (
        <p class="muted">Reboots need an administrator login.</p>
      ) : canWrite === undefined ? (
        <Loading lines={2} />
      ) : (
        <Card>
          <p class="muted">Restart the router. Clients lose connectivity for about a minute.</p>
          {pending > 0 && (
            <div class="warnbox">
              There are unsaved changes that will be lost on reboot. Apply or revert them first.
            </div>
          )}
          <AsyncButton onClick={reboot}>Reboot</AsyncButton>
        </Card>
      )}
      {waiting && <Waiting reason="Rebooting" />}
    </Page>
  );
}
