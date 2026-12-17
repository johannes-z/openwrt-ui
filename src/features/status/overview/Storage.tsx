import type { SystemInfo } from '../../../lib/device';
import { proc } from '../../../lib/device';
import { useData } from '../../../lib/hooks';
import { exec } from '../../../lib/rpc';
import { Card, ErrorBox, Loading } from '../../../ui/kit';
import { parseDf, parseMounts } from '../parse';
import { Usage } from './Usage';

// Covered by the root and temp rows from system info, or pseudo filesystems; same list as LuCI.
const SKIP = new Set(['/rom', '/tmp', '/dev', '/overlay', '/']);

export function Memory(props: { info?: SystemInfo }) {
  const mem = props.info?.memory;
  const swap = props.info?.swap;
  return (
    <Card title="Memory">
      {mem ? (
        <div class="stack" style={{ gap: '10px' }}>
          <Usage label="Total available" used={mem.available ?? mem.free + mem.buffered} total={mem.total} />
          <Usage label="Used" used={mem.total - mem.free} total={mem.total} />
          {mem.buffered > 0 && <Usage label="Buffered" used={mem.buffered} total={mem.total} />}
          {(mem.cached ?? 0) > 0 && <Usage label="Cached" used={mem.cached ?? 0} total={mem.total} />}
          {swap && swap.total > 0 && <Usage label="Swap free" used={swap.free} total={swap.total} />}
        </div>
      ) : (
        <Loading lines={4} />
      )}
    </Card>
  );
}

export function Storage(props: { info?: SystemInfo }) {
  const mounts = useData(
    async () => {
      const [df, raw] = await Promise.all([exec('/bin/df', ['-kP']), proc('/proc/mounts')]);
      if (df.code !== 0 && !df.stdout) throw new Error(df.stderr || 'df failed');
      const types = new Map(parseMounts(raw).map((m) => [m.mount, m]));
      return parseDf(df.stdout)
        .filter((d) => !SKIP.has(d.mount) && d.size > 0)
        .map((d) => ({ ...d, info: types.get(d.mount) }));
    },
    [],
    30000,
  );
  const { root, tmp } = props.info ?? {};
  return (
    <Card title="Storage">
      <ErrorBox error={mounts.error} />
      {props.info ? (
        <div class="stack" style={{ gap: '10px' }}>
          {root && <Usage label="Disk space" used={root.used * 1024} total={root.total * 1024} />}
          {tmp && <Usage label="Temp space" used={tmp.used * 1024} total={tmp.total * 1024} />}
          {(mounts.data ?? []).map((m) => (
            <Usage
              key={m.mount}
              label={m.device}
              detail={`(${m.mount}${m.info ? `, ${m.info.fstype}${m.info.options.includes('ro') ? ', read-only' : ''}` : ''})`}
              used={m.used}
              total={m.size}
            />
          ))}
        </div>
      ) : (
        <Loading lines={2} />
      )}
    </Card>
  );
}
