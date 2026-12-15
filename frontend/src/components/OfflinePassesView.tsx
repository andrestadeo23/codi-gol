import type { OfflinePassRecord } from '../types/api';
import { QrCodeImage } from './QrCodeImage';

interface OfflinePassesViewProps {
  passes: OfflinePassRecord[];
  isOnline: boolean;
  onSendToScanner: (token: string) => void;
}

export function OfflinePassesView({
  passes,
  isOnline,
  onSendToScanner,
}: OfflinePassesViewProps) {
  return (
    <div className="passes-section">
      <div className="section-header">
        <div>
          <h2>📱 Mis Pases Digitales (Offline-Ready)</h2>
          <p className="muted">
            Tus tokens QR firmados (HMAC-SHA256) viven en el almacenamiento local del dispositivo.
            Activa modo avión y seguirán listos para puerta o barra.
          </p>
        </div>
        <span className={`connectivity-pill ${isOnline ? 'online' : 'offline'}`}>
          {isOnline ? '🟢 En línea' : '✈️ Modo Offline (caché local activa)'}
        </span>
      </div>

      {passes.length === 0 ? (
        <div className="empty-state">
          <p>Aún no tienes pases pagados guardados en este dispositivo.</p>
          <p className="muted">
            Compra un boleto o un combo de barra y aprueba el pago con el simulador de Pey para
            generar tu pase QR offline.
          </p>
        </div>
      ) : (
        <div className="passes-grid">
          {passes.map((pass) => (
            <article key={pass.orderId} className="pass-card">
              <div className="pass-card-header">
                <span className="category-pill">
                  {pass.orderType === 'TICKET' ? '🎟️ BOLETO' : '🍺 BARRA EXPRESS'}
                </span>
                <span className={`status-badge status-${pass.status.toLowerCase()}`}>
                  {pass.status}
                </span>
              </div>

              <h3>{pass.customerName}</h3>
              <ul className="pass-items">
                {pass.items.map((item) => (
                  <li key={item.catalogItemId}>
                    {item.quantity}x {item.name}
                  </li>
                ))}
              </ul>

              <QrCodeImage
                value={pass.redemptionToken}
                size={190}
                label={`Orden ${pass.orderId.slice(0, 8).toUpperCase()}`}
              />

              <div className="pass-footer">
                <strong>${pass.totalAmount.toFixed(2)} MXN</strong>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => onSendToScanner(pass.redemptionToken)}
                >
                  Probar en Escáner Staff →
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
