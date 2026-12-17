import { useState } from 'preact/hooks';
import { useCanWrite } from '../../lib/access';
import { useData } from '../../lib/hooks';
import { call } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { opt, type Section } from '../../lib/uci';
import {
  AsyncButton,
  Badge,
  Button,
  Card,
  ErrorBox,
  Loading,
  Modal,
  SaveFooter,
  Select,
  Table,
  Text,
} from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { isLastAdmin, isValidUsername, type Role, ROLES, roleOf, usesSystemPassword } from './logins';

async function hashPassword(password: string) {
  const r = await call<{ code: number; hash?: string }>('owui', 'hashPassword', { password });
  if (r.code !== 0 || !r.hash) throw new Error('The router could not hash the password');
  return r.hash;
}

const ROLE_OPTIONS = Object.entries(ROLES).map(([k, v]): [string, string] => [k, v.label]);
const toRole = (v: string): Role => (v === 'viewer' ? 'viewer' : 'admin');

export function Users() {
  const canWrite = useCanWrite();
  // rpcd holds the login password hashes, which read-only logins may not read.
  const cfg = useData(async () => ({ rpcd: canWrite ? await uci.load('rpcd') : [] }), [canWrite]);
  const [editing, setEditing] = useState<Section | 'new'>();
  const logins = cfg.data?.rpcd.filter((s) => s['.type'] === 'login') ?? [];

  const setRole = (l: Section, role: Role) =>
    attempt(
      () => uci.set('rpcd', l['.name'], { read: ROLES[role].read, write: ROLES[role].write }),
      `${opt(l, 'username') ?? ''}: role staged`,
    );
  const remove = (l: Section) =>
    confirm(`Delete the login "${opt(l, 'username') ?? ''}"?`)
      ? attempt(() => uci.remove('rpcd', l['.name']), 'Login deleted (staged)')
      : Promise.resolve();

  return (
    <Card
      title="Users"
      actions={
        canWrite && (
          <Button small kind="primary" onClick={() => setEditing('new')}>
            Add user
          </Button>
        )
      }
    >
      <p class="muted small" style={{ marginTop: 0 }}>
        Logins for this web interface. Each user signs in with their own name and password; the role decides what they
        may do.
      </p>
      <ErrorBox error={cfg.error} />
      {canWrite === false ? (
        <p class="muted">Only administrators can see and manage logins.</p>
      ) : cfg.status === 'loading' || canWrite === undefined ? (
        <Loading lines={2} />
      ) : (
        <Table
          rows={logins}
          rowKey={(l) => l['.name']}
          columns={[
            { key: 'u', label: 'User', render: (l) => <b>{opt(l, 'username') ?? '—'}</b> },
            {
              key: 'r',
              label: 'Role',
              render: (l) => {
                const role = roleOf(l);
                if (role === 'custom') return <Badge title="Set by hand in /etc/config/rpcd">custom</Badge>;
                return (
                  <select
                    style={{ width: 'auto' }}
                    value={role}
                    aria-label={`Role of ${opt(l, 'username') ?? ''}`}
                    disabled={isLastAdmin(logins, l)}
                    title={isLastAdmin(logins, l) ? 'The last administrator cannot be demoted' : undefined}
                    onChange={(e) => void setRole(l, toRole(e.currentTarget.value))}
                  >
                    {ROLE_OPTIONS.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                );
              },
            },
            {
              key: 'p',
              label: 'Password',
              render: (l) =>
                usesSystemPassword(l) ? <span class="muted small">router password</span> : <span>own password</span>,
            },
            {
              key: 'a',
              label: '',
              class: 'actions',
              render: (l) => (
                <>
                  {!usesSystemPassword(l) && (
                    <Button small onClick={() => setEditing(l)}>
                      Change password
                    </Button>
                  )}{' '}
                  <AsyncButton
                    small
                    kind="danger"
                    disabled={usesSystemPassword(l) || isLastAdmin(logins, l)}
                    title={usesSystemPassword(l) ? 'The root login uses the router password and stays' : undefined}
                    onClick={() => remove(l)}
                  >
                    Delete
                  </AsyncButton>
                </>
              ),
            },
          ]}
        />
      )}
      {editing && (
        <UserEditor
          login={editing === 'new' ? undefined : editing}
          logins={logins}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Card>
  );
}

function UserEditor(props: { login?: Section; logins: Section[]; onClose: () => void }) {
  const isNew = !props.login;
  const [username, setUsername] = useState(opt(props.login, 'username') ?? '');
  const [role, setRole] = useState<Role>('viewer');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const errors = {
    username:
      isNew &&
      (!isValidUsername(username)
        ? 'Letters, digits, dot, dash or underscore'
        : props.logins.some((l) => opt(l, 'username') === username) && 'This user already exists'),
    password: a.length < 8 ? 'At least 8 characters' : b !== '' && a !== b && 'Passwords do not match',
  };
  const invalid = !!errors.username || !!errors.password || a !== b;

  const save = async () => {
    const password = await hashPassword(a);
    if (props.login) await uci.set('rpcd', props.login['.name'], { password });
    else await uci.add('rpcd', 'login', { username, password, read: ROLES[role].read, write: ROLES[role].write });
  };

  return (
    <Modal
      title={isNew ? 'Add user' : `Password for ${username}`}
      onClose={props.onClose}
      footer={<SaveFooter onClose={props.onClose} invalid={invalid} save={save} />}
    >
      {isNew && (
        <>
          <Text label="User name" value={username} onInput={setUsername} error={username !== '' && errors.username} />
          <Select
            label="Role"
            value={role}
            onChange={(v) => setRole(toRole(v))}
            options={ROLE_OPTIONS}
            hint={ROLES[role].hint}
          />
        </>
      )}
      <Text label="Password" password value={a} onInput={setA} error={a !== '' && errors.password} />
      <Text label="Confirm" password value={b} onInput={setB} error={b !== '' && a !== b && 'Passwords do not match'} />
      <p class="muted small">Stored as a hash in /etc/config/rpcd. Takes effect after Apply.</p>
    </Modal>
  );
}
