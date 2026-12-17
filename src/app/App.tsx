import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { loadAddins } from '../addins/load';
import { useCanWrite } from '../lib/access';
import { routePath, useData, usePendingCount, useRoute } from '../lib/hooks';
import { call, errorText, logout, NULL_SID, SessionExpiredError, session } from '../lib/rpc';
import { refreshChanges } from '../lib/uci';
import { Badge, Button, ErrorBox, Loading } from '../ui/kit';
import { attempt, notify, Toasts } from '../ui/toast';
import { ApplyBar } from './ApplyBar';
import { ChangesDialog } from './ChangesDialog';
import { Login } from './Login';
import { nav, navigation, type Route } from './routes';
import { SessionGuard } from './SessionGuard';

export function App() {
  const [auth, setAuth] = useState<'in' | 'expired' | 'out'>(session.id !== NULL_SID ? 'in' : 'out');
  // The page stays mounted when the session ends, so open forms survive logging in again.
  useEffect(() => session.onExpired(() => setAuth((a) => (a === 'in' ? 'expired' : a))), []);
  // Add-ins add menu entries and protocols, so the shell waits for them instead of shifting once they load.
  const [addinsLoaded, setAddinsLoaded] = useState(false);
  useEffect(() => {
    if (auth !== 'in' || addinsLoaded) return;
    let alive = true;
    // The page's own chunk downloads while add-ins are discovered; Lazy reports a failure when it loads it again.
    nav
      .flatMap((g) => g.routes)
      .find((r) => r.path === routePath(location.hash))
      ?.load()
      .catch(() => undefined);
    loadAddins().then(
      () => alive && setAddinsLoaded(true),
      // An ended session runs this again after logging in; the session dialog already reports it.
      (e: unknown) => {
        notify.error(e);
        if (alive && !(e instanceof SessionExpiredError)) setAddinsLoaded(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [auth, addinsLoaded]);
  const loggedOut = () => {
    session.clear();
    setAuth('out');
  };
  return (
    <>
      {auth === 'out' ? (
        <Login onLogin={() => setAuth('in')} />
      ) : addinsLoaded ? (
        <Shell onLogout={loggedOut} />
      ) : (
        <div class="page">
          <Loading />
        </div>
      )}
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
  const nav = navigation();
  const routes = nav.flatMap((g) => g.routes);
  const route = routes.find((r) => r.path === path) ?? routes[0];

  return (
    <div class="shell">
      <nav
        class={`nav ${menuOpen ? 'open' : ''}`}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest('a')) setMenuOpen(false);
        }}
      >
        <div class="brand">
          {board.data?.hostname ?? 'OpenWrt'}
          <small>{board.data?.model ?? ' '}</small>
        </div>
        {nav.map((g) => (
          // Only the current page's group opens by itself, so every group heading fits on screen.
          <details key={g.title} open={route !== undefined && g.routes.includes(route)}>
            <summary>{g.title}</summary>
            {g.routes.map((r) =>
              r.when ? (
                <ConditionalLink key={r.path} route={r} when={r.when} current={r === route} />
              ) : (
                <a key={r.path} href={`#${r.path}`} aria-current={r === route ? 'page' : undefined}>
                  {r.title}
                </a>
              ),
            )}
          </details>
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

// Re-checked whenever staged UCI data changes; the last answer is remembered so the menu does not shift on load.
function ConditionalLink(props: { route: Route; when: () => Promise<boolean>; current: boolean }) {
  const key = `nav-when:${props.route.path}`;
  const check = useData(async () => {
    const ok = await props.when();
    localStorage.setItem(key, ok ? '1' : '0');
    return ok;
  }, [props.route.path]);
  // A failed check keeps the entry reachable and says why, rather than hiding a page that may apply.
  const show = check.status === 'error' || (check.status === 'ready' ? check.data : localStorage.getItem(key) === '1');
  if (!show) return null;
  return (
    <a
      href={`#${props.route.path}`}
      aria-current={props.current ? 'page' : undefined}
      title={check.error && `Could not check whether this page applies: ${check.error}`}
    >
      {props.route.title}
      {check.error && ' (!)'}
    </a>
  );
}
