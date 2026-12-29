import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price REAL,
  material TEXT,
  length_cm TEXT,
  chest_width_cm TEXT,
  suitable_weight_min REAL,
  suitable_weight_max REAL,
  description TEXT,
  image_url TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS product_colors (
  product_code TEXT NOT NULL,
  color_name TEXT NOT NULL,
  stock_quantity INTEGER NOT NULL,
  is_available INTEGER NOT NULL,
  PRIMARY KEY (product_code, color_name),
  FOREIGN KEY (product_code) REFERENCES products(code)
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  external_id TEXT,
  channel TEXT NOT NULL DEFAULT 'simulated',
  stage TEXT NOT NULL DEFAULT 'new',
  unread INTEGER NOT NULL DEFAULT 0,
  important INTEGER NOT NULL DEFAULT 0,
  snoozed_until TEXT,
  last_message_preview TEXT,
  last_message_at TEXT,
  last_direction TEXT,
  last_inbound_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  body TEXT NOT NULL,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('received', 'simulated_saved', 'failed')),
  adapter TEXT NOT NULL,
  sent_via_facebook INTEGER NOT NULL DEFAULT 0 CHECK (sent_via_facebook = 0),
  client_message_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id)
);

CREATE TABLE IF NOT EXISTS conversation_products (
  conversation_id TEXT NOT NULL,
  product_code TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('auto', 'manual')),
  removed INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (conversation_id, product_code),
  FOREIGN KEY (conversation_id) REFERENCES conversations(id)
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id)
);

CREATE TABLE IF NOT EXISTS stage_events (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id)
);

CREATE TABLE IF NOT EXISTS reply_templates (
  id TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notes_conversation ON notes(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_conversation ON stage_events(conversation_id, created_at);
`;

function plain(row) {
  if (!row) return null;
  return JSON.parse(JSON.stringify(row));
}

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 3000');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);
  return db;
}

export function all(db, sql, params = []) {
  return db.prepare(sql).all(...params).map((row) => plain(row));
}

export function get(db, sql, params = []) {
  return plain(db.prepare(sql).get(...params));
}

export function run(db, sql, params = []) {
  return db.prepare(sql).run(...params);
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already closed */
    }
    throw error;
  }
}

export function setMeta(db, key, value) {
  run(
    db,
    `INSERT INTO meta(key, value) VALUES(?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value ?? ''],
  );
}

export function getMeta(db, key) {
  return get(db, 'SELECT value FROM meta WHERE key = ?', [key])?.value ?? null;
}
