import { normalizeCode, toWesternDigits } from '../text.js';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function numericPart(code) {
  const match = normalizeCode(code).match(/(\d{2,6})$/);
  return match ? match[1] : null;
}

/**
 * Letter codes are matched as tokens (KZ-101, KZ 101, kz101).
 * A bare number matches only when it is the whole message, or written as "كود 101",
 * and only when that number maps to one catalog product. This avoids treating
 * building numbers and phone fragments as product codes.
 */
export function detectProductCodes(text, catalogCodes) {
  const source = String(text ?? '');
  const western = toWesternDigits(source);
  const compact = western.toUpperCase().replace(/KZ\s*[-_]?\s*(\d{2,6})/g, 'KZ$1');
  const knownByNorm = new Map(catalogCodes.map((code) => [normalizeCode(code), code]));
  const numericToCodes = new Map();
  for (const code of catalogCodes) {
    const digits = numericPart(code);
    if (!digits) continue;
    const list = numericToCodes.get(digits) || [];
    list.push(code);
    numericToCodes.set(digits, list);
  }

  const found = new Map();
  const codesByLength = [...catalogCodes].sort((a, b) => normalizeCode(b).length - normalizeCode(a).length);
  for (const code of codesByLength) {
    const norm = normalizeCode(code);
    if (!/[A-Z]/.test(norm)) continue;
    const pattern = new RegExp(`(?:^|[^A-Z0-9])${escapeRegExp(norm)}(?=$|[^A-Z0-9])`);
    const index = compact.search(pattern);
    if (index >= 0) found.set(code, index);
  }

  const unknown = [];
  const ambiguous = [];
  const remember = (list, token) => {
    if (!list.includes(token)) list.push(token);
  };

  const codePattern = /(?:^|[^A-Z0-9])(KZ\d{2,6})(?=$|[^A-Z0-9])/g;
  let match;
  while ((match = codePattern.exec(compact))) {
    if (!knownByNorm.has(match[1])) remember(unknown, match[1]);
  }

  const wordPattern = /(?:كود|code)\s*[:\-]?\s*(\d{2,6})/gi;
  while ((match = wordPattern.exec(western))) {
    const list = numericToCodes.get(match[1]) || [];
    if (list.length === 1) {
      if (!found.has(list[0])) found.set(list[0], match.index);
    } else if (list.length > 1) remember(ambiguous, match[1]);
    else remember(unknown, match[1]);
  }

  const whole = western.trim();
  if (/^\d{2,6}$/.test(whole)) {
    const list = numericToCodes.get(whole) || [];
    if (list.length === 1) {
      if (!found.has(list[0])) found.set(list[0], 0);
    } else if (list.length > 1) remember(ambiguous, whole);
    else remember(unknown, whole);
  }

  return {
    known: [...found.entries()].sort((a, b) => a[1] - b[1]).map(([code]) => code),
    unknown,
    ambiguous,
  };
}

export function resolveCatalogCode(input, catalogCodes) {
  const norm = normalizeCode(input);
  if (!norm) return null;
  return catalogCodes.find((code) => normalizeCode(code) === norm) || null;
}
