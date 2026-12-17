// Staged immediately because these are separate UCI sections that the interface's own Save does not write.
import type { ComponentChildren, ComponentType } from 'preact';
import { useState } from 'preact/hooks';
import { useDraft } from '../../../lib/draft';
import { useData } from '../../../lib/hooks';
import * as uci from '../../../lib/uci';
import { type Options, options, type Section } from '../../../lib/uci';
import { AsyncButton, Button, ListItem, Modal, SaveFooter } from '../../../ui/kit';
import { ifaceExists } from './fields';
import type { Draft, ProtoErrors } from './types';

export interface SubEditorProps {
  d: Draft;
  e: ProtoErrors;
  network: Section[];
  iface: string;
  // UCI name of the edited section, undefined while adding.
  sid?: string;
}

export interface SubSectionsProps {
  iface: string;
  type: string;
  // Narrows sections of a shared type to this interface (e.g. vxlan_peer's "vxlan" option).
  belongs?: (s: Section) => boolean;
  // Options a new section needs to belong to the interface.
  link?: Options;
  initial?: Options;
  noun: string;
  empty: string;
  head: (s: Section) => ComponentChildren;
  body?: (s: Section) => ComponentChildren;
  actions?: (s: Section, network: Section[]) => ComponentChildren;
  Editor: ComponentType<SubEditorProps>;
  validate: (d: Draft) => ProtoErrors;
  disabled?: (s: Section) => boolean;
  children?: ComponentChildren;
}

export const useNetwork = () => useData(() => uci.load('network'));

export function SubSections(p: SubSectionsProps) {
  const net = useNetwork();
  const [editing, setEditing] = useState<Section | 'new'>();
  const network = net.data ?? [];
  if (!net.data) return null;
  if (!ifaceExists(network, p.iface))
    return <div class="note">Save the interface first, then reopen it to add {p.noun}s.</div>;
  const rows = network.filter((s) => s['.type'] === p.type && (p.belongs?.(s) ?? true));
  return (
    <>
      <div class="proto-sublist">
        {rows.length === 0 && <div class="muted">{p.empty}</div>}
        {rows.map((s) => (
          <ListItem
            key={s['.name']}
            class={p.disabled?.(s) ? 'disabled' : ''}
            head={p.head(s)}
            actions={
              <>
                {p.actions?.(s, network)}
                <Button small onClick={() => setEditing(s)}>
                  Edit
                </Button>
                <AsyncButton small kind="danger" onClick={() => uci.remove('network', s['.name'])}>
                  Delete
                </AsyncButton>
              </>
            }
          >
            {p.body?.(s)}
          </ListItem>
        ))}
      </div>
      <div class="row">
        <Button small onClick={() => setEditing('new')}>
          Add {p.noun}
        </Button>
        {p.children}
      </div>
      {editing && (
        <SubEditor
          {...p}
          network={network}
          section={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}

function SubEditor(p: SubSectionsProps & { network: Section[]; section?: Section; onClose: () => void }) {
  const before = p.section ? options(p.section) : {};
  const d = useDraft(p.section ? before : { ...p.initial });
  const e = p.validate(d);
  const save = async () => {
    if (p.section) await uci.saveDiff('network', p.section['.name'], before, d.draft);
    else await addSection(p.type, { ...d.draft, ...p.link });
  };
  return (
    <Modal
      title={`${p.section ? 'Edit' : 'Add'} ${p.noun}`}
      wide
      onClose={p.onClose}
      footer={<SaveFooter onClose={p.onClose} save={save} invalid={Object.values(e).some(Boolean)} />}
    >
      <p.Editor d={d} e={e} network={p.network} iface={p.iface} sid={p.section?.['.name']} />
    </Modal>
  );
}

// uci.add stores every given option; empty ones are left out so new sections stay minimal.
export function addSection(type: string, values: Options) {
  const clean = Object.fromEntries(
    Object.entries(values).filter(([, v]) => (Array.isArray(v) ? v.length > 0 : v !== '')),
  );
  return uci.add('network', type, clean);
}

export async function removeSections(type: string, belongs: (s: Section) => boolean = () => true) {
  const network = await uci.load('network');
  for (const s of network.filter((x) => x['.type'] === type && belongs(x))) await uci.remove('network', s['.name']);
}
