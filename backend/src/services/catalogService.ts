import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { redis } from '../db/redis.js';
import type { CatalogItem, CatalogResponse } from '../types/domain.js';

const CATALOG_CACHE_KEY = 'catalog:stadium:v2';
const CATALOG_TTL_SECONDS = 120;

const DEV_TEST_ITEMS: CatalogItem[] = env.isProduction
  ? []
  : [
      {
        id: 'con-prueba-codi-1c',
        orderType: 'CONCESSION',
        name: 'Prueba Real CoDi Pey ($0.01 MXN)',
        description:
          'Artículo simbólico de 1 centavo para validar cobros QR reales con tu API Key de Pey',
        price: 0.01,
        currency: 'MXN',
        category: 'Pruebas Pey Live',
        badge: 'Test $0.01',
        meta: { pickup: 'Demo Pey Live', prepTime: 'Instantáneo' },
      },
    ];

const STADIUM_CATALOG_ITEMS: CatalogItem[] = [
  ...DEV_TEST_ITEMS,
  // Boletos de Acceso (TICKET)
  {
    id: 'tkt-platea-baja',
    orderType: 'TICKET',
    name: 'Platea Baja — México vs Colombia',
    description: 'Acceso Puerta 4 · Fila G · Vista lateral preferente al campo',
    price: 850,
    currency: 'MXN',
    category: 'Boletos de Partido',
    badge: 'Más popular',
    meta: { gate: 'Puerta 4', section: 'Platea Baja', kickoff: '20:00 hrs' },
  },
  {
    id: 'tkt-cabecera-norte',
    orderType: 'TICKET',
    name: 'Cabecera Norte — México vs Colombia',
    description: 'Acceso Puerta 2 · Ambiente de porra · Entrada QR Express',
    price: 420,
    currency: 'MXN',
    category: 'Boletos de Partido',
    badge: 'Sin comisión',
    meta: { gate: 'Puerta 2', section: 'Cabecera Norte', kickoff: '20:00 hrs' },
  },
  {
    id: 'tkt-palco-club',
    orderType: 'TICKET',
    name: 'Zona Club CoDi — México vs Colombia',
    description: 'Acceso VIP Puerta 1 · Asiento acolchado y carril prioritario',
    price: 1650,
    currency: 'MXN',
    category: 'Boletos de Partido',
    badge: 'VIP',
    meta: { gate: 'Puerta 1 VIP', section: 'Zona Club', kickoff: '20:00 hrs' },
  },

  // Alimentos y Bebidas en Estadio (CONCESSION)
  {
    id: 'con-combo-estadio',
    orderType: 'CONCESSION',
    name: 'Combo Medio Tiempo (2 Cervezas + Nachos)',
    description: '2 vasos 710 ml bien fríos + nachos con queso y jalapeños · Barra Express',
    price: 290,
    currency: 'MXN',
    category: 'Combos Express',
    badge: 'Top Medio Tiempo',
    meta: { pickup: 'Barra Express Norte', prepTime: '2 min' },
  },
  {
    id: 'con-cerveza-doble',
    orderType: 'CONCESSION',
    name: 'Cerveza Artesanal Doble (710 ml)',
    description: 'Clara u oscura en vaso conmemorativo CoDi Gol',
    price: 120,
    currency: 'MXN',
    category: 'Bebidas',
    meta: { pickup: 'Barra Express Norte', prepTime: '1 min' },
  },
  {
    id: 'con-refresco-grande',
    orderType: 'CONCESSION',
    name: 'Refresco Grande + Agua Mineral',
    description: 'Bebida fría 750 ml + agua embotellada sin filas',
    price: 85,
    currency: 'MXN',
    category: 'Bebidas',
    meta: { pickup: 'Barra Express Sur', prepTime: '1 min' },
  },
  {
    id: 'con-hotdog-estadio',
    orderType: 'CONCESSION',
    name: 'Hot Dog Jumbo del Estadio',
    description: 'Salchicha tocino, cebolla caramelizada y papas sazonadas',
    price: 110,
    currency: 'MXN',
    category: 'Alimentos',
    meta: { pickup: 'Barra Express Sur', prepTime: '3 min' },
  },
];

export function findCatalogItemById(id: string): CatalogItem | undefined {
  return STADIUM_CATALOG_ITEMS.find((item) => item.id === id);
}

export function buildStaticCatalog(): CatalogResponse {
  return {
    eventId: 'evt-mex-col-2026',
    eventName: 'Copa Estelar 2026 — México vs Colombia',
    stadium: 'Estadio Azteca Digital Arena',
    updatedAt: new Date().toISOString(),
    tickets: STADIUM_CATALOG_ITEMS.filter((i) => i.orderType === 'TICKET'),
    concessions: STADIUM_CATALOG_ITEMS.filter(
      (i) => i.orderType === 'CONCESSION'
    ),
  };
}

export interface CatalogWithCacheMeta {
  catalog: CatalogResponse;
  etag: string;
  cacheStatus: 'HIT' | 'MISS' | 'BYPASS';
}

export async function getCatalogWithCache(): Promise<CatalogWithCacheMeta> {
  try {
    const cached = await redis.get(CATALOG_CACHE_KEY);
    if (cached) {
      const catalog = JSON.parse(cached) as CatalogResponse;
      const etag = computeEtag(cached);
      return { catalog, etag, cacheStatus: 'HIT' };
    }
  } catch (error) {
    console.warn('[Catalog] Redis cache unavailable, serving directly:', error);
    const catalog = buildStaticCatalog();
    return {
      catalog,
      etag: computeEtag(JSON.stringify(catalog)),
      cacheStatus: 'BYPASS',
    };
  }

  const catalog = buildStaticCatalog();
  const serialized = JSON.stringify(catalog);
  const etag = computeEtag(serialized);

  try {
    await redis.set(CATALOG_CACHE_KEY, serialized, 'EX', CATALOG_TTL_SECONDS);
  } catch (error) {
    console.warn('[Catalog] Failed to populate Redis cache:', error);
  }

  return { catalog, etag, cacheStatus: 'MISS' };
}

export async function invalidateCatalogCache(): Promise<void> {
  await redis.del(CATALOG_CACHE_KEY);
}

function computeEtag(serialized: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(serialized)
    .digest('hex')
    .slice(0, 16);
  return `"${hash}"`;
}
