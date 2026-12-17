import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { movedOrder } from '../../lib/section-order';
import * as uci from '../../lib/uci';
import { options, type Section } from '../../lib/uci';
import { AsyncButton, Button, Card, Field, Modal, SaveFooter, Table, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { cellText, type Draft, FieldInput, fieldErrors, type FieldSpec } from './fields';
import type { Check } from './validate';

export interface Named {
  label: string;
  check: Check;
}

export function SectionList(props: {
  type: string;
  all: Section[];
  title: string;
  description?: ComponentChildren;
  fields: FieldSpec[];
  // Keys shown as columns; all fields by default.
  columns?: string[];
  named?: Named;
  check?: (d: Draft) => string | undefined;
  sortable?: boolean;
  addLabel?: string;
  Editor?: (p: { s?: Section; onClose: () => void }) => JSX.Element;
}) {
  const [editing, setEditing] = useState<Section | 'new'>();
  const rows = props.all.filter((s) => s['.type'] === props.type);
  const cols = props.fields.filter((f) => !props.columns || props.columns.includes(f.key));
  const close = () => setEditing(undefined);
  const move = (item: Section, target: Section) => {
    const order = movedOrder(props.all, rows, item, target);
    if (order.length) void attempt(() => uci.reorder('dhcp', order));
  };
  const Editor = props.Editor;
  return (
    <Card
      title={props.title}
      actions={
        <Button small kind="primary" onClick={() => setEditing('new')}>
          {props.addLabel ?? 'Add'}
        </Button>
      }
    >
      {props.description && <p class="muted small">{props.description}</p>}
      <Table
        rows={rows}
        rowKey={(s) => s['.name']}
        empty="None configured."
        onMove={props.sortable === false ? undefined : move}
        columns={[
          ...(props.named
            ? [{ key: '.name', label: props.named.label, render: (s: Section) => <code>{s['.name']}</code> }]
            : []),
          ...cols.map((f) => ({
            key: f.key,
            label: f.label,
            class: 'wrap-anywhere',
            render: (s: Section) => <span class="mono small">{cellText(f, s)}</span>,
          })),
          {
            key: '.actions',
            label: '',
            class: 'actions',
            render: (s: Section) => (
              <>
                <Button small onClick={() => setEditing(s)}>
                  Edit
                </Button>{' '}
                <AsyncButton
                  small
                  kind="danger"
                  onClick={() => attempt(() => uci.remove('dhcp', s['.name']), 'Removed (staged)')}
                >
                  Delete
                </AsyncButton>
              </>
            ),
          },
        ]}
      />
      {editing &&
        (Editor ? (
          <Editor s={editing === 'new' ? undefined : editing} onClose={close} />
        ) : (
          <SectionEditor
            type={props.type}
            title={props.title}
            s={editing === 'new' ? undefined : editing}
            fields={props.fields}
            named={props.named}
            taken={props.all.map((s) => s['.name'])}
            check={props.check}
            onClose={close}
          />
        ))}
    </Card>
  );
}

function SectionEditor(props: {
  type: string;
  title: string;
  s?: Section;
  fields: FieldSpec[];
  named?: Named;
  taken: string[];
  check?: (d: Draft) => string | undefined;
  onClose: () => void;
}) {
  const before = props.s ? options(props.s) : {};
  const d = useDraft(before);
  const [name, setName] = useState('');
  const errors = fieldErrors(props.fields, d);
  const nameError =
    props.named && !props.s
      ? !name
        ? 'Required'
        : (props.named.check(name) ?? (props.taken.includes(name) ? 'Name already exists' : undefined))
      : undefined;
  const crossError = props.check?.(d);
  return (
    <Modal
      title={props.s ? `Edit: ${props.title}` : `Add: ${props.title}`}
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={Object.keys(errors).length > 0 || !!nameError || !!crossError}
          save={async () => {
            const sec = props.s?.['.name'] ?? (await uci.add('dhcp', props.type, {}, props.named ? name : undefined));
            await uci.saveDiff('dhcp', sec, before, d.draft);
          }}
        />
      }
    >
      {props.named &&
        (props.s ? (
          <Field label={props.named.label}>{() => <code>{props.s?.['.name']}</code>}</Field>
        ) : (
          <Text label={props.named.label} value={name} onInput={setName} error={name !== '' && nameError} />
        ))}
      {props.fields.map((f) => (
        <FieldInput key={f.key} f={f} d={d} error={errors[f.key]} />
      ))}
      {crossError && (
        <div class="error-box" role="alert">
          {crossError}
        </div>
      )}
    </Modal>
  );
}
