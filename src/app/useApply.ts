import { useState } from 'preact/hooks';
import * as uci from '../lib/uci';
import { attempt, notify } from '../ui/toast';

export function useApply(onApplied?: () => void) {
  const [applying, setApplying] = useState(false);
  const apply = async (rollback: boolean) => {
    setApplying(true);
    const r = await attempt(() => uci.apply(rollback));
    setApplying(false);
    if (!r) return;
    if (r.ok) {
      notify.ok('Configuration applied');
      onApplied?.();
    } else notify.error(r.reason);
  };
  return { applying, apply };
}
