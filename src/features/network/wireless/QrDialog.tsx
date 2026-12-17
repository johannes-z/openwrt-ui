import { useState } from 'preact/hooks';
import { Button, Modal, Pre, Select } from '../../../ui/kit';
import { wifiQrText } from './model';
import { type Ecc, encodeQr } from './qr';

function QrCode(props: { text: string; ecc: Ecc }) {
  const m = encodeQr(props.text, props.ecc);
  const n = m.length + 8;
  const path = m.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4},${y + 4}h1v1h-1z` : ''))).join('');
  return (
    <svg class="qr" viewBox={`0 0 ${n} ${n}`} shape-rendering="crispEdges" role="img" aria-label="Wi-Fi QR code">
      <rect width={n} height={n} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

export function QrDialog(props: {
  ssid: string;
  encryption: string;
  password: string;
  hidden: boolean;
  onClose: () => void;
}) {
  const [ecc, setEcc] = useState<Ecc>('M');
  const text = wifiQrText(props.ssid, props.encryption, props.password, props.hidden);
  return (
    <Modal
      title="Wi-Fi QR code"
      onClose={props.onClose}
      footer={<Button onClick={props.onClose}>Back to settings</Button>}
    >
      <p class="muted">Scan this QR code with the client device. It reflects the unsaved values of this form.</p>
      <Select
        label="Error correction"
        value={ecc}
        onChange={(v) => setEcc(v === 'L' || v === 'Q' || v === 'H' ? v : 'M')}
        options={[
          ['L', 'Low'],
          ['M', 'Medium'],
          ['Q', 'Quartile'],
          ['H', 'High'],
        ]}
      />
      <QrCode text={text} ecc={ecc} />
      <Pre text={text} class="qr-text" />
    </Modal>
  );
}
