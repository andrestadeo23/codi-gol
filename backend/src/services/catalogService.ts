import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { redis, type RedisStore } from '../db/redis.js';
import type {
  CatalogItem,
  CatalogResponse,
  CatalogSection,
  ClubProfile,
  OrderType,
} from '../types/domain.js';
import { CLUB_PRESETS, buildDefaultItems } from './catalogDefaults.js';
import {
  defaultCatalogRepository,
  type CatalogRepository,
  type ClubProfilePatch,
} from './catalogRepository.js';

export { CLUB_PRESETS, buildDefaultItems };

const CATALOG_CACHE_KEY = 'catalog:stadium:v4';
const CATALOG_TTL_SECONDS = 120;

export class ClubNotFoundError extends Error {
  public readonly code = 'CLUB_NOT_FOUND';
  public readonly statusCode = 404;

  constructor(clubId: string) {
    super(`No se encontró el club '${clubId}' en la plataforma.`);
    this.name = 'ClubNotFoundError';
  }
}

export interface CreateClubInput {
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

export interface CatalogWithCacheMeta {
  catalog: CatalogResponse;
  etag: string;
  cacheStatus: 'HIT' | 'MISS' | 'BYPASS';
}

export interface CatalogServiceDependencies {
  repository: CatalogRepository;
  cacheStore: Pick<RedisStore, 'get' | 'set' | 'del'>;
  isProduction: boolean;
}

function computeEtag(serialized: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(serialized)
    .digest('hex')
    .slice(0, 16);
  return `"${hash}"`;
}

export function createCatalogService(deps: CatalogServiceDependencies) {
  const { repository, cacheStore, isProduction } = deps;

  async function invalidateCatalogCache(): Promise<void> {
    try {
      await cacheStore.del(CATALOG_CACHE_KEY);
    } catch {
      // Redis puede no estar disponible en pruebas unitarias sin contenedores
    }
  }

  async function ensureCatalogPersistenceReady(): Promise<void> {
    await repository.ensureReady();
  }

  async function getActiveClubProfile(): Promise<ClubProfile> {
    return repository.getActiveClub();
  }

  async function updateActiveClubProfile(
    patch: ClubProfilePatch
  ): Promise<ClubProfile> {
    const updated = await repository.updateClub(patch);
    if (!updated) {
      throw new ClubNotFoundError(patch.presetId ?? 'active');
    }
    await invalidateCatalogCache();
    return updated;
  }

  async function createNewClub(input: CreateClubInput): Promise<ClubProfile> {
    const slug = input.shortName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24);

    const profile: ClubProfile = {
      id: `club-${slug || 'nuevo'}-${crypto.randomBytes(3).toString('hex')}`,
      clubName: input.clubName.trim(),
      shortName: input.shortName.trim(),
      stadiumName: input.stadiumName.trim(),
      city: input.city.trim(),
      eventName: input.eventName.trim(),
      eventDate: input.eventDate.trim(),
      emblem: input.emblem.trim().toUpperCase(),
      logoUrl: input.logoUrl ?? null,
      primaryColor: input.primaryColor,
      accentColor: input.accentColor,
      tagline: input.tagline.trim(),
      stadiumAddress: input.stadiumAddress ?? null,
      supportEmail: input.supportEmail ?? null,
      websiteUrl: input.websiteUrl ?? null,
      socialHandle: input.socialHandle ?? null,
    };

    const defaults = buildDefaultItems(profile, { isProduction });
    const created = await repository.createClub(profile, defaults);
    await invalidateCatalogCache();
    return created;
  }

  async function addCatalogItem(
    input: CreateCatalogItemInput
  ): Promise<CatalogItem> {
    const club = await repository.getActiveClub();
    const orderType: OrderType =
      input.section === 'TICKET' ? 'TICKET' : 'CONCESSION';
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

    const persisted = await repository.insertCustomItem(club.id, newItem);
    await invalidateCatalogCache();
    return persisted;
  }

  async function updateCatalogItemStock(
    id: string,
    stock: number | null
  ): Promise<CatalogItem | null> {
    const club = await repository.getActiveClub();
    const updated = await repository.updateItemStock(club.id, id, stock);
    if (updated) {
      await invalidateCatalogCache();
    }
    return updated;
  }

