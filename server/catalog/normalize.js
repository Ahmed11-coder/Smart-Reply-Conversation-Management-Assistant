import { normalizeCode, toWesternDigits } from '../text.js';

function asText(value) {
  if (value == null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

function keyed(row) {
  const record = {};
  for (const [key, value] of Object.entries(row || {})) {
    record[String(key).trim().toLowerCase()] = value;
  }
  return record;
}

function pick(row, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(row, key)) return row[key];
  }
  return null;
}

function asNumber(value) {
  const text = asText(value);
  if (text == null) return { value: null, invalid: false };
  const normalized = toWesternDigits(text).replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(normalized)) return { value: null, invalid: true };
  const number = Number(normalized);
  if (!Number.isFinite(number) || number <= 0) return { value: null, invalid: true };
  return { value: number, invalid: false };
}

function asStock(value) {
  const text = asText(value);
  if (text == null) return 0;
  const normalized = toWesternDigits(text).replace(/,/g, '');
  const number = Number(normalized);
  if (!Number.isFinite(number)) return null;
  return Math.trunc(number);
}

function asFlag(value, fallback) {
  const text = asText(value);
  if (text == null) return fallback;
  const flag = toWesternDigits(text).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'نعم', 'متاح'].includes(flag)) return true;
  if (['0', 'false', 'no', 'n', 'لا', 'غير متاح', 'خلصان'].includes(flag)) return false;
  return fallback;
}

export function safeImageUrl(value) {
  const text = asText(value);
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    return null;
  }
  return null;
}

function hasContent(row) {
  return Object.values(row).some((value) => asText(value));
}

export function normalizeCatalog(productRows, colorRows) {
  const warnings = [];
  const products = new Map();

  for (const raw of productRows || []) {
    const row = keyed(raw);
    if (!hasContent(row)) continue;
    const code = normalizeCode(pick(row, ['code', 'الكود', 'كود']));
    if (!code) {
      warnings.push('صف منتج من غير كود تم تخطيه.');
      continue;
    }
    if (!/^[A-Z0-9]{2,20}$/.test(code)) {
      warnings.push(`كود غير صالح تم تخطيه: ${code}`);
      continue;
    }
    if (products.has(code)) warnings.push(`كود مكرر، هنعتمد آخر صف: ${code}`);

    const name = asText(pick(row, ['name', 'الاسم', 'اسم', 'اسم المنتج']));
    if (!name) warnings.push(`المنتج ${code} من غير اسم.`);
    const price = asNumber(pick(row, ['price', 'السعر', 'سعر']));
    if (price.invalid) warnings.push(`سعر ${code} مش رقم صالح، فمش هيظهر في الرد.`);
    const weightMin = asNumber(pick(row, ['suitable_weight_min', 'weight_min', 'الوزن من']));
    const weightMax = asNumber(pick(row, ['suitable_weight_max', 'weight_max', 'الوزن إلى', 'الوزن الى']));
    if (weightMin.invalid || weightMax.invalid) warnings.push(`وزن ${code} فيه قيمة غير صالحة.`);
    const imageRaw = asText(pick(row, ['image_url', 'image', 'الصورة']));
    const imageUrl = safeImageUrl(imageRaw);
    if (imageRaw && !imageUrl) warnings.push(`رابط صورة ${code} مش هيتعرض لأنه مش رابط http.`);

    products.set(code, {
      code,
      name: name || code,
      price: price.value,
      material: asText(pick(row, ['material', 'الخامة', 'خامة'])),
      length: asText(pick(row, ['length', 'length_cm', 'الطول'])),
      chestWidth: asText(pick(row, ['chest_width', 'chest', 'عرض الصدر'])),
      weightMin: weightMin.value,
      weightMax: weightMax.value,
      description: (asText(pick(row, ['description', 'الوصف'])) || '').slice(0, 1000) || null,
      imageUrl,
      active: asFlag(pick(row, ['active', 'نشط']), true),
    });
  }

  if (!products.size) {
    const error = new Error('No products found in catalog');
    error.publicMessage = 'المصدر مفيهوش منتجات صالحة.';
    throw error;
  }

  const colors = new Map();
  for (const raw of colorRows || []) {
    const row = keyed(raw);
    if (!hasContent(row)) continue;
    const productCode = normalizeCode(pick(row, ['product_code', 'code', 'كود المنتج', 'الكود', 'كود']));
    const colorName = asText(pick(row, ['color_name', 'color', 'اللون', 'لون']));
    if (!productCode || !colorName) {
      warnings.push('صف لون ناقص الكود أو اسم اللون تم تخطيه.');
      continue;
    }
    if (!products.has(productCode)) {
      warnings.push(`اللون ${colorName} مرتبط بكود مش موجود: ${productCode}`);
      continue;
    }
    const stock = asStock(pick(row, ['stock_quantity', 'stock', 'الكمية', 'المخزون']));
    if (stock == null) {
      warnings.push(`كمية لون ${colorName} للمنتج ${productCode} مش رقم.`);
      continue;
    }
    let quantity = stock;
    if (quantity < 0) {
      warnings.push(`كمية سالبة للون ${colorName} اتحسبت صفر.`);
      quantity = 0;
    }
    const key = `${productCode}::${colorName}`;
    if (colors.has(key)) warnings.push(`لون مكرر، هنعتمد آخر صف: ${productCode} ${colorName}`);
    colors.set(key, {
      productCode,
      colorName,
      stock: quantity,
      available: asFlag(pick(row, ['is_available', 'available', 'متاح']), quantity > 0),
    });
  }

  return {
    products: [...products.values()],
    colors: [...colors.values()],
    warnings,
  };
}
