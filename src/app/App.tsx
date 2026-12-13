import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useCanWrite } from '../lib/access';
import { useData, usePendingCount, useRoute } from '../lib/hooks';
import { call, errorText, logout, NULL_SID, session } from '../lib/rpc';
import { refreshChanges } from '../lib/uci';
import { Badge, Button, ErrorBox, Loading } from '../ui/kit';
import { attempt, notify, Toasts } from '../ui/toast';
import { ApplyBar } from './ApplyBar';
import { ChangesDialog } from './ChangesDialog';
import { Login } from './Login';
import { nav, routes } from './routes';
import { SessionGuard } from './SessionGuard';

export function App() {
  const [auth, setAuth] = useState<'in' | 'expired' | 'out'>(session.id !== NULL_SID ? 'in' : 'out');
  // The page stays mounted when the session ends, so open forms survive logging in again.
  useEffect(() => session.onExpired(() => setAuth((a) => (a === 'in' ? 'expired' : a))), []);
  const loggedOut = () => {
    session.clear();
    setAuth('out');
  };
  return (
    <>
      {auth === 'out' ? <Login onLogin={() => setAuth('in')} /> : <Shell onLogout={loggedOut} />}
      {auth !== 'out' && (
        <SessionGuard expired={auth === 'expired'} onRenewed={() => setAuth('in')} onLogout={loggedOut} />
      )}
      <Toasts />
    </>
  );
}

function Shell(props: { onLogout: () => void }) {
  const { path } = useRoute();
  const pending = usePendingCount();
  const canWrite = useCanWrite();
  const [showChanges, setShowChanges] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const board = useData(() => call<{ hostname: string; model: string }>('system', 'board'));
  useEffect(() => {
    refreshChanges().catch(notify.error);
  }, []);
  const route = routes.find((r) => r.path === path) ?? routes[0];

  return (
    <div class="shell">
      <nav class={`nav ${menuOpen ? 'open' : ''}`} onClick={() => setMenuOpen(false)}>
        <div class="brand">
          {board.data?.hostname ?? 'OpenWrt'}
          <small>{board.data?.model ?? ' '}</small>
        </div>
        {nav.map((g) => (
          <div key={g.title}>
            <h3>{g.title}</h3>
            {g.routes.map((r) => (
              <a key={r.path} href={`#${r.path}`} aria-current={r === route ? 'page' : undefined}>
                {r.title}
              </a>
            ))}
          </div>
        ))}
      </nav>
      <div class="main">
        <div class="topbar">
          <Button class="menu-btn" onClick={() => setMenuOpen(!menuOpen)} aria-label="Menu">
            ☰
          </Button>
          {canWrite === false ? (
            <Badge tone="info" title="This login can view everything but change nothing">
              Read-only
            </Badge>
          ) : (
            <Button kind={pending ? 'primary' : undefined} onClick={() => setShowChanges(true)}>
              Unsaved changes {pending > 0 && <span class="count">{pending}</span>}
            </Button>
          )}
          <Button
            onClick={() => {
              void attempt(logout).then(props.onLogout);
            }}
          >
            Log out
          </Button>
        </div>
        {route && <Lazy key={route.path} load={route.load} />}
      </div>
      {canWrite && pending > 0 && <ApplyBar pending={pending} onReview={() => setShowChanges(true)} />}
      {showChanges && <ChangesDialog onClose={() => setShowChanges(false)} />}
    </div>
  );
}

function Lazy(props: { load: () => Promise<ComponentType> }) {
  const [state, setState] = useState<{ C?: ComponentType; error?: string }>({});
  useEffect(() => {
    let alive = true;
    props.load().then(
      (C) => alive && setState({ C }),
      (e: unknown) => alive && setState({ error: errorText(e) }),
    );
    return () => {
      alive = false;
    };
  }, [props.load]);
  if (state.error)
    return (
      <div class="page">
        <ErrorBox error={state.error} />
      </div>
    );
  return state.C ? (
    <state.C />
  ) : (
    <div class="page">
      <Loading />
    </div>
  );
}
