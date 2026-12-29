import fs from 'fs';
import path from 'path';
import { catalogProviderName } from '../config.js';
import { parseCsv, rowsToObjects } from './csv.js';
import { normalizeCatalog } from './normalize.js';

function samplePaths(rootDir) {
  return {
    products: path.join(rootDir, 'sample-data', 'Products.csv'),
    colors: path.join(rootDir, 'sample-data', 'Colors.csv'),
  };
}

export function loadSampleCatalog(rootDir) {
  const files = samplePaths(rootDir);
  const products = rowsToObjects(parseCsv(fs.readFileSync(files.products, 'utf8')));
  const colors = rowsToObjects(parseCsv(fs.readFileSync(files.colors, 'utf8')));
  return { ...normalizeCatalog(products, colors), source: 'sample' };
}

async function readText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'follow' });
  if (!response.ok) {
    const error = new Error(`Catalog request failed (${response.status})`);
    error.publicMessage = 'متقدرناش نقرأ الكتالوج من المصدر.';
    throw error;
  }
  const text = await response.text();
  if (/<!doctype html|<html/i.test(text)) {
    const error = new Error('Catalog source returned HTML');
    error.publicMessage = 'المصدر مش متاح للقراءة. اتأكدي إن الشيت منشور أو رابط Apps Script صحيح.';
    throw error;
  }
  return text;
}

export async function loadAppsScriptCatalog(url) {
  const text = (await readText(url)).replace(/^\)\]\}',?\s*/, '');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const error = new Error('Apps Script did not return JSON');
    error.publicMessage = 'رد جوجل مش بصيغة مفهومة.';
    throw error;
  }
  if (!Array.isArray(data.products) || !Array.isArray(data.colors)) {
    const error = new Error('Apps Script payload is missing products or colors');
    error.publicMessage = 'ملف الشيت لازم يرجع المنتجات والألوان.';
    throw error;
  }
  return { ...normalizeCatalog(data.products, data.colors), source: 'apps_script' };
}

export async function loadGoogleSheetCatalog(config) {
  const loadSheet = async (sheetName) => {
    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(config.googleSheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`;
    return rowsToObjects(parseCsv(await readText(url)));
  };
  const products = await loadSheet(config.productsSheet);
  const colors = await loadSheet(config.colorsSheet);
  return { ...normalizeCatalog(products, colors), source: 'google_sheet' };
}

export async function loadConfiguredCatalog(config) {
  const provider = catalogProviderName(config);
  if (provider === 'apps_script') return loadAppsScriptCatalog(config.appsScriptUrl);
  if (provider === 'google_sheet') return loadGoogleSheetCatalog(config);
  return loadSampleCatalog(config.rootDir);
}
