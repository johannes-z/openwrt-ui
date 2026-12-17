import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import * as uci from '../../lib/uci';
import { options, type Section } from '../../lib/uci';
import { AsyncButton, Card, Tabs } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { fieldErrors, Fields, type FieldSpec } from './fields';

export interface FormTab {
  id: string;
  label: string;
  intro?: string;
  fields: FieldSpec[];
}

// Invalid values on hidden tabs must stay visible, so such tabs are marked and listed.
export function InstanceForm(props: { s: Section; tabs: FormTab[] }) {
  const before = options(props.s);
  const d = useDraft(before);
  const [tab, setTab] = useState(props.tabs[0]?.id ?? '');
  const current = props.tabs.find((t) => t.id === tab) ?? props.tabs[0];
  const bad = props.tabs.filter((t) => Object.keys(fieldErrors(t.fields, d)).length > 0);
  const dirty = JSON.stringify(d.draft) !== JSON.stringify(before);
  return (
    <>
      {props.tabs.length > 1 && (
        <Tabs
          tabs={props.tabs.map((t) => [t.id, bad.includes(t) ? `${t.label} (invalid)` : t.label])}
          value={current?.id ?? ''}
          onChange={setTab}
        />
      )}
      {bad.length > 0 && props.tabs.length > 1 && (
        <div class="error-box" role="alert">
          Fix the invalid values on: {bad.map((t) => t.label).join(', ')}
        </div>
      )}
      <Card
        actions={
          <AsyncButton
            kind="primary"
            disabled={!dirty || bad.length > 0}
            onClick={() => attempt(() => uci.saveDiff('dhcp', props.s['.name'], before, d.draft), 'Changes staged')}
          >
            Save
          </AsyncButton>
        }
      >
        {current?.intro && <p class="muted small">{current.intro}</p>}
        {current && <Fields fields={current.fields} d={d} />}
      </Card>
    </>
  );
}
