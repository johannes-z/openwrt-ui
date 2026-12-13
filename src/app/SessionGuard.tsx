import { useEffect, useId, useState } from 'preact/hooks';
import { plural } from '../lib/format';
import { usePendingCount } from '../lib/hooks';
import { errorText, keepAlive, login, RpcError, session, UBUS_PERMISSION_DENIED } from '../lib/rpc';
import { pendingCount, resync } from '../lib/uci';
import { AsyncButton, Button, ErrorBox, Modal, Text } from '../ui/kit';
import { notify } from '../ui/toast';

const WARN_MS = 60_000;
// rpcd's idle timer and ours start a few milliseconds apart; check only once the router has surely let go.
const GRACE_MS = 2_000;

// Warns before rpcd drops an idle session and lets the user log in again without leaving the page.
export function SessionGuard(props: { expired: boolean; onRenewed: () => void; onLogout: () => void }) {
  const left = useSecondsLeft(!props.expired);
  const pending = usePendingCount();
  if (props.expired) return <Relogin onRenewed={props.onRenewed} onLogout={props.onLogout} />;
  if (left === undefined) return null;
  return (
    <div class="apply-bar session-bar" role="alert">
      <span>
        <b>Logging out in {`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</b>
        <span class="muted small">
          {' '}
          · no activity
          {pending > 0 && ` · ${plural(pending, 'unsaved change')} will be lost`}
        </span>
      </span>
      <AsyncButton small kind="primary" onClick={keepAlive}>
        Stay logged in
      </AsyncButton>
    </div>
  );
}

// Seconds until the session ends once fewer than WARN_MS remain, otherwise undefined.
function useSecondsLeft(active: boolean) {
  const [left, setLeft] = useState<number>();
  useEffect(() => {
    if (!active) return;
    let probing = false;
    const tick = () => {
      const ms = session.expiresAt - Date.now();
      setLeft(ms <= WARN_MS ? Math.max(0, Math.ceil(ms / 1000)) : undefined);
      if (ms > -GRACE_MS || probing) return;
      probing = true;
      // The router answers with "access denied" for an ended session, which reports the expiry right away.
      keepAlive()
        .catch(notify.error)
        .finally(() => (probing = false));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [active]);
  return active ? left : undefined;
}

function Relogin(props: { onRenewed: () => void; onLogout: () => void }) {
  const formId = useId();
  const [before] = useState(pendingCount);
  const [known] = useState(session.username);
  const [user, setUser] = useState(known || 'root');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await login(user, password);
      await resync();
      const lost = before - pendingCount();
      notify.ok(
        lost > 0 ? `Logged in again. Lost with the old session: ${plural(lost, 'unsaved change')}.` : 'Logged in again',
      );
      props.onRenewed();
    } catch (err) {
      setError(err instanceof RpcError && err.code === UBUS_PERMISSION_DENIED ? 'Wrong password.' : errorText(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Session expired"
      onClose={props.onLogout}
      footer={
        <>
          <Button onClick={props.onLogout}>Log out</Button>
          <button class="btn primary" type="submit" form={formId} disabled={busy}>
            {busy ? 'Logging in…' : 'Log in'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit}>
        <p class="muted">
          You were logged out because there was no activity for a while. Log in again to continue where you left off.
        </p>
        {before > 0 && <p class="muted">The router keeps unsaved changes only for the session they were made in.</p>}
        <ErrorBox error={error} />
        {!known && <Text label="Username" value={user} onInput={setUser} />}
        <Text label={known ? `Password for ${known}` : 'Password'} password value={password} onInput={setPassword} />
      </form>
    </Modal>
  );
}
