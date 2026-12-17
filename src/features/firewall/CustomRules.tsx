import { useState } from 'preact/hooks';
import { useData } from '../../lib/hooks';
import { call, readFile, writeFile } from '../../lib/rpc';
import { AsyncButton, Card, ErrorBox, Loading } from '../../ui/kit';
import { attempt } from '../../ui/toast';

const PATH = '/etc/firewall.user';

export const restartFirewall = () => call('rc', 'init', { name: 'firewall', action: 'restart' });

// firewall3 runs /etc/firewall.user after every restart; firewall4 ignores it, so this is offered on fw3 only.
export function CustomRules() {
  const file = useData(() => readFile(PATH));
  const [text, setText] = useState<string>();
  const value = text ?? file.data ?? '';
  return (
    <Card
      title="Custom rules (/etc/firewall.user)"
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={text === undefined}
          onClick={() =>
            attempt(async () => {
              await writeFile(PATH, `${value.trim().replace(/\r\n/g, '\n')}\n`);
              await restartFirewall();
              setText(undefined);
              file.reload();
            }, 'Custom rules saved, firewall restarted')
          }
        >
          Save and restart firewall
        </AsyncButton>
      }
    >
      <ErrorBox error={file.error} />
      {file.status === 'loading' ? (
        <Loading lines={6} />
      ) : (
        <textarea
          rows={14}
          class="mono"
          value={value}
          aria-label="Custom firewall rules"
          onInput={(e) => setText(e.currentTarget.value)}
          spellcheck={false}
        />
      )}
      <p class="muted small">
        Arbitrary iptables commands not covered by the firewall configuration. They run after each firewall restart,
        right after the default ruleset has been loaded.
      </p>
    </Card>
  );
}
