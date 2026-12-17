import type { Bound } from './form';
import type { IfaceState } from './iface';

export function RoamingTab(props: { b: Bound; st: IfaceState; timezone: string }) {
  const { b, st } = props;
  const any = st.show('ieee80211r') || st.show('nasid') || st.show('ieee80211k') || st.show('wnm');
  if (!any)
    return (
      <p class="muted">
        Fast roaming (802.11r) needs an access point with WPA2/WPA3; 802.11k/v need a hostapd build with EAP support
        (e.g. wpad-mbedtls).
      </p>
    );
  return (
    <>
      {st.show('ieee80211r') &&
        b.flag('ieee80211r', '802.11r Fast Transition', {
          hint: 'Fast roaming among access points of the same mobility domain.',
        })}
      {st.show('nasid') &&
        b.text('nasid', 'NAS ID', { hint: 'RADIUS NAS ID and 802.11r R0KH-ID. Not needed with normal WPA(2)-PSK.' })}
      {st.show('ft') && (
        <>
          {b.text('mobility_domain', 'Mobility domain', {
            mono: true,
            placeholder: 'derived from SSID',
            hint: '4 hexadecimal digits; must match on all access points of this network.',
          })}
          {b.text('reassociation_deadline', 'Reassociation deadline', {
            placeholder: '20000',
            hint: 'Time units (1.024 ms), 1000 to 65535.',
          })}
          {b.select(
            'ft_over_ds',
            'FT protocol',
            [
              ['0', 'FT over the Air'],
              ['1', 'FT over DS'],
            ],
            { dflt: '0' },
          )}
          {st.show('ft_psk_generate_local') &&
            b.flag('ft_psk_generate_local', 'Generate PMK locally', {
              dflt: true,
              hint: 'With a PSK the PMK can be generated locally; the R0/R1 key options below then do not apply.',
            })}
          {b.text('r0_key_lifetime', 'R0 key lifetime (minutes)', { placeholder: '10000' })}
          {b.text('r1_key_holder', 'R1 key holder', {
            mono: true,
            placeholder: 'derived from mobility domain and PSK',
            hint: '6-octet identifier as hex string, no colons.',
          })}
          {b.flag('pmk_r1_push', 'PMK R1 push')}
          {b.list('r0kh', 'External R0 key holders', {
            placeholder: '02:00:00:00:00:01,ap1.example,<64 hex digits>',
            hint: 'MAC address,NAS identifier,256-bit key as hex string.',
          })}
          {b.list('r1kh', 'External R1 key holders', {
            placeholder: '02:00:00:00:00:01,02:00:00:00:00:01,<64 hex digits>',
            hint: 'MAC address,R1KH-ID as MAC address,256-bit key as hex string.',
          })}
        </>
      )}
      {st.show('ieee80211k') &&
        b.flag('ieee80211k', '802.11k radio resource measurement', {
          hint: 'Sends beacons to assist roaming. Not all clients support this.',
        })}
      {st.show('rrm') && (
        <>
          {b.flag('rrm_neighbor_report', 'Neighbour report', { dflt: true })}
          {b.flag('rrm_beacon_report', 'Beacon report', { dflt: true })}
        </>
      )}
      {st.show('wnm') && (
        <>
          {b.select(
            'time_advertisement',
            'Time advertisement',
            [
              ['0', 'Disabled'],
              ['2', 'Enabled'],
            ],
            { dflt: '0', hint: '802.11v: time advertisement in management frames.' },
          )}
          {props.timezone && (
            <datalist id="wifi-tz">
              <option value={props.timezone} />
            </datalist>
          )}
          {b.text('time_zone', 'Time zone', {
            list: 'wifi-tz',
            hint: '802.11v: local time zone advertisement in management frames.',
          })}
          {b.flag('wnm_sleep_mode', 'WNM sleep mode', { hint: '802.11v: extended sleep mode for clients.' })}
          {b.flag('wnm_sleep_mode_no_keys', 'WNM sleep mode fixes', { hint: 'Prevents key reinstallation attacks.' })}
          {b.flag('bss_transition', 'BSS transition', { hint: '802.11v: lets the access point steer clients.' })}
          {b.flag('proxy_arp', 'Proxy ARP', { hint: '802.11v: clients can stay in power save for longer.' })}
        </>
      )}
    </>
  );
}
