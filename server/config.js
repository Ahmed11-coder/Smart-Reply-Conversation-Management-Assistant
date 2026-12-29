import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadEnvFile(file = path.join(rootDir, '.env')) {
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] == null) process.env[key] = value;
  }
}

export function loadConfig() {
  loadEnvFile();
  const databasePath = process.env.DATABASE_PATH
    ? path.resolve(rootDir, process.env.DATABASE_PATH)
    : path.join(rootDir, 'data', 'kenze.sqlite');
  return {
    rootDir,
    port: Number(process.env.PORT || 3000),
    databasePath,
    appPassword: process.env.APP_PASSWORD || '',
    seedDemo: process.env.SEED_DEMO !== 'false',
    messagingMode: process.env.MESSAGING_MODE || 'simulated',
    appsScriptUrl: (process.env.APPS_SCRIPT_CATALOG_URL || '').trim(),
    googleSheetId: (process.env.GOOGLE_SHEET_ID || '').trim(),
    productsSheet: process.env.GOOGLE_PRODUCTS_SHEET || 'Products',
    colorsSheet: process.env.GOOGLE_COLORS_SHEET || 'Colors',
  };
}

export function catalogProviderName(config) {
  if (config.appsScriptUrl) return 'apps_script';
  if (config.googleSheetId) return 'google_sheet';
  return 'sample';
}
