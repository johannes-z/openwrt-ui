import { useState } from 'preact/hooks';
import { errorText, login, RpcError, UBUS_PERMISSION_DENIED } from '../lib/rpc';
import { Card, ErrorBox, Text } from '../ui/kit';

export function Login(props: { onLogin: () => void }) {
  const [user, setUser] = useState('root');
  const [pass, setPass] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await login(user, pass);
      props.onLogin();
    } catch (err) {
      setError(
        err instanceof RpcError && err.code === UBUS_PERMISSION_DENIED
          ? 'Invalid username or password.'
          : errorText(err),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="login">
      <form onSubmit={submit}>
        <Card title="Authorization required">
          <ErrorBox error={error} />
          <Text label="Username" value={user} onInput={setUser} />
          <Text label="Password" password value={pass} onInput={setPass} />
          <button class="btn primary" type="submit" disabled={busy} style={{ width: '100%', justifyContent: 'center' }}>
            {busy ? 'Logging in…' : 'Log in'}
          </button>
        </Card>
      </form>
    </div>
  );
}
