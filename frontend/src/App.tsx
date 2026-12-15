import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { AuthGate } from './components/AuthGate';
import { CatalogView } from './components/CatalogView';
import { ClubAdminView } from './components/ClubAdminView';
import { OfflinePassesView } from './components/OfflinePassesView';
import { PaymentModal } from './components/PaymentModal';
import { StaffScannerView } from './components/StaffScannerView';
import {
  ApiClientError,
  createOrderWithIdempotency,
  fetchCatalogCacheFirst,
  fetchCurrentSession,
  updateClubProfile,
} from './services/apiClient';
import { clearAuthSession, loadAuthSession } from './services/authStorage';
import {
  generateIdempotencyKey,
  loadOfflinePasses,
  markOfflinePassRedeemed,
  saveOfflinePassFromOrder,
} from './services/offlineStorage';
import type {
  AuthSession,
  CatalogResponse,
  ClubProfile,
  OfflinePassRecord,
  OrderDTO,
  OrderType,
} from './types/api';

type AppMode = 'storefront' | 'admin' | 'staff';
type StorefrontTab = 'tickets' | 'concessions' | 'souvenirs' | 'passes';

interface LastCheckoutRequest {
  idempotencyKey: string;
  orderType: OrderType;
  customerName: string;
  items: Array<{ catalogItemId: string; quantity: number }>;
}

const FALLBACK_CLUB: ClubProfile = {
  id: 'club-metropolitano',
  clubName: 'Club Atlético Metropolitano',
  shortName: 'Metropolitano',
  stadiumName: 'Estadio Metropolitano',
  city: 'Ciudad de México',
  eventName: 'Taquilla Oficial, Barra Express y Tienda del Club',
  eventDate: 'Día de partido',
  emblem: 'CG',
  primaryColor: '#0f766e',
  accentColor: '#10b981',
  tagline: 'Plataforma de ventas en estadio con CoDi vía Pey (0% comisión)',
};

