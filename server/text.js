export function toWesternDigits(value) {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
}

export function foldArabic(value) {
  return toWesternDigits(value)
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u0652]/g, '')
    .toLowerCase();
}

export function normalizeCode(value) {
  return toWesternDigits(value).toUpperCase().replace(/[\s\-_]/g, '').trim();
}

export function mentionsPhrase(text, phrase) {
  const haystack = foldArabic(text);
  const needle = foldArabic(phrase).replace(/^ال/, '');
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(?:ال)?${escaped}(?=$|[^\\p{L}\\p{N}])`, 'u');
  return pattern.test(haystack);
}

export function nowIso() {
  return new Date().toISOString();
}

export function previewText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
}
