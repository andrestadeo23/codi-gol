import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { redis } from '../db/redis.js';
import type {
  CatalogItem,
  CatalogResponse,
  CatalogSection,
  ClubProfile,
  OrderType,
} from '../types/domain.js';

const CATALOG_CACHE_KEY = 'catalog:stadium:v3';
const CATALOG_TTL_SECONDS = 120;

export const CLUB_PRESETS: ClubProfile[] = [
  {
    id: 'club-metropolitano',
    clubName: 'Club Atlético Metropolitano',
    shortName: 'Metropolitano',
    stadiumName: 'Estadio Metropolitano',
    city: 'Ciudad de México',
    eventName: 'Jornada 14 · Atlético Metropolitano vs. Real Pacífico',
    eventDate: 'Sábado · 20:00 hrs',
    emblem: 'AM',
    primaryColor: '#0f766e',
    accentColor: '#10b981',
    tagline: 'Taquilla oficial, alimentos sin filas y tienda del club con CoDi 0% comisión',
  },
  {
    id: 'club-rayos-norte',
    clubName: 'Rayos del Norte FC',
    shortName: 'Rayos Norte',
    stadiumName: 'Estadio Arena Norte',
    city: 'Monterrey, N.L.',
    eventName: 'Clásico Regio · Rayos del Norte vs. Tigres del Valle',
    eventDate: 'Domingo · 19:00 hrs',
    emblem: 'RN',
    primaryColor: '#1d4ed8',
    accentColor: '#38bdf8',
    tagline: 'Experiencia digital del estadio: boletos QR, barra express y merch oficial',
  },
  {
    id: 'club-pacifico',
    clubName: 'Deportivo Pacífico FC',
    shortName: 'Pacífico FC',
    stadiumName: 'Estadio del Puerto',
    city: 'Guadalajara, Jal.',
    eventName: 'Copa Estelar · Deportivo Pacífico vs. Club Sierra',
    eventDate: 'Viernes · 21:00 hrs',
    emblem: 'DP',
    primaryColor: '#b91c1c',
    accentColor: '#f59e0b',
    tagline: 'Compra tus entradas, pide desde tu butaca y recoge souvenirs al instante',
  },
];

let activeClub: ClubProfile = { ...CLUB_PRESETS[0] };

