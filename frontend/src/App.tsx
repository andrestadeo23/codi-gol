import { useCallback, useEffect, useState } from 'react';
import { CatalogView } from './components/CatalogView';
import { OfflinePassesView } from './components/OfflinePassesView';
import { PaymentModal } from './components/PaymentModal';
import { StaffScannerView } from './components/StaffScannerView';
import {
  ApiClientError,
  createOrderWithIdempotency,
  fetchCatalogCacheFirst,
} from './services/apiClient';
import {
  generateIdempotencyKey,
  loadOfflinePasses,
  markOfflinePassRedeemed,
  saveOfflinePassFromOrder,
} from './services/offlineStorage';
import type {
  CatalogResponse,
  OfflinePassRecord,
  OrderDTO,
  OrderType,
} from './types/api';

type ActiveTab = 'tickets' | 'concessions' | 'passes' | 'staff';

interface LastCheckoutRequest {
  idempotencyKey: string;
  orderType: OrderType;
  customerName: string;
  items: Array<{ catalogItemId: string; quantity: number }>;
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('tickets');
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [catalogSource, setCatalogSource] = useState<string>('cargando...');
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    generateIdempotencyKey()
  );
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const [activeOrder, setActiveOrder] = useState<OrderDTO | null>(null);
  const [replayedFromRedis, setReplayedFromRedis] = useState(false);
  const [lastCheckoutReq, setLastCheckoutReq] =
    useState<LastCheckoutRequest | null>(null);

  const [passes, setPasses] = useState<OfflinePassRecord[]>(() =>
    loadOfflinePasses()
  );
  const [scannerToken, setScannerToken] = useState('');

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const loadCatalog = useCallback(async () => {
    setCatalogError(null);
    try {
      const result = await fetchCatalogCacheFirst();
      setCatalog(result.catalog);
      const sourceLabel =
        result.source === 'offline-cache'
          ? 'Caché Local (Offline)'
          : result.source === 'etag-cache'
            ? `ETag 304 + Redis (${result.redisCacheHeader ?? 'HIT'})`
            : `API + Redis (${result.redisCacheHeader ?? 'LIVE'})`;
      setCatalogSource(sourceLabel);
    } catch (error) {
      setCatalogError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar el catálogo. Verifica que el backend esté activo.'
      );
      setCatalogSource('sin conexión');
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const handleCheckout = async (
    orderType: OrderType,
    payload: {
      customerName: string;
      items: Array<{ catalogItemId: string; quantity: number }>;
    }
  ) => {
    setSubmitting(true);
    setCheckoutError(null);

    const requestData: LastCheckoutRequest = {
      idempotencyKey,
      orderType,
      customerName: payload.customerName,
      items: payload.items,
    };
    setLastCheckoutReq(requestData);

    try {
      const res = await createOrderWithIdempotency(requestData);
      setActiveOrder(res.order);
      setReplayedFromRedis(res.replayedFromRedis);
      if (res.order.status === 'PAID' && res.order.redemptionToken) {
        setPasses(saveOfflinePassFromOrder(res.order));
      }
    } catch (error) {
      if (error instanceof ApiClientError) {
        setCheckoutError(`[${error.code}] ${error.message}`);
      } else {
        setCheckoutError(
          'No se pudo crear la orden. La Idempotency-Key se conservó para reintentar sin duplicar cobros.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetrySameKey = async () => {
    if (!lastCheckoutReq) return;
    const res = await createOrderWithIdempotency(lastCheckoutReq);
    setActiveOrder(res.order);
    setReplayedFromRedis(res.replayedFromRedis);
  };

  const handleOrderUpdated = useCallback((updated: OrderDTO) => {
    setActiveOrder(updated);
    if (updated.status === 'PAID' && updated.redemptionToken) {
      setPasses(saveOfflinePassFromOrder(updated));
    }
  }, []);

  const handleCloseModal = () => {
    if (activeOrder && activeOrder.status !== 'PENDING_PAYMENT') {
      setIdempotencyKey(generateIdempotencyKey());
    }
    setActiveOrder(null);
    setReplayedFromRedis(false);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-logo" aria-hidden="true">
            ⚽
          </span>
          <div>
            <h1>CoDi Gol</h1>
            <p className="brand-sub">
              {catalog?.eventName ?? 'Boletos Digitales & Barra Express con CoDi vía Pey'}
            </p>
          </div>
        </div>

        <div className="topbar-meta">
          <span className="cache-pill" title="Origen del catálogo Cache-First">
            ⚡ Catálogo: {catalogSource}
          </span>
          <span className={`connectivity-pill ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? '🟢 Online' : '✈️ Offline'}
          </span>
        </div>
      </header>

      <nav className="tabs" aria-label="Secciones de CoDi Gol">
        <button
          type="button"
          className={`tab ${activeTab === 'tickets' ? 'active' : ''}`}
          onClick={() => setActiveTab('tickets')}
        >
          🎟️ Boletos
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'concessions' ? 'active' : ''}`}
          onClick={() => setActiveTab('concessions')}
        >
          🍺 Barra Express
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'passes' ? 'active' : ''}`}
          onClick={() => setActiveTab('passes')}
        >
          📱 Mis Pases ({passes.length})
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'staff' ? 'active' : ''}`}
          onClick={() => setActiveTab('staff')}
        >
          🛡️ Escáner Staff
        </button>
      </nav>

      <main className="main-content">
        {checkoutError ? (
          <div className="alert-error">
            <strong>Error en checkout:</strong> {checkoutError}
          </div>
        ) : null}

        {(activeTab === 'tickets' || activeTab === 'concessions') && (
          <>
            {catalogError && !catalog ? (
              <div className="empty-state">
                <p>{catalogError}</p>
                <button type="button" className="btn-primary" onClick={() => void loadCatalog()}>
                  Reintentar carga de catálogo
                </button>
              </div>
            ) : catalog ? (
              <CatalogView
                orderType={activeTab === 'tickets' ? 'TICKET' : 'CONCESSION'}
                items={
                  activeTab === 'tickets' ? catalog.tickets : catalog.concessions
                }
                activeIdempotencyKey={idempotencyKey}
                submitting={submitting}
                onRotateIdempotencyKey={() =>
                  setIdempotencyKey(generateIdempotencyKey())
                }
                onCheckout={(payload) =>
                  void handleCheckout(
                    activeTab === 'tickets' ? 'TICKET' : 'CONCESSION',
                    payload
                  )
                }
              />
            ) : (
              <div className="empty-state">Cargando catálogo del estadio...</div>
            )}
          </>
        )}

        {activeTab === 'passes' && (
          <OfflinePassesView
            passes={passes}
            isOnline={isOnline}
            onSendToScanner={(token) => {
              setScannerToken(token);
              setActiveTab('staff');
            }}
          />
        )}

        {activeTab === 'staff' && (
          <StaffScannerView
            initialToken={scannerToken}
            savedPasses={passes}
            onRedeemed={(orderId, redeemedAt) => {
              setPasses(markOfflinePassRedeemed(orderId, redeemedAt));
            }}
          />
        )}
      </main>

      {activeOrder ? (
        <PaymentModal
          order={activeOrder}
          replayedFromRedis={replayedFromRedis}
          onOrderUpdated={handleOrderUpdated}
          onRetrySameKey={handleRetrySameKey}
          onOpenPasses={() => {
            handleCloseModal();
            setActiveTab('passes');
          }}
          onClose={handleCloseModal}
        />
      ) : null}
    </div>
  );
}

export default App;
