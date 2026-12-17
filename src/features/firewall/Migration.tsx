import * as uci from '../../lib/uci';
import type { Section } from '../../lib/uci';
import { AsyncButton } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { legacySnat, snatToNat } from './model';

// LuCI refuses to edit the firewall until SNAT redirects are converted; here the pages stay usable meanwhile.
export function SnatMigration(props: { fw: Section[] }) {
  const legacy = legacySnat(props.fw);
  if (!legacy.length) return null;
  return (
    <div class="warnbox row">
      <span class="grow">
        {legacy.length} "redirect" section{legacy.length > 1 ? 's use' : ' uses'} the old target SNAT. Current firewall
        versions expect NAT rules instead; convert them so they show up and work under NAT rules.
      </span>
      <AsyncButton
        small
        kind="primary"
        onClick={() =>
          attempt(async () => {
            for (const s of legacy) {
              await uci.add('firewall', 'nat', snatToNat(s));
              await uci.remove('firewall', s['.name']);
            }
          }, 'Converted to NAT rules (staged)')
        }
      >
        Convert to NAT rules
      </AsyncButton>
    </div>
  );
}
