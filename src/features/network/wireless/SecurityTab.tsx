import type { useDraft } from '../../../lib/draft';
import { Button, Check, Select, Text } from '../../../ui/kit';
import { CertField } from './fields';
import type { Bound } from './form';
import { authChoices, type IfaceState } from './iface';
import { CIPHERS, joinEncryption } from './model';

const LEVELS: [string, string][] = [
  ['0', 'Disabled'],
  ['1', 'Optional'],
  ['2', 'Required'],
];

export function SecurityTab(props: {
  d: ReturnType<typeof useDraft>;
  b: Bound;
  st: IfaceState;
  errors: Record<string, string>;
  modes: [string, string][];
  devices: string[];
  canWrite: boolean;
  onQr: () => void;
}) {
  const { d, b, st, errors } = props;
  const key = d.str('key');
  const slot = /^[1-4]$/.test(key) ? key : '1';
  const mark = (dflt: string): [string, string][] => LEVELS.map(([k, l]) => [k, k === dflt ? `${l} (default)` : l]);
  const cert = (k: string, label: string) => (
    <CertField
      label={label}
      value={d.str(k)}
      onChange={(v) => d.set(k, v)}
      canWrite={props.canWrite}
      error={errors[k]}
    />
  );
  return (
    <>
      {st.show('encryption') ? (
        <Select
          label="Encryption"
          value={st.base}
          onChange={(v) => d.set('encryption', joinEncryption(v, st.cipher))}
          options={props.modes}
          error={errors.encryption}
        />
      ) : (
        <p class="muted">This mode does not use encryption.</p>
      )}
      {st.show('cipher') && (
        <Select
          label="Cipher"
          value={st.cipher}
          onChange={(v) => d.set('encryption', joinEncryption(st.base, v))}
          options={CIPHERS}
        />
      )}
      {st.base === 'none' && st.show('encryption') && (
        <div class="warnbox">Anyone nearby can join and read unencrypted traffic.</div>
      )}
      {st.show('ppsk') &&
        b.flag('ppsk', 'Enable Private PSK (PPSK)', {
          hint: 'A different pre-shared key per client MAC address, stored on the RADIUS server.',
        })}
      {st.show('key') && (
        <Text
          label="Key"
          password
          value={/^[1-4]$/.test(key) ? '' : key}
          onInput={(v) => d.set('key', v)}
          error={errors.key}
        />
      )}
      {st.show('wep_slot') && (
        <>
          <Select
            label="Used key slot"
            value={slot}
            onChange={(v) => d.set('key', v)}
            options={[1, 2, 3, 4].map((n): [string, string] => [String(n), `Key #${n}`])}
          />
          {[1, 2, 3, 4].map((n) => (
            <Text
              key={n}
              label={`Key #${n}`}
              password
              value={d.str(`key${n}`)}
              onInput={(v) => d.set(`key${n}`, v)}
              error={errors[`key${n}`]}
              hint={n === 1 ? '5 or 13 characters, or 10 or 26 hexadecimal digits.' : undefined}
            />
          ))}
        </>
      )}
      {st.show('encryption') && (
        <div class="field">
          <span />
          <div>
            <Button small onClick={props.onQr}>
              Show QR code
            </Button>
            <small>Lets phones join this network by scanning it.</small>
          </div>
        </div>
      )}

      {st.show('auth_server') && (
        <>
          <h3 class="form-section">RADIUS</h3>
          {b.text('auth_server', 'Authentication server')}
          {b.text('auth_port', 'Authentication port', { placeholder: '1812' })}
          {b.text('auth_secret', 'Authentication secret', { password: true })}
        </>
      )}
      {st.show('acct_server') && (
        <>
          {b.text('acct_server', 'Accounting server')}
          {b.text('acct_port', 'Accounting port', { placeholder: '1813' })}
          {b.text('acct_secret', 'Accounting secret', { password: true })}
          {b.list('radius_auth_req_attr', 'Access-Request attributes', {
            placeholder: '126:s:Operator',
            hint: 'Attributes to add or replace in each request: <attr_id>[:<syntax:value>], syntax s = string, d = integer, x = octet string.',
          })}
          {b.list('radius_acct_req_attr', 'Accounting-Request attributes', { placeholder: '77:x:74657374696e67' })}
        </>
      )}
      {st.show('auth_server') && (
        <>
          {b.select(
            'dynamic_vlan',
            'Dynamic VLAN assignment',
            [
              ['0', 'Disabled'],
              ['1', 'Optional'],
              ['2', 'Required'],
            ],
            { dflt: '0', hint: 'Required rejects clients when the RADIUS server provides no VLAN attributes.' },
          )}
          {b.flag('per_sta_vif', 'Per-client VLAN interface', { hint: 'Each client gets its own AP_VLAN interface.' })}
          {b.flag('vlan_naming', 'VLAN naming', {
            dflt: true,
            hint: 'Off: vlanXXX (e.g. vlan1). On: vlan_tagged_interface.XXX (e.g. eth0.1).',
          })}
          <datalist id="wifi-devices">
            {props.devices.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          {b.text('vlan_tagged_interface', 'VLAN tagged interface', {
            mono: true,
            list: 'wifi-devices',
            hint: 'E.g. eth0, eth1',
          })}
          {b.text('vlan_bridge', 'VLAN bridge naming scheme', { placeholder: 'br-vlan', mono: true })}
        </>
      )}
      {st.show('acct_server') && (
        <>
          {b.text('dae_client', 'DAE client', { hint: 'Dynamic Authorization Extension client.' })}
          {b.text('dae_port', 'DAE port', { placeholder: '3799' })}
          {b.text('dae_secret', 'DAE secret', { password: true })}
        </>
      )}
      {st.show('rsn_preauth') &&
        b.flag('rsn_preauth', 'RSN preauthentication', {
          hint: 'Lets WPA2/3-EAP clients pre-authenticate for roaming. Only works when the network is a bridge.',
        })}

      {st.show('eap_type') && (
        <>
          <h3 class="form-section">Enterprise client</h3>
          {b.select(
            'eap_type',
            'EAP method',
            [
              ['tls', 'TLS'],
              ['ttls', 'TTLS'],
              ['peap', 'PEAP'],
              ['fast', 'FAST'],
            ],
            { dflt: 'tls' },
          )}
          {b.flag('ca_cert_usesystem', 'Use system certificates', {
            hint: 'Validate the server certificate with the built-in CA bundle (package ca-bundle).',
          })}
          {errors.ca_cert_usesystem && <small class="err">{errors.ca_cert_usesystem}</small>}
          {st.show('ca_cert') && cert('ca_cert', 'CA certificate')}
          {b.text('subject_match', 'Certificate constraint (Subject)', { placeholder: '/CN=wifi.example.com' })}
          {b.list('altsubject_match', 'Certificate constraint (SAN)', { placeholder: 'DNS:wifi.example.com' })}
          {b.list('domain_match', 'Certificate constraint (Domain)')}
          {b.list('domain_suffix_match', 'Certificate constraint (Wildcard)')}
          {st.show('eap_tls') && (
            <>
              {cert('client_cert', 'Client certificate')}
              {cert('private_key', 'Private key')}
              {b.text('private_key_passwd', 'Password of private key', { password: true })}
            </>
          )}
          {st.show('auth') && (
            <Select
              label="Authentication"
              value={d.str('auth') || (authChoices(st.eapType)[0]?.[0] ?? '')}
              onChange={(v) => d.set('auth', v)}
              options={authChoices(st.eapType)}
              error={errors.auth}
            />
          )}
          {st.show('inner') && (
            <>
              {b.flag('ca_cert2_usesystem', 'Use system certificates for inner tunnel')}
              {errors.ca_cert2_usesystem && <small class="err">{errors.ca_cert2_usesystem}</small>}
              {st.show('ca_cert2') && cert('ca_cert2', 'Inner CA certificate')}
              {b.text('subject_match2', 'Inner certificate constraint (Subject)')}
              {b.list('altsubject_match2', 'Inner certificate constraint (SAN)')}
              {b.list('domain_match2', 'Inner certificate constraint (Domain)')}
              {b.list('domain_suffix_match2', 'Inner certificate constraint (Wildcard)')}
              {cert('client_cert2', 'Inner client certificate')}
              {cert('private_key2', 'Inner private key')}
              {b.text('private_key2_passwd', 'Password of inner private key', { password: true })}
            </>
          )}
          {b.text('identity', 'Identity')}
          {b.text('anonymous_identity', 'Anonymous identity')}
          {st.show('password') && b.text('password', 'Password', { password: true })}
        </>
      )}

      {(st.show('ieee80211w') || st.show('wpa_disable_eapol_key_retries') || st.show('eht_compat')) && (
        <h3 class="form-section">Protection</h3>
      )}
      {st.show('ieee80211w') && (
        <Select
          label="802.11w management frame protection"
          value={st.mfp}
          onChange={(v) => d.set('ieee80211w', v === st.mfpDefault ? '' : v)}
          options={mark(st.mfpDefault)}
          hint="Some wireless drivers do not fully support 802.11w, e.g. mwlwifi."
        />
      )}
      {st.show('mfp_timeouts') && (
        <>
          {b.text('ieee80211w_max_timeout', '802.11w maximum timeout', { placeholder: '1000' })}
          {b.text('ieee80211w_retry_timeout', '802.11w retry timeout', { placeholder: '201' })}
        </>
      )}
      {st.show('ocv') &&
        b.select(
          'ocv',
          'Operating channel validation',
          [
            ['0', 'Disabled'],
            ['1', 'Enabled'],
            ['2', 'Enabled (workaround mode)'],
          ],
          {
            dflt: '0',
            hint: 'Workaround mode lets a client that claims OCV support connect without sending OCI or negotiating PMF.',
          },
        )}
      {st.show('wpa_disable_eapol_key_retries') &&
        b.flag('wpa_disable_eapol_key_retries', 'Key reinstallation (KRACK) countermeasures', {
          hint: 'Disables EAPOL-Key retransmissions; may reduce robustness under heavy load.',
        })}
      {st.show('eht_compat') && (
        <>
          {b.flag('gcmp256', 'GCMP-256 pairwise cipher', {
            dflt: st.ehtCompatDefault,
            hint: 'Mandatory for Wi-Fi 7, but some clients fail to associate when it is offered.',
          })}
          {b.flag('sae_ext_key', 'SAE-EXT-KEY (SAE-GDH)', {
            dflt: st.ehtCompatDefault,
            hint: 'Mandatory for Wi-Fi 7, but some clients misbehave with it, in particular with 802.11r.',
          })}
        </>
      )}
      {st.show('transition_disable') && (
        <Check
          label="Transition disable"
          checked={!['', 'off', '0'].includes(d.arr('transition_disable')[0] ?? '')}
          onChange={(v) => d.set('transition_disable', v ? 'on' : '')}
          hint="Clients that connected once no longer downgrade to a weaker security mode for this SSID."
        />
      )}
      {st.show('wps_pushbutton') && b.flag('wps_pushbutton', 'Enable WPS push button (WPA/WPA2-PSK, WPA3-SAE)')}
    </>
  );
}
