import { call } from '../../lib/rpc';
import { Page } from '../../ui/kit';
import { FileEditor } from './FileEditor';

const FIELD = /^(\*|\d+(-\d+)?(,\d+(-\d+)?)*)(\/\d+)?$/;
const MACRO = /^@(reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)$/;

function validate(text: string): string | undefined {
  const lines = text
    .split('\n')
    .map((l, i) => [l.trim(), i + 1] as const)
    .filter(([l]) => l && !l.startsWith('#'));
  for (const [l, n] of lines) {
    const parts = l.split(/\s+/);
    if (MACRO.test(parts[0] ?? '')) {
      if (parts.length < 2) return `Line ${n}: missing command`;
      continue;
    }
    if (parts.length < 6) return `Line ${n}: expected 5 time fields and a command`;
    const bad = parts.slice(0, 5).find((f) => !FIELD.test(f));
    if (bad) return `Line ${n}: invalid time field “${bad}”`;
  }
  return undefined;
}

export function Cron() {
  return (
    <Page title="Scheduled tasks">
      <FileEditor
        path="/etc/crontabs/root"
        title="Crontab (root)"
        hint="Format: minute hour day month weekday command, e.g. “0 4 * * 1 /sbin/reboot” reboots every Monday at 04:00. Cron restarts on save."
        validate={validate}
        afterSave={() => call('rc', 'init', { name: 'cron', action: 'restart' })}
      />
    </Page>
  );
}
