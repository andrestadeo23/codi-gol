export type OrderType = 'TICKET' | 'CONCESSION';

export type CatalogSection = 'TICKET' | 'FOOD_DRINK' | 'SOUVENIR';

export type OperatorRole = 'ADMIN' | 'STAFF';

export interface AuthSession {
  token: string;
  user: {
    sub: string;
    role: OperatorRole;
    name: string;
  };
  expiresAt: string;
}

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'REDEEMED'
  | 'EXPIRED'
  | 'FAILED';

export interface ClubProfile {
  id: string;
  clubName: string;
  shortName: string;
  stadiumName: string;
  city: string;
  eventName: string;
  eventDate: string;
  emblem: string;
  logoUrl?: string | null;
  primaryColor: string;
  accentColor: string;
  tagline: string;
  stadiumAddress?: string | null;
  supportEmail?: string | null;
  websiteUrl?: string | null;
  socialHandle?: string | null;
}

export interface CatalogItem {
  id: string;
  orderType: OrderType;
  section: CatalogSection;
  name: string;
  description: string;
  price: number;
  currency: 'MXN';
  category: string;
  badge?: string;
  stock?: number;
  meta?: Record<string, string>;
}

export interface CatalogResponse {
  eventId: string;
  eventName: string;
  stadium: string;
  updatedAt: string;
  club: ClubProfile;
  presets: ClubProfile[];
  tickets: CatalogItem[];
  concessions: CatalogItem[];
  souvenirs: CatalogItem[];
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
  clubId?: string | null;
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

export interface OrdersDashboardSummary {
  totalOrders: number;
  paidOrRedeemedCount: number;
  pendingCount: number;
  redeemedCount: number;
  paidRevenueMxn: number;
  estimatedCardFeeSavingsMxn: number;
  revenueBySection: {
    tickets: number;
    concessions: number;
    souvenirs: number;
  };
  orders: OrderDTO[];
}

export interface UpdateClubProfileInput {
  presetId?: string;
  clubName?: string;
  shortName?: string;
  stadiumName?: string;
  city?: string;
  eventName?: string;
  eventDate?: string;
  emblem?: string;
  logoUrl?: string | null;
  primaryColor?: string;
  accentColor?: string;
  tagline?: string;
  stadiumAddress?: string | null;
  supportEmail?: string | null;
  websiteUrl?: string | null;
  socialHandle?: string | null;
}

export interface CreateClubProfileInput {
  clubName: string;
  shortName: string;
  stadiumName: string;
  city: string;
  eventName: string;
  eventDate: string;
  emblem: string;
  logoUrl?: string | null;
  primaryColor: string;
  accentColor: string;
  tagline: string;
  stadiumAddress?: string | null;
  supportEmail?: string | null;
  websiteUrl?: string | null;
  socialHandle?: string | null;
}

export interface CreateCatalogItemInput {
  section: CatalogSection;
  name: string;
  description: string;
  price: number;
  category: string;
  badge?: string;
  stock?: number;
  pickupOrGate?: string;
}

export function inferOrderSection(input: {
  orderType: OrderType;
  items: OrderItemSnapshot[];
}): CatalogSection {
  if (input.orderType === 'TICKET') return 'TICKET';
  const hasSouvenir = input.items.some(
    (item) =>
      item.meta?.section === 'SOUVENIR' || item.catalogItemId.startsWith('mer-')
  );
  return hasSouvenir ? 'SOUVENIR' : 'FOOD_DRINK';
}

export function getSectionLabel(section: CatalogSection): {
  icon: string;
  label: string;
  shortLabel: string;
} {
  if (section === 'TICKET') {
    return { icon: '🎟️', label: 'Entradas', shortLabel: 'ENTRADA' };
  }
  if (section === 'SOUVENIR') {
    return { icon: '🧣', label: 'Souvenirs', shortLabel: 'SOUVENIR' };
  }
  return { icon: '🍺', label: 'Alimentos y Bebidas', shortLabel: 'ALIMENTOS' };
}
