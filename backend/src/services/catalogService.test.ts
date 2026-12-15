import assert from 'node:assert/strict';
import test from 'node:test';
import type { RedisStore } from '../db/redis.js';
import type { CatalogItem, ClubProfile } from '../types/domain.js';
import {
  CLUB_PRESETS,
  DEV_TEST_ITEM_ID,
  buildDefaultItems,
} from './catalogDefaults.js';
import type {
  CatalogRepository,
  ClubProfilePatch,
} from './catalogRepository.js';
import {
  ClubNotFoundError,
  createCatalogService,
} from './catalogService.js';

interface StoredCatalogItem {
  item: CatalogItem;
  isDefault: boolean;
  isActive: boolean;
}

class InMemoryCatalogRepository implements CatalogRepository {
  private readonly clubs = new Map<string, ClubProfile>();
  private readonly itemsByClub = new Map<string, StoredCatalogItem[]>();
  private activeClubId: string;
  private readonly isProduction: boolean;

  constructor(options?: { isProduction?: boolean }) {
    this.isProduction = options?.isProduction ?? false;
    this.activeClubId = CLUB_PRESETS[0].id;
    for (const preset of CLUB_PRESETS) {
      this.clubs.set(preset.id, { ...preset });
      const defaults = buildDefaultItems(preset, {
        isProduction: this.isProduction,
      });
      this.itemsByClub.set(
        preset.id,
        defaults.map((item) => ({ item, isDefault: true, isActive: true }))
      );
    }
  }

  async ensureReady(): Promise<void> {
    // Ya inicializado en memoria para pruebas unitarias
  }

  async getActiveClub(): Promise<ClubProfile> {
    return { ...this.clubs.get(this.activeClubId)! };
  }

  async listClubs(): Promise<ClubProfile[]> {
    return Array.from(this.clubs.values()).map((c) => ({ ...c }));
  }

  async updateClub(patch: ClubProfilePatch): Promise<ClubProfile | null> {
    if (patch.presetId) {
      if (!this.clubs.has(patch.presetId)) {
        return null;
      }
      this.activeClubId = patch.presetId;
    }

    const current = this.clubs.get(this.activeClubId);
    if (!current) return null;

    const updated: ClubProfile = {
      ...current,
      ...(patch.clubName !== undefined ? { clubName: patch.clubName } : {}),
      ...(patch.shortName !== undefined ? { shortName: patch.shortName } : {}),
      ...(patch.stadiumName !== undefined
        ? { stadiumName: patch.stadiumName }
        : {}),
      ...(patch.city !== undefined ? { city: patch.city } : {}),
      ...(patch.eventName !== undefined ? { eventName: patch.eventName } : {}),
      ...(patch.eventDate !== undefined ? { eventDate: patch.eventDate } : {}),
      ...(patch.emblem !== undefined ? { emblem: patch.emblem } : {}),
      ...(patch.logoUrl !== undefined ? { logoUrl: patch.logoUrl } : {}),
      ...(patch.primaryColor !== undefined
        ? { primaryColor: patch.primaryColor }
        : {}),
      ...(patch.accentColor !== undefined
        ? { accentColor: patch.accentColor }
        : {}),
      ...(patch.tagline !== undefined ? { tagline: patch.tagline } : {}),
      ...(patch.stadiumAddress !== undefined
        ? { stadiumAddress: patch.stadiumAddress }
        : {}),
      ...(patch.supportEmail !== undefined
        ? { supportEmail: patch.supportEmail }
        : {}),
      ...(patch.websiteUrl !== undefined
        ? { websiteUrl: patch.websiteUrl }
        : {}),
      ...(patch.socialHandle !== undefined
        ? { socialHandle: patch.socialHandle }
        : {}),
    };

    this.clubs.set(updated.id, updated);
    return { ...updated };
  }

  async createClub(
    profile: ClubProfile,
    defaultItems: CatalogItem[]
  ): Promise<ClubProfile> {
    this.clubs.set(profile.id, { ...profile });
    this.itemsByClub.set(
      profile.id,
      defaultItems.map((item) => ({ item: { ...item }, isDefault: true, isActive: true }))
    );
    this.activeClubId = profile.id;
    return { ...profile };
  }

  async listActiveItems(clubId: string): Promise<CatalogItem[]> {
    const entries = this.itemsByClub.get(clubId) ?? [];
    const defaults = entries.filter((e) => e.isActive && e.isDefault);
    const custom = entries.filter((e) => e.isActive && !e.isDefault);
    const ordered = [...defaults, ...custom].map((e) => ({ ...e.item }));
    if (this.isProduction) {
      return ordered.filter((i) => i.id !== DEV_TEST_ITEM_ID);
    }
    return ordered;
  }

  async findActiveItemById(
    clubId: string,
    itemId: string
  ): Promise<CatalogItem | undefined> {
    const items = await this.listActiveItems(clubId);
    return items.find((i) => i.id === itemId);
  }

