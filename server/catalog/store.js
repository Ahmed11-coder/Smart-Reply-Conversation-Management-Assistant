import { catalogProviderName } from '../config.js';
import { all, getMeta, setMeta, transaction } from '../db.js';
import { nowIso } from '../text.js';
import { isSellableColor } from '../services/stock.js';
import { safeImageUrl } from './normalize.js';

export function replaceCatalog(db, catalog) {
  transaction(db, () => {
    db.exec('DELETE FROM product_colors');
    db.exec('DELETE FROM products');
    const insertProduct = db.prepare(`
      INSERT INTO products (
        code, name, price, material, length_cm, chest_width_cm,
        suitable_weight_min, suitable_weight_max, description, image_url, active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const product of catalog.products) {
      insertProduct.run(
        product.code,
        product.name,
        product.price,
        product.material,
        product.length,
        product.chestWidth,
        product.weightMin,
        product.weightMax,
        product.description,
        safeImageUrl(product.imageUrl),
        product.active ? 1 : 0,
      );
    }
    const insertColor = db.prepare(`
      INSERT INTO product_colors (product_code, color_name, stock_quantity, is_available)
      VALUES (?, ?, ?, ?)
    `);
    for (const color of catalog.colors) {
      insertColor.run(color.productCode, color.colorName, color.stock, color.available ? 1 : 0);
    }
    setMeta(db, 'catalog_source', catalog.source);
    setMeta(db, 'catalog_synced_at', nowIso());
    setMeta(db, 'catalog_error', '');
    setMeta(db, 'catalog_warnings', JSON.stringify(catalog.warnings || []));
  });
}

export function toProductDto(row, colorRows) {
  const colors = colorRows.map((color) => {
    const stock = Number(color.stock_quantity) || 0;
    const available = Number(color.is_available) === 1;
    const sellable = isSellableColor({ stock, available });
    return {
      name: color.color_name,
      stock,
      available,
      sellable,
      lowStock: sellable && stock <= 2,
    };
  });
  return {
    code: row.code,
    name: row.name,
    price: row.price == null ? null : Number(row.price),
    material: row.material,
    length: row.length_cm,
    chestWidth: row.chest_width_cm,
    weightMin: row.suitable_weight_min == null ? null : Number(row.suitable_weight_min),
    weightMax: row.suitable_weight_max == null ? null : Number(row.suitable_weight_max),
    description: row.description,
    imageUrl: safeImageUrl(row.image_url),
    active: Number(row.active) === 1,
    found: true,
    colors,
  };
}

export function listProductDtos(db) {
  const products = all(db, 'SELECT * FROM products ORDER BY code');
  const colors = all(db, 'SELECT * FROM product_colors ORDER BY product_code, color_name');
  return products.map((product) => toProductDto(product, colors.filter((color) => color.product_code === product.code)));
}

export function getProductDtosByCodes(db, codes) {
  const wanted = new Set(codes);
  return listProductDtos(db).filter((product) => wanted.has(product.code));
}

export function listCatalogCodes(db) {
  return all(db, 'SELECT code FROM products ORDER BY code').map((row) => row.code);
}

export function getCatalogMeta(db, config) {
  let warnings = [];
  try {
    warnings = JSON.parse(getMeta(db, 'catalog_warnings') || '[]');
  } catch {
    warnings = [];
  }
  const source = getMeta(db, 'catalog_source');
  return {
    provider: config ? catalogProviderName(config) : source,
    source,
    demo: source === 'sample' || source == null,
    syncedAt: getMeta(db, 'catalog_synced_at'),
    error: getMeta(db, 'catalog_error') || null,
    warnings,
    productCount: all(db, 'SELECT code FROM products').length,
  };
}

export async function syncCatalog(db, config) {
  const { loadConfiguredCatalog, loadSampleCatalog } = await import('./providers.js');
  const provider = catalogProviderName(config);
  try {
    const catalog = await loadConfiguredCatalog(config);
    replaceCatalog(db, catalog);
    return { ok: true, fallback: false };
  } catch (error) {
    console.error('Catalog sync failed:', error.message);
    const cached = all(db, 'SELECT code FROM products').length;
    const message = error.publicMessage || (cached
      ? 'متقدرناش نقرأ الكتالوج من المصدر. النسخة المحفوظة لسه موجودة.'
      : 'متقدرناش نقرأ الشيت، ومفيش نسخة محفوظة على الجهاز.');
    if (cached === 0 && provider === 'sample') {
      const sample = loadSampleCatalog(config.rootDir);
      replaceCatalog(db, sample);
    }
    setMeta(db, 'catalog_error', message);
    return { ok: false, fallback: false, error: message };
  }
}

export async function ensureCatalog(db, config) {
  const count = all(db, 'SELECT code FROM products').length;
  if (count === 0) return syncCatalog(db, config);
  return { ok: true, fallback: false };
}