function buildDefaultItems(club: ClubProfile): CatalogItem[] {
  const devTestItems: CatalogItem[] = env.isProduction
    ? []
    : [
        {
          id: 'con-prueba-codi-1c',
          orderType: 'CONCESSION',
          section: 'FOOD_DRINK',
          name: 'Prueba Real CoDi Pey ($0.01 MXN)',
          description:
            'Artículo simbólico de 1 centavo para validar cobros QR reales con la API de Pey',
          price: 0.01,
          currency: 'MXN',
          category: 'Pruebas Pey Live',
          badge: 'Test $0.01',
          meta: { pickup: 'Demo Pey Live', prepTime: 'Instantáneo' },
        },
      ];

  return [
    ...devTestItems,
    // Entradas / Boletos (TICKET)
    {
      id: 'tkt-platea-baja',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Platea Baja Preferente — ${club.shortName}`,
      description: `Acceso Puerta 4 · Fila G · Vista lateral preferente en ${club.stadiumName}`,
      price: 850,
      currency: 'MXN',
      category: 'Localidades Preferentes',
      badge: 'Más popular',
      stock: 48,
      meta: { gate: 'Puerta 4', section: 'Platea Baja', kickoff: club.eventDate },
    },
    {
      id: 'tkt-cabecera-norte',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Cabecera Local — Porra ${club.shortName}`,
      description: 'Acceso Puerta 2 · Ambiente de tribuna local · Entrada QR Express',
      price: 420,
      currency: 'MXN',
      category: 'Tribuna General',
      badge: '0% comisión',
      stock: 160,
      meta: { gate: 'Puerta 2', section: 'Cabecera Local', kickoff: club.eventDate },
    },
    {
      id: 'tkt-palco-club',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Zona Club VIP — ${club.stadiumName}`,
      description: 'Acceso VIP Puerta 1 · Asiento acolchado, lounge y carril prioritario',
      price: 1650,
      currency: 'MXN',
      category: 'Hospitality & VIP',
      badge: 'VIP',
      stock: 14,
      meta: { gate: 'Puerta 1 VIP', section: 'Zona Club', kickoff: club.eventDate },
    },
    {
      id: 'tkt-familiar-sur',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Pase Doble Familiar Sur — ${club.shortName}`,
      description: '2 accesos contiguos en Zona Familiar · Puerta 6 sin filas',
      price: 760,
      currency: 'MXN',
      category: 'Paquetes Familiares',
      badge: '2x1 Especial',
      stock: 30,
      meta: { gate: 'Puerta 6', section: 'Zona Familiar Sur', kickoff: club.eventDate },
    },

    // Alimentos y Bebidas (FOOD_DRINK -> orderType: CONCESSION)
    {
      id: 'con-combo-estadio',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: 'Combo Medio Tiempo (2 Cervezas + Nachos)',
      description:
        '2 vasos 710 ml bien fríos + nachos con queso y jalapeños · Recolección Express',
      price: 290,
      currency: 'MXN',
      category: 'Combos Express',
      badge: 'Top Medio Tiempo',
      meta: { pickup: 'Barra Express Norte', prepTime: '2 min' },
    },
    {
      id: 'con-cerveza-doble',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: `Cerveza Doble en Vaso ${club.shortName} (710 ml)`,
      description: 'Clara u oscura bien fría en vaso conmemorativo reutilizable',
      price: 120,
      currency: 'MXN',
      category: 'Bebidas',
      meta: { pickup: 'Barra Express Norte', prepTime: '1 min' },
    },
    {
      id: 'con-refresco-grande',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: 'Refresco Grande + Agua Mineral',
      description: 'Bebida fría 750 ml + agua embotellada sin hacer filas en barra',
      price: 85,
      currency: 'MXN',
      category: 'Bebidas',
      meta: { pickup: 'Barra Express Sur', prepTime: '1 min' },
    },
    {
      id: 'con-hotdog-estadio',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: 'Hot Dog Jumbo del Estadio + Papas',
      description: 'Salchicha con tocino, cebolla caramelizada y papas sazonadas',
      price: 110,
      currency: 'MXN',
      category: 'Alimentos',
      meta: { pickup: 'Barra Express Sur', prepTime: '3 min' },
    },

    // Souvenirs / Tienda Oficial del Club (SOUVENIR -> orderType: CONCESSION)
    {
      id: 'mer-jersey-local',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Jersey Oficial Local 2026 — ${club.shortName}`,
      description:
        'Edición partido tela dry-fit respirable con escudo bordado · Recoge en Tienda Oficial',
      price: 1490,
      currency: 'MXN',
      category: 'Indumentaria Oficial',
      badge: 'Nuevo 2026',
      stock: 35,
      meta: { pickup: 'Tienda Oficial Explanada', sizes: 'CH · M · G · EG' },
    },
    {
      id: 'mer-bufanda-club',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Bufanda Tejida — ${club.clubName}`,
      description: 'Tejido jacquard doble vista con colores oficiales del equipo y flecos',
      price: 320,
      currency: 'MXN',
      category: 'Accesorios de Tribuna',
      badge: 'Favorito',
      stock: 80,
      meta: { pickup: 'Kiosco Merch Puerta 4', sizes: 'Unitalla' },
    },
    {
      id: 'mer-gorra-estadio',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Gorra Oficial Edición ${club.stadiumName}`,
      description: 'Visera curva ajustable con escudo metálico en relieve del club',
      price: 490,
      currency: 'MXN',
      category: 'Accesorios de Tribuna',
      stock: 42,
      meta: { pickup: 'Tienda Oficial Explanada', sizes: 'Ajustable' },
    },
    {
      id: 'mer-balon-conmemorativo',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Balón Conmemorativo — ${club.shortName}`,
      description: 'Balón #5 edición de colección con escudo y sello del partido',
      price: 580,
      currency: 'MXN',
      category: 'Coleccionables',
      badge: 'Edición Limitada',
      stock: 20,
      meta: { pickup: 'Tienda Oficial Explanada', sizes: 'Talla #5' },
    },
  ];
}

let customItems: CatalogItem[] = [];
const hiddenDefaultItemIds = new Set<string>();

function getAllActiveItems(): CatalogItem[] {
  const defaults = buildDefaultItems(activeClub).filter(
    (item) => !hiddenDefaultItemIds.has(item.id)
  );
  return [...defaults, ...customItems];
}