  async insertCustomItem(
    clubId: string,
    item: CatalogItem
  ): Promise<CatalogItem> {
    const entries = this.itemsByClub.get(clubId) ?? [];
    const defaults = entries.filter((e) => e.isDefault);
    const custom = entries.filter((e) => !e.isDefault);
    this.itemsByClub.set(clubId, [
      ...defaults,
      { item: { ...item }, isDefault: false, isActive: true },
      ...custom,
    ]);
    return { ...item };
  }

  async updateItemStock(
    clubId: string,
    itemId: string,
    stock: number | null
  ): Promise<CatalogItem | null> {
    const entries = this.itemsByClub.get(clubId) ?? [];
    const target = entries.find((e) => e.item.id === itemId && e.isActive);
    if (!target) return null;
    if (stock === null) {
      delete target.item.stock;
    } else {
      target.item.stock = stock;
    }
    return { ...target.item };
  }

  async removeItem(clubId: string, itemId: string): Promise<boolean> {
    const entries = this.itemsByClub.get(clubId) ?? [];
    const target = entries.find((e) => e.item.id === itemId && e.isActive);
    if (!target) return false;

    if (target.isDefault) {
      target.isActive = false;
    } else {
      this.itemsByClub.set(
        clubId,
        entries.filter((e) => e.item.id !== itemId)
      );
    }
    return true;
  }

  async resetClubItems(
    clubId: string,
    defaultItems: CatalogItem[]
  ): Promise<void> {
    this.itemsByClub.set(
      clubId,
      defaultItems.map((item) => ({ item: { ...item }, isDefault: true, isActive: true }))
    );
  }
}

class InMemoryCacheMock implements Pick<RedisStore, 'get' | 'set' | 'del'> {
  public readonly store = new Map<string, string>();
  public failAll = false;

