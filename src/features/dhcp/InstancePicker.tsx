import { useState } from 'preact/hooks';
import { setRouteParam, useRoute } from '../../lib/hooks';
import * as uci from '../../lib/uci';
import type { Section } from '../../lib/uci';
import { AsyncButton, Button, Modal, SaveFooter, Text } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { instanceLabel, instances } from './daemons';
import { uciName } from './validate';

// The dnsmasq instance a page edits, kept in the URL (?instance=name) so each page and link can pick its own.
export function useInstance(dhcp: Section[]) {
  const all = instances(dhcp);
  const want = useRoute().params.get('instance');
  return { all, current: all.find((s) => s['.name'] === want) ?? all[0] };
}

export function InstancePicker(props: { dhcp: Section[]; all: Section[]; current?: Section }) {
  const [adding, setAdding] = useState(false);
  const { all, current } = props;
  const remove = () => {
    if (!current || !confirm(`Remove ${instanceLabel(current, all).toLowerCase()} and all its settings?`))
      return Promise.resolve();
    return attempt(async () => {
      await uci.remove('dhcp', current['.name']);
      setRouteParam('instance', '');
    }, 'Instance removed (staged)');
  };
  return (
    <>
      {all.length > 1 && (
        <select
          style={{ width: 'auto' }}
          aria-label="dnsmasq instance"
          value={current?.['.name']}
          onChange={(e) => setRouteParam('instance', e.currentTarget.value)}
        >
          {all.map((s) => (
            <option key={s['.name']} value={s['.name']}>
              {instanceLabel(s, all)}
            </option>
          ))}
        </select>
      )}
      <Button onClick={() => setAdding(true)}>Add instance</Button>
      {all.length > 1 && (
        <AsyncButton kind="danger" onClick={remove}>
          Remove instance
        </AsyncButton>
      )}
      {adding && <AddInstance dhcp={props.dhcp} onClose={() => setAdding(false)} />}
    </>
  );
}

function AddInstance(props: { dhcp: Section[]; onClose: () => void }) {
  const [name, setName] = useState('');
  const error =
    uciName(name) ?? (props.dhcp.some((s) => s['.name'] === name) ? 'A section with this name exists' : undefined);
  return (
    <Modal
      title="Add dnsmasq instance"
      onClose={props.onClose}
      footer={
        <SaveFooter
          onClose={props.onClose}
          invalid={!!error}
          done="Instance added (staged)"
          save={async () => {
            await uci.add('dhcp', 'dnsmasq', {}, name);
            setRouteParam('instance', name);
          }}
        />
      }
    >
      <p class="muted">
        Each instance is a separate dnsmasq process. Give it its own listen interfaces (Devices &amp; ports) so it does
        not collide with the other instances on port 53.
      </p>
      <Text label="Instance name" value={name} onInput={setName} error={name !== '' && error} placeholder="guest" />
    </Modal>
  );
}