export function getActiveClubProfile(): ClubProfile {
  return { ...activeClub };
}

export async function updateActiveClubProfile(
  patch: Partial<Omit<ClubProfile, 'id'>> & { presetId?: string }
): Promise<ClubProfile> {
  if (patch.presetId) {
    const preset = CLUB_PRESETS.find((c) => c.id === patch.presetId);
    if (preset) {
      activeClub = { ...preset };
    }
  }

  activeClub = {
    ...activeClub,
    ...(patch.clubName !== undefined ? { clubName: patch.clubName } : {}),
    ...(patch.shortName !== undefined ? { shortName: patch.shortName } : {}),
    ...(patch.stadiumName !== undefined ? { stadiumName: patch.stadiumName } : {}),
    ...(patch.city !== undefined ? { city: patch.city } : {}),
    ...(patch.eventName !== undefined ? { eventName: patch.eventName } : {}),
    ...(patch.eventDate !== undefined ? { eventDate: patch.eventDate } : {}),
    ...(patch.emblem !== undefined ? { emblem: patch.emblem } : {}),
    ...(patch.primaryColor !== undefined ? { primaryColor: patch.primaryColor } : {}),
    ...(patch.accentColor !== undefined ? { accentColor: patch.accentColor } : {}),
    ...(patch.tagline !== undefined ? { tagline: patch.tagline } : {}),
  };

  await invalidateCatalogCache();
  return getActiveClubProfile();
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

export async function addCatalogItem(
  input: CreateCatalogItemInput
): Promise<CatalogItem> {
  const orderType: OrderType = input.section === 'TICKET' ? 'TICKET' : 'CONCESSION';
  const prefix =
    input.section === 'TICKET'
      ? 'tkt'
      : input.section === 'SOUVENIR'
        ? 'mer'
        : 'con';

  const slug = input.name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);

  const id = `${prefix}-${slug || 'item'}-${crypto.randomBytes(3).toString('hex')}`;
  const meta: Record<string, string> = {};
  if (input.pickupOrGate?.trim()) {
    if (input.section === 'TICKET') {
      meta.gate = input.pickupOrGate.trim();
    } else {
      meta.pickup = input.pickupOrGate.trim();
    }
  }

  const newItem: CatalogItem = {
    id,
    orderType,
    section: input.section,
    name: input.name.trim(),
    description: input.description.trim(),
    price: Number(input.price.toFixed(2)),
    currency: 'MXN',
    category: input.category.trim(),
    badge: input.badge?.trim() || undefined,
    stock: input.stock,
    meta: Object.keys(meta).length > 0 ? meta : undefined,
  };

  customItems = [newItem, ...customItems];
  await invalidateCatalogCache();
  return newItem;
}

export async function removeCatalogItem(id: string): Promise<boolean> {
  const beforeLen = customItems.length;
  customItems = customItems.filter((item) => item.id !== id);
  if (customItems.length < beforeLen) {
    await invalidateCatalogCache();
    return true;
  }

  const existsInDefaults = buildDefaultItems(activeClub).some(
    (item) => item.id === id
  );
  if (existsInDefaults) {
    hiddenDefaultItemIds.add(id);
    await invalidateCatalogCache();
    return true;
  }

  return false;
}

export async function resetCatalogToDefaults(): Promise<void> {
  customItems = [];
  hiddenDefaultItemIds.clear();
  await invalidateCatalogCache();
}

export function findCatalogItemById(id: string): CatalogItem | undefined {
  return getAllActiveItems().find((item) => item.id === id);
}

export function buildStaticCatalog(): CatalogResponse {
  const items = getAllActiveItems();
  const club = getActiveClubProfile();

  return {
    eventId: `evt-${club.id}-2026`,
    eventName: club.eventName,
    stadium: club.stadiumName,
    updatedAt: new Date().toISOString(),
    club,
    presets: CLUB_PRESETS,
    tickets: items.filter((i) => i.section === 'TICKET'),
    concessions: items.filter((i) => i.section === 'FOOD_DRINK'),
    souvenirs: items.filter((i) => i.section === 'SOUVENIR'),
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
  try {
    await redis.del(CATALOG_CACHE_KEY);
  } catch {
    // Redis puede no estar disponible en pruebas unitarias sin contenedores
  }
}

function computeEtag(serialized: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(serialized)
    .digest('hex')
    .slice(0, 16);
  return `"${hash}"`;
}
