import type { PoolClient } from 'pg';
import { env } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { applySchemaMigrations } from '../db/schema.js';
import type {
  CatalogItem,
  CatalogSection,
  ClubProfile,
  OrderType,
} from '../types/domain.js';
import {
  CLUB_PRESETS,
  DEV_TEST_ITEM_ID,
  buildDefaultItems,
} from './catalogDefaults.js';

export interface ClubProfilePatch {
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

export interface CatalogRepository {
  ensureReady(): Promise<void>;
  getActiveClub(): Promise<ClubProfile>;
  listClubs(): Promise<ClubProfile[]>;
  updateClub(patch: ClubProfilePatch): Promise<ClubProfile | null>;
  createClub(
    profile: ClubProfile,
    defaultItems: CatalogItem[]
  ): Promise<ClubProfile>;
  listActiveItems(clubId: string): Promise<CatalogItem[]>;
  findActiveItemById(
    clubId: string,
    itemId: string
  ): Promise<CatalogItem | undefined>;
  insertCustomItem(clubId: string, item: CatalogItem): Promise<CatalogItem>;
  updateItemStock(
    clubId: string,
    itemId: string,
    stock: number | null
  ): Promise<CatalogItem | null>;
  removeItem(clubId: string, itemId: string): Promise<boolean>;
  resetClubItems(clubId: string, defaultItems: CatalogItem[]): Promise<void>;
}

interface ClubRow {
  id: string;
  club_name: string;
  short_name: string;
  stadium_name: string;
  city: string;
  event_name: string;
  event_date: string;
  emblem: string;
  logo_url: string | null;
  primary_color: string;
  accent_color: string;
  tagline: string;
  stadium_address: string | null;
  support_email: string | null;
  website_url: string | null;
  social_handle: string | null;
  is_preset: boolean;
  is_active: boolean;
  sort_order: number;
}

interface CatalogItemRow {
  club_id: string;
  id: string;
  order_type: OrderType;
  section: CatalogSection;
  name: string;
  description: string;
  price: string; // NUMERIC(10, 2) returned as string by pg
  currency: 'MXN';
  category: string;
  badge: string | null;
  stock: number | null;
  meta: Record<string, string> | null;
  is_default: boolean;
  is_active: boolean;
  sort_order: number;
}

const SCHEMA_SEED_LOCK_ID = 842901731;

function mapClubRow(row: ClubRow): ClubProfile {
  return {
    id: row.id,
    clubName: row.club_name,
    shortName: row.short_name,
    stadiumName: row.stadium_name,
    city: row.city,
    eventName: row.event_name,
    eventDate: row.event_date,
    emblem: row.emblem,
    logoUrl: row.logo_url ?? null,
    primaryColor: row.primary_color,
    accentColor: row.accent_color,
    tagline: row.tagline,
    stadiumAddress: row.stadium_address ?? null,
    supportEmail: row.support_email ?? null,
    websiteUrl: row.website_url ?? null,
    socialHandle: row.social_handle ?? null,
  };
}

function mapCatalogItemRow(row: CatalogItemRow): CatalogItem {
  return {
    id: row.id,
    orderType: row.order_type,
    section: row.section,
    name: row.name,
    description: row.description,
    price: Number(row.price),
    currency: row.currency,
    category: row.category,
    ...(row.badge ? { badge: row.badge } : {}),
    ...(row.stock !== null ? { stock: row.stock } : {}),
    ...(row.meta && Object.keys(row.meta).length > 0 ? { meta: row.meta } : {}),
  };
}

async function insertDefaultItemsForClub(
  client: PoolClient,
  clubId: string,
  items: CatalogItem[]
): Promise<void> {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    await client.query(
      `INSERT INTO catalog_items (
          club_id,
          id,
          order_type,
          section,
          name,
          description,
          price,
          currency,
          category,
          badge,
          stock,
          meta,
          is_default,
          is_active,
          sort_order
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, TRUE, TRUE, $13
        )
        ON CONFLICT (club_id, id) DO NOTHING`,
      [
        clubId,
        item.id,
        item.orderType,
        item.section,
        item.name,
        item.description,
        item.price.toFixed(2),
        item.currency,
        item.category,
        item.badge ?? null,
        item.stock ?? null,
        item.meta ? JSON.stringify(item.meta) : null,
        index,
      ]
    );
  }
}

