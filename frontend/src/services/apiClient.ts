import type {
  CatalogResponse,
  CreateOrderResult,
  OrderDTO,
  OrderType,
  RedeemResponse,
  SimulateWebhookResult,
} from '../types/api';
import {
  loadCachedCatalog,
  saveCachedCatalog,
  saveOfflinePassFromOrder,
} from './offlineStorage';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function parseErrorResponse(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    details?: unknown;
  };
  throw new ApiClientError(
    body.error ?? `HTTP_${res.status}`,
    body.message ?? `Error de comunicación con el servidor (HTTP ${res.status}).`,
    res.status,
    body.details
  );
}

/**
 * Cache-First para el catálogo: devuelve caché local inmediatamente si existe
 * y revalida contra Redis/API usando ETag (`If-None-Match`).
 */
export async function fetchCatalogCacheFirst(): Promise<{
  catalog: CatalogResponse;
  source: 'network' | 'etag-cache' | 'offline-cache';
  redisCacheHeader: string | null;
}> {
  const { catalog: localCatalog, etag } = loadCachedCatalog();

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (etag) {
      headers['If-None-Match'] = etag;
    }

    const res = await fetch(`${API_BASE}/api/v1/catalog`, { headers });

    if (res.status === 304 && localCatalog) {
      return {
        catalog: localCatalog,
        source: 'etag-cache',
        redisCacheHeader: res.headers.get('X-Cache'),
      };
    }

    if (!res.ok) {
      await parseErrorResponse(res);
    }

    const catalog = (await res.json()) as CatalogResponse;
    saveCachedCatalog(catalog, res.headers.get('ETag'));
    return {
      catalog,
      source: 'network',
      redisCacheHeader: res.headers.get('X-Cache'),
    };
  } catch (error) {
    if (localCatalog) {
      return {
        catalog: localCatalog,
        source: 'offline-cache',
        redisCacheHeader: null,
      };
    }
    throw error;
  }
}

export async function createOrderWithIdempotency(input: {
  idempotencyKey: string;
  orderType: OrderType;
  customerName: string;
  customerPhone?: string;
  items: Array<{ catalogItemId: string; quantity: number }>;
}): Promise<CreateOrderResult> {
  const res = await fetch(`${API_BASE}/api/v1/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      orderType: input.orderType,
      customerName: input.customerName,
      customerPhone: input.customerPhone || undefined,
      items: input.items,
    }),
  });

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  const data = (await res.json()) as {
    order: OrderDTO;
    idempotencyKey: string;
    reusedExistingOrder: boolean;
  };

  if (data.order.status === 'PAID' && data.order.redemptionToken) {
    saveOfflinePassFromOrder(data.order);
  }

  return {
    ...data,
    replayedFromRedis: res.headers.get('X-Idempotency-Replayed') === 'true',
  };
}

export async function fetchOrderStatus(orderId: string): Promise<OrderDTO> {
  const res = await fetch(`${API_BASE}/api/v1/orders/${encodeURIComponent(orderId)}`);
  if (!res.ok) {
    await parseErrorResponse(res);
  }
  const data = (await res.json()) as { order: OrderDTO };
  if (data.order.status === 'PAID' && data.order.redemptionToken) {
    saveOfflinePassFromOrder(data.order);
  }
  return data.order;
}

export async function simulatePeyWebhook(input: {
  orderId: string;
  outcome: 'approved' | 'rejected' | 'expired';
  simulateDuplicate?: boolean;
}): Promise<SimulateWebhookResult> {
  const res = await fetch(`${API_BASE}/api/v1/dev/simulate-pey-webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  const result = (await res.json()) as SimulateWebhookResult;
  const updatedOrder = result.firstDelivery.order;
  if (updatedOrder?.status === 'PAID' && updatedOrder.redemptionToken) {
    saveOfflinePassFromOrder(updatedOrder);
  }
  return result;
}

export async function redeemPassToken(
  redemptionToken: string
): Promise<RedeemResponse> {
  const res = await fetch(`${API_BASE}/api/v1/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redemptionToken }),
  });

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  return (await res.json()) as RedeemResponse;
}
