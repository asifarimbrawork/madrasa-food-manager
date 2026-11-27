import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function createDatabase(dbPath) {
  const resolvedPath = dbPath || process.env.DB_PATH || path.join(process.cwd(), 'data', 'madrasa.db');
  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS usthads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      upi_id TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS families (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      house_name TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      landmark TEXT NOT NULL DEFAULT '',
      maps_url TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS saved_hotels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      location TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS weekly_schedule (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
      meal_slot TEXT NOT NULL CHECK (meal_slot IN ('morning', 'noon', 'night')),
      source_type TEXT NOT NULL CHECK (source_type IN ('home', 'hotel', 'madrasa')),
      family_id INTEGER REFERENCES families(id) ON DELETE SET NULL,
      notes TEXT NOT NULL DEFAULT '',
      UNIQUE(day_of_week, meal_slot)
    );

    CREATE TABLE IF NOT EXISTS meals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meal_date TEXT NOT NULL,
      meal_slot TEXT NOT NULL CHECK (meal_slot IN ('morning', 'noon', 'night')),
      source_type TEXT NOT NULL CHECK (source_type IN ('home', 'hotel', 'madrasa')),
      family_id INTEGER REFERENCES families(id) ON DELETE SET NULL,
      headcount INTEGER NOT NULL DEFAULT 1,
      attending_usthad_ids TEXT NOT NULL DEFAULT '[]',
      count_notified INTEGER NOT NULL DEFAULT 0,
      count_notified_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(meal_date, meal_slot)
    );

    CREATE TABLE IF NOT EXISTS hotel_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
      hotel_name TEXT NOT NULL DEFAULT 'Hotel',
      amount REAL NOT NULL CHECK (amount >= 0),
      paid_by_usthad_id INTEGER NOT NULL REFERENCES usthads(id) ON DELETE RESTRICT,
      covered_count INTEGER NOT NULL DEFAULT 1,
      covered_usthad_ids TEXT NOT NULL DEFAULT '[]',
      family_informed INTEGER NOT NULL DEFAULT 0,
      family_informed_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reimbursements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      received_by_type TEXT NOT NULL DEFAULT 'food_secretary' CHECK (received_by_type IN ('food_secretary', 'usthad')),
      received_by_usthad_id INTEGER REFERENCES usthads(id) ON DELETE RESTRICT,
      amount REAL NOT NULL CHECK (amount > 0),
      payment_date TEXT NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'UPI / GPay',
      expense_id INTEGER REFERENCES hotel_expenses(id) ON DELETE SET NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS usthad_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_type TEXT NOT NULL DEFAULT 'food_secretary' CHECK (from_type IN ('food_secretary', 'usthad')),
      from_usthad_id INTEGER REFERENCES usthads(id) ON DELETE RESTRICT,
      to_usthad_id INTEGER NOT NULL REFERENCES usthads(id) ON DELETE RESTRICT,
      amount REAL NOT NULL CHECK (amount > 0),
      transfer_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe migration for any existing DB created before Food Secretary columns existed
  migrateIfNeeded(db);

  const defaultSettings = {
    madrasa_name: 'Madrasa Food Manager',
    currency_symbol: '₹',
    food_secretary_name: 'Food Secretary',
    food_secretary_phone: '',
    food_secretary_upi: '',
    app_pin: '',
    secretary_pin: '',
  };
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }

  return db;
}

function migrateIfNeeded(db) {
  const reimbCols = db.prepare('PRAGMA table_info(reimbursements)').all();
  if (!reimbCols.some((c) => c.name === 'received_by_type')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(`
      CREATE TABLE reimbursements_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        received_by_type TEXT NOT NULL DEFAULT 'food_secretary' CHECK (received_by_type IN ('food_secretary', 'usthad')),
        received_by_usthad_id INTEGER REFERENCES usthads(id) ON DELETE RESTRICT,
        amount REAL NOT NULL CHECK (amount > 0),
        payment_date TEXT NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'UPI / GPay',
        expense_id INTEGER REFERENCES hotel_expenses(id) ON DELETE SET NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO reimbursements_new (id, family_id, received_by_type, received_by_usthad_id, amount, payment_date, payment_method, expense_id, notes, created_at)
      SELECT id, family_id, CASE WHEN received_by_usthad_id IS NULL THEN 'food_secretary' ELSE 'usthad' END, received_by_usthad_id, amount, payment_date, payment_method, expense_id, notes, created_at FROM reimbursements;
      DROP TABLE reimbursements;
      ALTER TABLE reimbursements_new RENAME TO reimbursements;
    `);
    db.exec('PRAGMA foreign_keys = ON;');
  }

  const transferCols = db.prepare('PRAGMA table_info(usthad_transfers)').all();
  if (!transferCols.some((c) => c.name === 'from_type')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(`
      CREATE TABLE usthad_transfers_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_type TEXT NOT NULL DEFAULT 'food_secretary' CHECK (from_type IN ('food_secretary', 'usthad')),
        from_usthad_id INTEGER REFERENCES usthads(id) ON DELETE RESTRICT,
        to_usthad_id INTEGER NOT NULL REFERENCES usthads(id) ON DELETE RESTRICT,
        amount REAL NOT NULL CHECK (amount > 0),
        transfer_date TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO usthad_transfers_new (id, from_type, from_usthad_id, to_usthad_id, amount, transfer_date, notes, created_at)
      SELECT id, 'usthad', from_usthad_id, to_usthad_id, amount, transfer_date, notes, created_at FROM usthad_transfers;
      DROP TABLE usthad_transfers;
      ALTER TABLE usthad_transfers_new RENAME TO usthad_transfers;
    `);
    db.exec('PRAGMA foreign_keys = ON;');
  }
}