export class PostgresCatalogRepository implements CatalogRepository {
  private readyPromise: Promise<void> | null = null;
  private readonly isProduction: boolean;

  constructor(options?: { isProduction?: boolean }) {
    this.isProduction = options?.isProduction ?? env.isProduction;
  }

  public async ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.initialize().catch((error) => {
        this.readyPromise = null;
        throw error;
      });
    }
    return this.readyPromise;
  }

  private async initialize(): Promise<void> {
    await withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [
        SCHEMA_SEED_LOCK_ID,
      ]);

      await applySchemaMigrations(client);

      for (let index = 0; index < CLUB_PRESETS.length; index += 1) {
        const preset = CLUB_PRESETS[index];
        await client.query(
          `INSERT INTO clubs (
              id,
              club_name,
              short_name,
              stadium_name,
              city,
              event_name,
              event_date,
              emblem,
              logo_url,
              primary_color,
              accent_color,
              tagline,
              stadium_address,
              support_email,
              website_url,
              social_handle,
              is_preset,
              is_active,
              sort_order
            )
            VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, TRUE, FALSE, $17
            )
            ON CONFLICT (id) DO NOTHING`,
          [
            preset.id,
            preset.clubName,
            preset.shortName,
            preset.stadiumName,
            preset.city,
            preset.eventName,
            preset.eventDate,
            preset.emblem,
            preset.logoUrl ?? null,
            preset.primaryColor,
            preset.accentColor,
            preset.tagline,
            preset.stadiumAddress ?? null,
            preset.supportEmail ?? null,
            preset.websiteUrl ?? null,
            preset.socialHandle ?? null,
            index,
          ]
        );
      }

      const activeCheck = await client.query<{ id: string }>(
        `SELECT id FROM clubs WHERE is_active = TRUE LIMIT 1`
      );
      if (activeCheck.rows.length === 0) {
        await client.query(
          `UPDATE clubs
           SET is_active = TRUE, updated_at = NOW()
           WHERE id = $1`,
          [CLUB_PRESETS[0].id]
        );
      }

      const clubsResult = await client.query<ClubRow>(
        `SELECT * FROM clubs ORDER BY sort_order ASC, created_at ASC`
      );

      for (const clubRow of clubsResult.rows) {
        const countResult = await client.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total FROM catalog_items WHERE club_id = $1`,
          [clubRow.id]
        );
        if (Number(countResult.rows[0]?.total ?? 0) === 0) {
          const defaults = buildDefaultItems(mapClubRow(clubRow), {
            isProduction: this.isProduction,
          });
          await insertDefaultItemsForClub(client, clubRow.id, defaults);
        }
      }
    });
  }

  public async getActiveClub(): Promise<ClubProfile> {
    await this.ensureReady();
    const res = await query<ClubRow>(
      `SELECT * FROM clubs WHERE is_active = TRUE LIMIT 1`
    );
    if (res.rows.length > 0) {
      return mapClubRow(res.rows[0]);
    }

    const fallback = await query<ClubRow>(
      `SELECT * FROM clubs ORDER BY sort_order ASC, created_at ASC LIMIT 1`
    );
    if (fallback.rows.length === 0) {
      return { ...CLUB_PRESETS[0] };
    }
    return mapClubRow(fallback.rows[0]);
  }

  public async listClubs(): Promise<ClubProfile[]> {
    await this.ensureReady();
    const res = await query<ClubRow>(
      `SELECT * FROM clubs ORDER BY sort_order ASC, created_at ASC`
    );
    return res.rows.map(mapClubRow);
  }

  public async updateClub(
    patch: ClubProfilePatch
  ): Promise<ClubProfile | null> {
    await this.ensureReady();

    return withTransaction(async (client) => {
      let targetRow: ClubRow | undefined;

      if (patch.presetId) {
        const found = await client.query<ClubRow>(
          `SELECT * FROM clubs WHERE id = $1 FOR UPDATE`,
          [patch.presetId]
        );
        if (found.rows.length === 0) {
          return null;
        }
        targetRow = found.rows[0];

        await client.query(
          `UPDATE clubs
           SET is_active = FALSE, updated_at = NOW()
           WHERE is_active = TRUE AND id <> $1`,
          [targetRow.id]
        );

        const activated = await client.query<ClubRow>(
          `UPDATE clubs
           SET is_active = TRUE, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [targetRow.id]
        );
        targetRow = activated.rows[0];
      } else {
        const active = await client.query<ClubRow>(
          `SELECT * FROM clubs WHERE is_active = TRUE LIMIT 1 FOR UPDATE`
        );
        targetRow = active.rows[0];
        if (!targetRow) {
          return null;
        }
      }

      const nextProfile: ClubProfile = {
        ...mapClubRow(targetRow),
        ...(patch.clubName !== undefined ? { clubName: patch.clubName } : {}),
        ...(patch.shortName !== undefined
          ? { shortName: patch.shortName }
          : {}),
        ...(patch.stadiumName !== undefined
          ? { stadiumName: patch.stadiumName }
          : {}),
        ...(patch.city !== undefined ? { city: patch.city } : {}),
        ...(patch.eventName !== undefined
          ? { eventName: patch.eventName }
          : {}),
        ...(patch.eventDate !== undefined
          ? { eventDate: patch.eventDate }
          : {}),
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

      const updated = await client.query<ClubRow>(
        `UPDATE clubs
         SET club_name = $2,
             short_name = $3,
             stadium_name = $4,
             city = $5,
             event_name = $6,
             event_date = $7,
             emblem = $8,
             logo_url = $9,
             primary_color = $10,
             accent_color = $11,
             tagline = $12,
             stadium_address = $13,
             support_email = $14,
             website_url = $15,
             social_handle = $16,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [
          nextProfile.id,
          nextProfile.clubName,
          nextProfile.shortName,
          nextProfile.stadiumName,
          nextProfile.city,
          nextProfile.eventName,
          nextProfile.eventDate,
          nextProfile.emblem,
          nextProfile.logoUrl ?? null,
          nextProfile.primaryColor,
          nextProfile.accentColor,
          nextProfile.tagline,
          nextProfile.stadiumAddress ?? null,
          nextProfile.supportEmail ?? null,
          nextProfile.websiteUrl ?? null,
          nextProfile.socialHandle ?? null,
        ]
      );

      return mapClubRow(updated.rows[0]);
    });
  }

  public async createClub(
    profile: ClubProfile,
    defaultItems: CatalogItem[]
  ): Promise<ClubProfile> {
    await this.ensureReady();
    return withTransaction(async (client) => {
      await client.query(
        `UPDATE clubs SET is_active = FALSE, updated_at = NOW() WHERE is_active = TRUE`
      );

      const maxOrderRes = await client.query<{ next_order: number }>(
        `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM clubs`
      );
      const sortOrder = maxOrderRes.rows[0]?.next_order ?? 10;

      const inserted = await client.query<ClubRow>(
        `INSERT INTO clubs (
            id,
            club_name,
            short_name,
            stadium_name,
            city,
            event_name,
            event_date,
            emblem,
            logo_url,
            primary_color,
            accent_color,
            tagline,
            stadium_address,
            support_email,
            website_url,
            social_handle,
            is_preset,
            is_active,
            sort_order
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, FALSE, TRUE, $17
          )
          RETURNING *`,
        [
          profile.id,
          profile.clubName,
          profile.shortName,
          profile.stadiumName,
          profile.city,
          profile.eventName,
          profile.eventDate,
          profile.emblem,
          profile.logoUrl ?? null,
          profile.primaryColor,
          profile.accentColor,
          profile.tagline,
          profile.stadiumAddress ?? null,
          profile.supportEmail ?? null,
          profile.websiteUrl ?? null,
          profile.socialHandle ?? null,
          sortOrder,
        ]
      );

      await insertDefaultItemsForClub(client, profile.id, defaultItems);
      return mapClubRow(inserted.rows[0]);
    });
  }

  public async listActiveItems(clubId: string): Promise<CatalogItem[]> {
    await this.ensureReady();
    const res = await query<CatalogItemRow>(
      `SELECT *
       FROM catalog_items
       WHERE club_id = $1
         AND is_active = TRUE
       ORDER BY is_default DESC, sort_order ASC, created_at DESC`,
      [clubId]
    );

    const mapped = res.rows.map(mapCatalogItemRow);
    if (this.isProduction) {
      return mapped.filter((item) => item.id !== DEV_TEST_ITEM_ID);
    }
    return mapped;
  }

  public async findActiveItemById(
    clubId: string,
    itemId: string
  ): Promise<CatalogItem | undefined> {
    await this.ensureReady();
    if (this.isProduction && itemId === DEV_TEST_ITEM_ID) {
      return undefined;
    }

    const res = await query<CatalogItemRow>(
      `SELECT *
       FROM catalog_items
       WHERE club_id = $1
         AND id = $2
         AND is_active = TRUE
       LIMIT 1`,
      [clubId, itemId]
    );
    if (res.rows.length === 0) return undefined;
    return mapCatalogItemRow(res.rows[0]);
  }

  public async insertCustomItem(
    clubId: string,
    item: CatalogItem
  ): Promise<CatalogItem> {
    await this.ensureReady();
    const res = await query<CatalogItemRow>(
      `INSERT INTO catalog_items (
          club_id,
          id,
          order_type,
          section,
          name,
          description,
          price,
          currency,
          category,
          badge,
          stock,
          meta,
          is_default,
          is_active,
          sort_order
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, FALSE, TRUE, 0
        )
        RETURNING *`,
      [
        clubId,
        item.id,
        item.orderType,
        item.section,
        item.name,
        item.description,
        item.price.toFixed(2),
        item.currency,
        item.category,
        item.badge ?? null,
        item.stock ?? null,
        item.meta ? JSON.stringify(item.meta) : null,
      ]
    );

    return mapCatalogItemRow(res.rows[0]);
  }

  public async updateItemStock(
    clubId: string,
    itemId: string,
    stock: number | null
  ): Promise<CatalogItem | null> {
    await this.ensureReady();
    const res = await query<CatalogItemRow>(
      `UPDATE catalog_items
       SET stock = $3,
           updated_at = NOW()
       WHERE club_id = $1
         AND id = $2
         AND is_active = TRUE
       RETURNING *`,
      [clubId, itemId, stock]
    );
    if (res.rows.length === 0) return null;
    return mapCatalogItemRow(res.rows[0]);
  }

  public async removeItem(clubId: string, itemId: string): Promise<boolean> {
    await this.ensureReady();
    return withTransaction(async (client) => {
      const existing = await client.query<{
        is_default: boolean;
        is_active: boolean;
      }>(
        `SELECT is_default, is_active
         FROM catalog_items
         WHERE club_id = $1 AND id = $2
         FOR UPDATE`,
        [clubId, itemId]
      );

      if (existing.rows.length === 0 || !existing.rows[0].is_active) {
        return false;
      }

      if (existing.rows[0].is_default) {
        await client.query(
          `UPDATE catalog_items
           SET is_active = FALSE, updated_at = NOW()
           WHERE club_id = $1 AND id = $2`,
          [clubId, itemId]
        );
      } else {
        await client.query(
          `DELETE FROM catalog_items
           WHERE club_id = $1 AND id = $2`,
          [clubId, itemId]
        );
      }

      return true;
    });
  }

  public async resetClubItems(
    clubId: string,
    defaultItems: CatalogItem[]
  ): Promise<void> {
    await this.ensureReady();
    await withTransaction(async (client) => {
      await client.query(`DELETE FROM catalog_items WHERE club_id = $1`, [
        clubId,
      ]);
      await insertDefaultItemsForClub(client, clubId, defaultItems);
    });
  }
}

export const defaultCatalogRepository = new PostgresCatalogRepository();
