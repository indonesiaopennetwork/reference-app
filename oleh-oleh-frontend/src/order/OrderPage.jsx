import QrBuyer from './QrBuyer.jsx';
import { I18nProvider } from './i18n.jsx';

// Oleh-oleh's checkout page, <app>/order?packet_id=…&scan_id=…, in English
// or Bahasa Indonesia. Public: no access key, no login.
export default function OrderPage() {
  return (
    <I18nProvider>
      <QrBuyer />
    </I18nProvider>
  );
}
