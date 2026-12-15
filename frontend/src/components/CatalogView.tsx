import { useMemo, useState } from 'react';
import type { CatalogItem, OrderType } from '../types/api';

interface CatalogViewProps {
  orderType: OrderType;
  items: CatalogItem[];
  activeIdempotencyKey: string;
  submitting: boolean;
  onRotateIdempotencyKey: () => void;
  onCheckout: (input: {
    customerName: string;
    items: Array<{ catalogItemId: string; quantity: number }>;
  }) => void;
}

export function CatalogView({
  orderType,
  items,
  activeIdempotencyKey,
  submitting,
  onRotateIdempotencyKey,
  onCheckout,
}: CatalogViewProps) {
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [customerName, setCustomerName] = useState('Aficionado CoDi Gol');

  const updateQty = (id: string, delta: number) => {
    setQuantities((prev) => {
      const next = Math.max(0, Math.min(10, (prev[id] ?? 0) + delta));
      const copy = { ...prev };
      if (next === 0) {
        delete copy[id];
      } else {
        copy[id] = next;
      }
      return copy;
    });
  };

  const selectedItems = useMemo(() => {
    return items
      .filter((item) => (quantities[item.id] ?? 0) > 0)
      .map((item) => ({
        item,
        quantity: quantities[item.id] ?? 0,
      }));
  }, [items, quantities]);

  const total = useMemo(
    () =>
      selectedItems.reduce(
        (sum, entry) => sum + entry.item.price * entry.quantity,
        0
      ),
    [selectedItems]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedItems.length === 0 || !customerName.trim()) return;

    onCheckout({
      customerName: customerName.trim(),
      items: selectedItems.map((entry) => ({
        catalogItemId: entry.item.id,
        quantity: entry.quantity,
      })),
    });
  };

  return (
    <div className="catalog-section">
      <div className="section-header">
        <div>
          <h2>
            {orderType === 'TICKET'
              ? '🎟️ Boletos Digitales de Acceso'
              : '🍺 Barra Express — Sin Filas'}
          </h2>
          <p className="muted">
            {orderType === 'TICKET'
              ? 'Paga con CoDi vía Pey sin comisiones de tarjeta y guarda tu QR offline.'
              : 'Ordena desde tu asiento en medio tiempo; idempotencia garantizada ante señal débil.'}
          </p>
        </div>
      </div>

      <div className="cards-grid">
        {items.map((item) => {
          const qty = quantities[item.id] ?? 0;
          return (
            <article key={item.id} className={`item-card ${qty > 0 ? 'selected' : ''}`}>
              <div className="item-card-top">
                <span className="category-pill">{item.category}</span>
                {item.badge ? <span className="badge-accent">{item.badge}</span> : null}
              </div>
              <h3>{item.name}</h3>
              <p className="item-desc">{item.description}</p>
              <div className="item-footer">
                <strong className="price">${item.price.toFixed(2)} MXN</strong>
                <div className="qty-controls">
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => updateQty(item.id, -1)}
                    disabled={qty === 0}
                    aria-label={`Quitar ${item.name}`}
                  >
                    −
                  </button>
                  <span className="qty-value">{qty}</span>
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => updateQty(item.id, 1)}
                    aria-label={`Agregar ${item.name}`}
                  >
                    +
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <form className="checkout-bar" onSubmit={handleSubmit}>
        <div className="checkout-inputs">
          <label className="field">
            <span>Nombre del titular</span>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Ej. Andrea López"
              required
              minLength={2}
            />
          </label>
          <div className="idemp-box">
            <div>
              <span className="idemp-label">Idempotency-Key activa (UUID v4)</span>
              <code className="idemp-code">{activeIdempotencyKey}</code>
            </div>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={onRotateIdempotencyKey}
              title="Generar nueva intención de compra"
            >
              Nueva llave
            </button>
          </div>
        </div>

        <div className="checkout-action">
          <div>
            <span className="muted">Total a pagar con CoDi</span>
            <div className="total-amount">${total.toFixed(2)} MXN</div>
          </div>
          <button
            type="submit"
            className="btn-primary"
            disabled={selectedItems.length === 0 || submitting}
          >
            {submitting ? 'Generando cobro CoDi...' : 'Pagar con CoDi (Pey)'}
          </button>
        </div>
      </form>
    </div>
  );
}
