import { useEffect, useState } from 'react';
import { ApiClientError, redeemPassToken } from '../services/apiClient';
import type { OfflinePassRecord, RedeemResponse } from '../types/api';

interface StaffScannerViewProps {
  initialToken: string;
  savedPasses: OfflinePassRecord[];
  onRedeemed: (orderId: string, redeemedAt: string | null) => void;
}

export function StaffScannerView({
  initialToken,
  savedPasses,
  onRedeemed,
}: StaffScannerViewProps) {
  const [token, setToken] = useState(initialToken);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState<RedeemResponse | null>(null);
  const [errorState, setErrorState] = useState<{
    code: string;
    message: string;
    status: number;
  } | null>(null);

  useEffect(() => {
    if (initialToken) {
      setToken(initialToken);
      setSuccess(null);
      setErrorState(null);
    }
  }, [initialToken]);

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;

    setLoading(true);
    setSuccess(null);
    setErrorState(null);

    try {
      const result = await redeemPassToken(token.trim());
      setSuccess(result);
      onRedeemed(result.order.id, result.order.redeemedAt);
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorState({
          code: error.code,
          message: error.message,
          status: error.status,
        });
      } else {
        setErrorState({
          code: 'NETWORK_ERROR',
          message: 'No se pudo conectar con el backend para validar el pase.',
          status: 0,
        });
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="scanner-section">
      <div className="section-header">
        <div>
          <h2>🛡️ Escáner Staff (Puerta / Barra)</h2>
          <p className="muted">
            Operación atómica <code>PAID → REDEEMED</code> en PostgreSQL. El primer escaneo
            autoriza; cualquier segundo intento es bloqueado al instante con{' '}
            <code>409 ALREADY_REDEEMED</code>.
          </p>
        </div>
      </div>

      {savedPasses.length > 0 ? (
        <div className="quick-picks">
          <span className="muted">Cargar QR desde pases guardados:</span>
          <div className="quick-pick-list">
            {savedPasses.map((pass) => (
              <button
                key={pass.orderId}
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setToken(pass.redemptionToken);
                  setSuccess(null);
                  setErrorState(null);
                }}
              >
                {pass.orderType === 'TICKET' ? '🎟️' : '🍺'}{' '}
                {pass.orderId.slice(0, 8).toUpperCase()} ({pass.status})
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <form className="scanner-form" onSubmit={handleRedeem}>
        <label className="field">
          <span>Token QR firmado (CG1....)</span>
          <textarea
            rows={4}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Pega aquí el token QR escaneado o selecciona un pase arriba..."
            required
          />
        </label>
        <button type="submit" className="btn-primary" disabled={loading || !token.trim()}>
          {loading ? 'Validando atómicamente...' : 'Validar y Quemar QR'}
        </button>
      </form>

      {success ? (
        <div className="redeem-result redeem-ok">
          <h3>✅ ACCESO / ENTREGA AUTORIZADA (PAID → REDEEMED)</h3>
          <p>
            <strong>Titular:</strong> {success.order.customerName}
          </p>
          <p>
            <strong>Contenido:</strong> {success.verifiedClaims.itemsSummary}
          </p>
          <p>
            <strong>Redimido a las:</strong>{' '}
            {success.order.redeemedAt
              ? new Date(success.order.redeemedAt).toLocaleTimeString()
              : 'Ahora'}
          </p>
          <p className="muted">
            Vuelve a presionar «Validar y Quemar QR» para demostrar el bloqueo contra reutilización.
          </p>
        </div>
      ) : null}

      {errorState ? (
        <div className="redeem-result redeem-blocked">
          <h3>
            🚫 RECHAZADO ({errorState.status || 'ERR'} — {errorState.code})
          </h3>
          <p>{errorState.message}</p>
        </div>
      ) : null}
    </div>
  );
}