  async function removeCatalogItem(id: string): Promise<boolean> {
    const club = await repository.getActiveClub();
    const removed = await repository.removeItem(club.id, id);
    if (removed) {
      await invalidateCatalogCache();
    }
    return removed;
  }

  async function resetCatalogToDefaults(): Promise<void> {
    const club = await repository.getActiveClub();
    const defaults = buildDefaultItems(club, { isProduction });
    await repository.resetClubItems(club.id, defaults);
    await invalidateCatalogCache();
  }

  async function findCatalogItemById(
    id: string,
    clubId?: string
  ): Promise<CatalogItem | undefined> {
    const resolvedClubId = clubId ?? (await repository.getActiveClub()).id;
    return repository.findActiveItemById(resolvedClubId, id);
  }

  async function buildCatalogFromPersistence(): Promise<CatalogResponse> {
    const [club, presets] = await Promise.all([
      repository.getActiveClub(),
      repository.listClubs(),
    ]);
    const items = await repository.listActiveItems(club.id);

    return {
      eventId: `evt-${club.id}-2026`,
      eventName: club.eventName,
      stadium: club.stadiumName,
      updatedAt: new Date().toISOString(),
      club,
      presets,
      tickets: items.filter((i) => i.section === 'TICKET'),
      concessions: items.filter((i) => i.section === 'FOOD_DRINK'),
      souvenirs: items.filter((i) => i.section === 'SOUVENIR'),
    };
  }

  async function getCatalogWithCache(): Promise<CatalogWithCacheMeta> {
    try {
      const cached = await cacheStore.get(CATALOG_CACHE_KEY);
      if (cached) {
        const catalog = JSON.parse(cached) as CatalogResponse;
        const etag = computeEtag(cached);
        return { catalog, etag, cacheStatus: 'HIT' };
      }
    } catch (error) {
      console.warn(
        '[Catalog] Redis cache unavailable, serving from PostgreSQL:',
        error
      );
      const catalog = await buildCatalogFromPersistence();
      return {
        catalog,
        etag: computeEtag(JSON.stringify(catalog)),
        cacheStatus: 'BYPASS',
      };
    }

    const catalog = await buildCatalogFromPersistence();
    const serialized = JSON.stringify(catalog);
    const etag = computeEtag(serialized);

    try {
      await cacheStore.set(
        CATALOG_CACHE_KEY,
        serialized,
        'EX',
        CATALOG_TTL_SECONDS
      );
    } catch (error) {
      console.warn('[Catalog] Failed to populate Redis cache:', error);
    }

    return { catalog, etag, cacheStatus: 'MISS' };
  }

  return {
    ensureCatalogPersistenceReady,
    getActiveClubProfile,
    updateActiveClubProfile,
    createNewClub,
    addCatalogItem,
    updateCatalogItemStock,
    removeCatalogItem,
    resetCatalogToDefaults,
    findCatalogItemById,
    buildCatalogFromPersistence,
    getCatalogWithCache,
    invalidateCatalogCache,
  };
}

const defaultCatalogService = createCatalogService({
  repository: defaultCatalogRepository,
  cacheStore: redis,
  isProduction: env.isProduction,
});

export const ensureCatalogPersistenceReady =
  defaultCatalogService.ensureCatalogPersistenceReady;
export const getActiveClubProfile = defaultCatalogService.getActiveClubProfile;
export const updateActiveClubProfile =
  defaultCatalogService.updateActiveClubProfile;
export const createNewClub = defaultCatalogService.createNewClub;
export const addCatalogItem = defaultCatalogService.addCatalogItem;
export const updateCatalogItemStock =
  defaultCatalogService.updateCatalogItemStock;
export const removeCatalogItem = defaultCatalogService.removeCatalogItem;
export const resetCatalogToDefaults =
  defaultCatalogService.resetCatalogToDefaults;
export const findCatalogItemById = defaultCatalogService.findCatalogItemById;
export const buildCatalogFromPersistence =
  defaultCatalogService.buildCatalogFromPersistence;
export const getCatalogWithCache = defaultCatalogService.getCatalogWithCache;
export const invalidateCatalogCache =
  defaultCatalogService.invalidateCatalogCache;
