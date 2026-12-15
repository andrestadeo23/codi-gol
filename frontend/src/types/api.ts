export type OrderType = 'TICKET' | 'CONCESSION';

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'REDEEMED'
  | 'EXPIRED'
  | 'FAILED';

export interface CatalogItem {
  id: string;
  orderType: OrderType;
  name: string;
  description: string;
  price: number;
  currency: 'MXN';
  category: string;
  badge?: string;
  meta?: Record<string, string>;
}

export interface CatalogResponse {
  eventId: string;
  eventName: string;
  stadium: string;
  updatedAt: string;
  tickets: CatalogItem[];
  concessions: CatalogItem[];
}

export interface OrderItemSnapshot {
  catalogItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
  meta?: Record<string, string>;
}

export interface OrderDTO {
  id: string;
  idempotencyKey: string;
  orderType: OrderType;
  customerName: string;
  items: OrderItemSnapshot[];
  totalAmount: number;
  status: OrderStatus;
  peyChargeId: string | null;
  codiPayload: string | null;
  redemptionToken: string | null;
  createdAt: string;
  paidAt: string | null;
  redeemedAt: string | null;
  expiresAt: string;
}

export interface OfflinePassRecord {
  orderId: string;
  orderType: OrderType;
  customerName: string;
  items: OrderItemSnapshot[];
  totalAmount: number;
  status: OrderStatus;
  paidAt: string | null;
  redeemedAt: string | null;
  redemptionToken: string;
  savedAt: string;
}

export interface CreateOrderResult {
  order: OrderDTO;
  idempotencyKey: string;
  reusedExistingOrder: boolean;
  replayedFromRedis: boolean;
}

export interface SimulateWebhookResult {
  simulated: boolean;
  outcome: 'approved' | 'rejected' | 'expired';
  signatureHeader: string;
  signatureVerified: boolean;
  firstDelivery: {
    received: true;
    duplicate: boolean;
    providerEventId: string;
    order: OrderDTO | null;
  };
  duplicateDelivery?: {
    received: true;
    duplicate: boolean;
    providerEventId: string;
    order: OrderDTO | null;
  };
}

export interface RedeemResponse {
  redeemed: true;
  order: OrderDTO;
  verifiedClaims: {
    orderId: string;
    orderType: OrderType;
    itemsSummary: string;
    nonce: string;
  };
}