  async get(key: string): Promise<string | null> {
    if (this.failAll) throw new Error('Redis down');
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<string | null> {
    if (this.failAll) throw new Error('Redis down');
    this.store.set(key, value);
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    if (this.failAll) throw new Error('Redis down');
    let deleted = 0;
    for (const k of keys) {
      if (this.store.delete(k)) deleted += 1;
    }
    return deleted;
  }
}

test('persiste branding, artículos personalizados y bajas de defaults tras reiniciar el servicio', async () => {
  const repository = new InMemoryCatalogRepository();
  const cacheInstance1 = new InMemoryCacheMock();

  const service1 = createCatalogService({
    repository,
    cacheStore: cacheInstance1,
    isProduction: false,
  });

  await service1.updateActiveClubProfile({
    clubName: 'Club Deportivo Estelar',
    primaryColor: '#123456',
  });

  const created = await service1.addCatalogItem({
    section: 'SOUVENIR',
    name: 'Chamarra Rompevientos Oficial',
    description: 'Edición impermeable con escudo bordado en el pecho',
    price: 1290,
    category: 'Indumentaria Oficial',
    badge: 'Edición 2026',
    stock: 25,
    pickupOrGate: 'Tienda Oficial Norte',
  });

  const removedDefault = await service1.removeCatalogItem('tkt-palco-club');
  assert.equal(removedDefault, true);

  // Simula reinicio completo del backend con nueva instancia de servicio y caché Redis fría
  const service2 = createCatalogService({
    repository,
    cacheStore: new InMemoryCacheMock(),
    isProduction: false,
  });

  const { catalog, cacheStatus } = await service2.getCatalogWithCache();
  assert.equal(cacheStatus, 'MISS');
  assert.equal(catalog.club.clubName, 'Club Deportivo Estelar');
  assert.equal(catalog.club.primaryColor, '#123456');
  assert.ok(catalog.souvenirs.some((item) => item.id === created.id));
  assert.equal(
    catalog.tickets.some((item) => item.id === 'tkt-palco-club'),
    false
  );
});

test('mantiene aislamiento por club al cambiar presets y restaura defaults solo del club activo', async () => {
  const repository = new InMemoryCatalogRepository();
  const cache = new InMemoryCacheMock();
  const service = createCatalogService({
    repository,
    cacheStore: cache,
    isProduction: false,
  });

  // Personalizamos Club Metropolitano
  await service.updateActiveClubProfile({ clubName: 'Metropolitano Editado' });
  const metroItem = await service.addCatalogItem({
    section: 'FOOD_DRINK',
    name: 'Tacos de Asada Estadio',
    description: 'Orden de 4 tacos con salsa verde y limones',
    price: 135,
    category: 'Alimentos',
  });

  // Cambiamos a Rayos del Norte
  const switched = await service.updateActiveClubProfile({
    presetId: 'club-rayos-norte',
  });
  assert.equal(switched.id, 'club-rayos-norte');

  const rayosCatalog = await service.buildCatalogFromPersistence();
  assert.equal(rayosCatalog.club.id, 'club-rayos-norte');
  assert.equal(
    rayosCatalog.concessions.some((i) => i.id === metroItem.id),
    false
  );

  // Volvemos a Metropolitano y comprobamos que conservó sus cambios
  await service.updateActiveClubProfile({ presetId: 'club-metropolitano' });
  const metroCatalog = await service.buildCatalogFromPersistence();
  assert.equal(metroCatalog.club.clubName, 'Metropolitano Editado');
  assert.ok(metroCatalog.concessions.some((i) => i.id === metroItem.id));

  // Restauramos defaults del club activo (elimina custom items y recupera defaults ocultos)
  await service.removeCatalogItem('tkt-platea-baja');
  await service.resetCatalogToDefaults();

  const restored = await service.buildCatalogFromPersistence();
  assert.equal(
    restored.concessions.some((i) => i.id === metroItem.id),
    false
  );
  assert.ok(restored.tickets.some((i) => i.id === 'tkt-platea-baja'));
});

test('cachea en Redis (MISS -> HIT), invalida en mutaciones y hace BYPASS si Redis falla', async () => {
  const repository = new InMemoryCatalogRepository();
  const cache = new InMemoryCacheMock();
  const service = createCatalogService({
    repository,
    cacheStore: cache,
    isProduction: false,
  });

  const first = await service.getCatalogWithCache();
  assert.equal(first.cacheStatus, 'MISS');

  const second = await service.getCatalogWithCache();
  assert.equal(second.cacheStatus, 'HIT');
  assert.equal(second.etag, first.etag);

  await service.updateActiveClubProfile({ tagline: 'Nuevo tagline persistido' });
  assert.equal(cache.store.size, 0);

  const afterInvalidation = await service.getCatalogWithCache();
  assert.equal(afterInvalidation.cacheStatus, 'MISS');
  assert.equal(afterInvalidation.catalog.club.tagline, 'Nuevo tagline persistido');

  cache.failAll = true;
  const bypass = await service.getCatalogWithCache();
  assert.equal(bypass.cacheStatus, 'BYPASS');
  assert.equal(bypass.catalog.club.tagline, 'Nuevo tagline persistido');
});

test('rechaza presetId inexistente con ClubNotFoundError (404) y oculta ítem de $0.01 en producción', async () => {
  const repository = new InMemoryCatalogRepository({ isProduction: true });
  const cache = new InMemoryCacheMock();
  const service = createCatalogService({
    repository,
    cacheStore: cache,
    isProduction: true,
  });

  await assert.rejects(
    () => service.updateActiveClubProfile({ presetId: 'club-inexistente' }),
    (err: unknown) =>
      err instanceof ClubNotFoundError &&
      err.code === 'CLUB_NOT_FOUND' &&
      err.statusCode === 404
  );

  const prodCatalog = await service.buildCatalogFromPersistence();
  assert.equal(
    prodCatalog.concessions.some((i) => i.id === DEV_TEST_ITEM_ID),
    false
  );
  const testItem = await service.findCatalogItemById(DEV_TEST_ITEM_ID);
  assert.equal(testItem, undefined);
});

test('updateCatalogItemStock ajusta inventario y limpia caché Redis', async () => {
  const repository = new InMemoryCatalogRepository();
  const cache = new InMemoryCacheMock();
  const service = createCatalogService({
    repository,
    cacheStore: cache,
    isProduction: false,
  });

  await service.getCatalogWithCache();
  assert.equal(cache.store.size, 1);

  const updated = await service.updateCatalogItemStock('tkt-palco-club', 3);
  assert.equal(updated?.stock, 3);
  assert.equal(cache.store.size, 0);

  const unlimited = await service.updateCatalogItemStock('tkt-palco-club', null);
  assert.equal(unlimited?.stock, undefined);

  const missing = await service.updateCatalogItemStock('inexistente', 10);
  assert.equal(missing, null);
});

test('createNewClub crea club con logo y datos de contacto, lo activa y siembra catálogo propio', async () => {
  const repository = new InMemoryCatalogRepository();
  const cache = new InMemoryCacheMock();
  const service = createCatalogService({
    repository,
    cacheStore: cache,
    isProduction: false,
  });

  const created = await service.createNewClub({
    clubName: 'Leones del Sur FC',
    shortName: 'Leones Sur',
    stadiumName: 'Estadio del Sur',
    city: 'Puebla, Pue.',
    eventName: 'Final Regional · Leones vs. Águilas',
    eventDate: 'Sábado · 18:00 hrs',
    emblem: 'LS',
    logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    primaryColor: '#7c3aed',
    accentColor: '#f59e0b',
    tagline: 'Pasión y pagos al instante con CoDi',
    stadiumAddress: 'Av. Estadio Sur 100, Puebla',
    supportEmail: 'hola@leonessur.mx',
    websiteUrl: 'https://leonessur.mx',
    socialHandle: '@LeonesSurFC',
  });

  const { catalog } = await service.getCatalogWithCache();
  assert.equal(catalog.club.id, created.id);
  assert.equal(catalog.club.logoUrl, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(catalog.club.supportEmail, 'hola@leonessur.mx');
  assert.ok(catalog.presets.some((p) => p.id === created.id));
  assert.ok(catalog.tickets.length > 0);
});
