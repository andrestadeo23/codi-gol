import { Router } from 'express';
import { getCatalogWithCache } from '../services/catalogService.js';

export const catalogRouter = Router();

/**
 * GET /api/v1/catalog
 * Sirve boletos de partido y menú de barra desde Redis con soporte ETag + Cache-Control.
 */
catalogRouter.get('/', async (req, res, next) => {
  try {
    const { catalog, etag, cacheStatus } = await getCatalogWithCache();

    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.setHeader('X-Cache', cacheStatus);

    const ifNoneMatch = req.header('If-None-Match');
    if (ifNoneMatch && ifNoneMatch.trim() === etag) {
      res.status(304).end();
      return;
    }

    res.status(200).json(catalog);
  } catch (error) {
    next(error);
  }
});