export function App() {
  const [appMode, setAppMode] = useState<AppMode>('storefront');
  const [storeTab, setStoreTab] = useState<StorefrontTab>('tickets');
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [catalogSource, setCatalogSource] = useState<string>('cargando...');
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [switchingClub, setSwitchingClub] = useState(false);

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
  const [authSession, setAuthSession] = useState<AuthSession | null>(() =>
    loadAuthSession()
  );

  const isAdminAuthenticated = authSession?.user.role === 'ADMIN';
  const isStaffAuthenticated =
    authSession?.user.role === 'STAFF' || authSession?.user.role === 'ADMIN';

  const handleLogout = useCallback(() => {
    clearAuthSession();
    setAuthSession(null);
  }, []);

  useEffect(() => {
    const onExpired = () => {
      clearAuthSession();
      setAuthSession(null);
    };
    window.addEventListener('codigol:auth-expired', onExpired);
    return () => {
      window.removeEventListener('codigol:auth-expired', onExpired);
    };
  }, []);

  useEffect(() => {
    if (!authSession || !isOnline) return;
    void fetchCurrentSession().catch(() => {
      // Si el token expiró o fue rechazado, apiClient emite codigol:auth-expired
    });
  }, [authSession?.token, isOnline]);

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

  const loadCatalog = useCallback(async (forceNetwork = false) => {
    setCatalogError(null);
    try {
      const result = await fetchCatalogCacheFirst(forceNetwork);
      setCatalog(result.catalog);
      const sourceLabel =
        result.source === 'offline-cache'
          ? 'Caché Local (Offline)'
          : result.source === 'etag-cache'
            ? `ETag 304 · Redis (${result.redisCacheHeader ?? 'HIT'})`
            : `API · Redis (${result.redisCacheHeader ?? 'LIVE'})`;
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

  const activeClub = catalog?.club ?? FALLBACK_CLUB;

  const handleQuickClubSwitch = async (presetId: string) => {
    if (!presetId) return;
    setSwitchingClub(true);
    try {
      const updated = await updateClubProfile({ presetId });
      setCatalog(updated);
      setCatalogSource('Actualizado (Club)');
      setIdempotencyKey(generateIdempotencyKey());
    } catch {
      // Si está offline, conservamos catálogo actual
    } finally {
      setSwitchingClub(false);
    }
  };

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
        if (error.code === 'INSUFFICIENT_STOCK') {
          void loadCatalog(true);
        }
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

  const handleOrderUpdated = useCallback(
    (updated: OrderDTO) => {
      setActiveOrder(updated);
      if (updated.status === 'PAID' && updated.redemptionToken) {
        setPasses(saveOfflinePassFromOrder(updated));
        void loadCatalog(true);
      }
    },
    [loadCatalog]
  );

  const handleCloseModal = () => {
    if (activeOrder && activeOrder.status !== 'PENDING_PAYMENT') {
      setIdempotencyKey(generateIdempotencyKey());
    }
    setActiveOrder(null);
    setReplayedFromRedis(false);
  };

  const themeVars = {
    '--club-primary': activeClub.primaryColor,
    '--club-accent': activeClub.accentColor,
  } as CSSProperties;

  return (
    <div className="app-shell" style={themeVars}>
      <div className="app-container">
        <header className="workspace-bar">
          <div className="platform-brand">
            <span className="club-emblem" aria-hidden="true">
              {activeClub.emblem}
            </span>
            <div>
              <div className="platform-title-row">
                <span className="platform-name">CoDi Gol</span>
                <span className="platform-chip">Clubes & Estadios</span>
              </div>
              {isAdminAuthenticated && catalog && catalog.presets.length > 0 ? (
                <select
                  className="club-switcher-select"
                  aria-label="Cambiar club o estadio activo"
                  value={
                    catalog.presets.some((p) => p.id === activeClub.id)
                      ? activeClub.id
                      : catalog.presets[0].id
                  }
                  disabled={switchingClub || !isOnline}
                  onChange={(e) => void handleQuickClubSwitch(e.target.value)}
                >
                  {catalog.presets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.clubName} · {preset.stadiumName}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="muted" style={{ fontSize: '0.8rem' }}>
                  {activeClub.clubName} · {activeClub.stadiumName}
                </div>
              )}
            </div>
          </div>

          <nav className="mode-switcher" aria-label="Modo de la plataforma">
            <button
              type="button"
              className={`mode-btn ${appMode === 'storefront' ? 'active' : ''}`}
              onClick={() => setAppMode('storefront')}
            >
              🏟️ Tienda Aficionado
            </button>
            <button
              type="button"
              className={`mode-btn ${appMode === 'admin' ? 'active' : ''}`}
              onClick={() => setAppMode('admin')}
            >
              ⚙️ Panel del Club
            </button>
            <button
              type="button"
              className={`mode-btn ${appMode === 'staff' ? 'active' : ''}`}
              onClick={() => setAppMode('staff')}
            >
              🛡️ Escáner Staff
            </button>
          </nav>

          <div className="topbar-meta">
            {authSession ? (
              <div className="session-pill" title={`Operador: ${authSession.user.name}`}>
                <span>
                  {authSession.user.role === 'ADMIN' ? '👑 Admin' : '🛡️ Staff'}
                </span>
                <button
                  type="button"
                  className="session-logout-btn"
                  onClick={handleLogout}
                >
                  Salir
                </button>
              </div>
            ) : null}
            <span className="cache-pill" title="Origen del catálogo Cache-First">
              ⚡ {catalogSource}
            </span>
            <span className={`connectivity-pill ${isOnline ? 'online' : 'offline'}`}>
              {isOnline ? '🟢 Online' : '✈️ Offline'}
            </span>
          </div>
        </header>

        <main className="main-content">
          {checkoutError ? (
            <div className="alert-error" style={{ marginBottom: '1rem' }}>
              <strong>Error en checkout:</strong> {checkoutError}
            </div>
          ) : null}

          {appMode === 'storefront' && (
            <>
              <section className="stadium-hero" aria-label="Información del club y estadio">
                <div className="hero-top">
                  <div className="hero-identity">
                    <span className="club-emblem club-emblem-lg" aria-hidden="true">
                      {activeClub.emblem}
                    </span>
                    <div>
                      <p className="hero-kicker">
                        {activeClub.stadiumName} · {activeClub.city}
                      </p>
                      <h1>{activeClub.clubName}</h1>
                      <p className="hero-event">
                        {activeClub.eventName} · {activeClub.eventDate}
                      </p>
                      <p className="hero-tagline">{activeClub.tagline}</p>
                    </div>
                  </div>
                </div>

                <div className="hero-pills">
                  <span className="hero-pill">⚡ 0% comisión con CoDi vía Pey</span>
                  <span className="hero-pill">🎟️ Entradas · 🍺 Barra · 🧣 Souvenirs</span>
                  <span className="hero-pill">✈️ Pases QR listos sin internet</span>
                </div>
              </section>

              <nav className="tabs" aria-label="Canales de venta del estadio">
                <button
                  type="button"
                  className={`tab ${storeTab === 'tickets' ? 'active' : ''}`}
                  onClick={() => setStoreTab('tickets')}
                >
                  🎟️ Entradas
                  {catalog ? (
                    <span className="tab-count">{catalog.tickets.length}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className={`tab ${storeTab === 'concessions' ? 'active' : ''}`}
                  onClick={() => setStoreTab('concessions')}
                >
                  🍺 Alimentos y Bebidas
                  {catalog ? (
                    <span className="tab-count">{catalog.concessions.length}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className={`tab ${storeTab === 'souvenirs' ? 'active' : ''}`}
                  onClick={() => setStoreTab('souvenirs')}
                >
                  🧣 Souvenirs
                  {catalog ? (
                    <span className="tab-count">{catalog.souvenirs.length}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className={`tab ${storeTab === 'passes' ? 'active' : ''}`}
                  onClick={() => setStoreTab('passes')}
                >
                  📱 Mis Pases
                  <span className="tab-count">{passes.length}</span>
                </button>
              </nav>

              {(storeTab === 'tickets' ||
                storeTab === 'concessions' ||
                storeTab === 'souvenirs') && (
                <>
                  {catalogError && !catalog ? (
                    <div className="empty-state">
                      <p>{catalogError}</p>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => void loadCatalog(true)}
                      >
                        Reintentar carga de catálogo
                      </button>
                    </div>
                  ) : catalog ? (
                    <CatalogView
                      section={
                        storeTab === 'tickets'
                          ? 'TICKET'
                          : storeTab === 'souvenirs'
                            ? 'SOUVENIR'
                            : 'FOOD_DRINK'
                      }
                      club={activeClub}
                      items={
                        storeTab === 'tickets'
                          ? catalog.tickets
                          : storeTab === 'souvenirs'
                            ? catalog.souvenirs
                            : catalog.concessions
                      }
                      activeIdempotencyKey={idempotencyKey}
                      submitting={submitting}
                      onRotateIdempotencyKey={() =>
                        setIdempotencyKey(generateIdempotencyKey())
                      }
                      onCheckout={(payload) =>
                        void handleCheckout(
                          storeTab === 'tickets' ? 'TICKET' : 'CONCESSION',
                          payload
                        )
                      }
                    />
                  ) : (
                    <div className="empty-state">Cargando tienda del club...</div>
                  )}
                </>
              )}

              {storeTab === 'passes' && (
                <OfflinePassesView
                  club={activeClub}
                  passes={passes}
                  isOnline={isOnline}
                  onSendToScanner={(token) => {
                    setScannerToken(token);
                    setAppMode('staff');
                  }}
                />
              )}
            </>
          )}

          {appMode === 'admin' && (
            <>
              {!isAdminAuthenticated ? (
                <AuthGate
                  requiredRole="ADMIN"
                  currentSession={authSession}
                  club={activeClub}
                  onAuthenticated={(session) => setAuthSession(session)}
                  onBackToStorefront={() => setAppMode('storefront')}
                />
              ) : catalog ? (
                <ClubAdminView
                  catalog={catalog}
                  onCatalogUpdated={(updated) => {
                    setCatalog(updated);
                    setCatalogSource('Actualizado (Admin)');
                  }}
                  onOpenStorefront={(section) => {
                    if (section) setStoreTab(section);
                    setAppMode('storefront');
                  }}
                />
              ) : (
                <div className="empty-state">
                  <p>Cargando panel de administración del club...</p>
                  {catalogError ? (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => void loadCatalog(true)}
                    >
                      Reintentar conexión
                    </button>
                  ) : null}
                </div>
              )}
            </>
          )}

          {appMode === 'staff' && (
            <>
              {!isStaffAuthenticated ? (
                <AuthGate
                  requiredRole="STAFF"
                  currentSession={authSession}
                  club={activeClub}
                  onAuthenticated={(session) => setAuthSession(session)}
                  onBackToStorefront={() => setAppMode('storefront')}
                />
              ) : (
                <StaffScannerView
                  club={activeClub}
                  initialToken={scannerToken}
                  savedPasses={passes}
                  onRedeemed={(orderId, redeemedAt) => {
                    setPasses(markOfflinePassRedeemed(orderId, redeemedAt));
                  }}
                />
              )}
            </>
          )}
        </main>

        {activeOrder ? (
          <PaymentModal
            order={activeOrder}
            club={activeClub}
            replayedFromRedis={replayedFromRedis}
            onOrderUpdated={handleOrderUpdated}
            onRetrySameKey={handleRetrySameKey}
            onOpenPasses={() => {
              handleCloseModal();
              setAppMode('storefront');
              setStoreTab('passes');
            }}
            onClose={handleCloseModal}
          />
        ) : null}
      </div>
    </div>
  );
}

export default App;
