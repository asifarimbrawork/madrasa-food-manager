import express from 'express';
import { computeLedgerSummary, safeParseJsonArray } from './ledger.js';

const MEAL_SLOTS = ['morning', 'noon', 'night'];
const SOURCE_TYPES = ['home', 'hotel', 'madrasa'];

export function extractLatLngFromMapsUrl(url) {
  if (!url || typeof url !== 'string') return { lat: null, lng: null };
  // Matches @lat,lng or q=lat,lng or ll=lat,lng or ?query=lat,lng
  const patterns = [
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|query|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /(-?\d{1,2}\.\d{4,}),\s*(-?\d{1,3}\.\d{4,})/,
  ];
  for (const re of patterns) {
    const match = url.match(re);
    if (match) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }
  }
  return { lat: null, lng: null };
}

function getMealDetailRows(db, mealDate) {
  const activeUsthads = db.prepare('SELECT id FROM usthads WHERE is_active = 1 ORDER BY id ASC').all();
  const activeIds = activeUsthads.map((u) => u.id);

  const dayOfWeek = new Date(`${mealDate}T00:00:00Z`).getUTCDay();
  const scheduleRows = db.prepare('SELECT * FROM weekly_schedule WHERE day_of_week = ?').all(dayOfWeek);
  const scheduleBySlot = new Map(scheduleRows.map((s) => [s.meal_slot, s]));

  const mealRows = db.prepare('SELECT * FROM meals WHERE meal_date = ?').all(mealDate);
  const mealBySlot = new Map(mealRows.map((m) => [m.meal_slot, m]));

  const ledger = computeLedgerSummary(db, mealDate);
  const expenseById = new Map(ledger.expenses.map((e) => [e.id, e]));

  return MEAL_SLOTS.map((slot) => {
    const existing = mealBySlot.get(slot);
    if (existing) {
      const rawExpenses = db
        .prepare('SELECT id FROM hotel_expenses WHERE meal_id = ? ORDER BY id ASC')
        .all(existing.id);
      const expenses = rawExpenses.map((row) => expenseById.get(row.id)).filter(Boolean);
      const totalHotelAmount = expenses.reduce((s, e) => s + Number(e.amount), 0);
      return {
        ...existing,
        attending_usthad_ids: safeParseJsonArray(existing.attending_usthad_ids),
        is_template: false,
        expenses,
        total_hotel_amount: Math.round((totalHotelAmount + Number.EPSILON) * 100) / 100,
      };
    }

    const tmpl = scheduleBySlot.get(slot);
    return {
      id: null,
      meal_date: mealDate,
      meal_slot: slot,
      source_type: tmpl ? tmpl.source_type : 'madrasa',
      family_id: tmpl ? tmpl.family_id : null,
      headcount: activeIds.length || 1,
      attending_usthad_ids: activeIds,
      count_notified: 0,
      count_notified_at: null,
      notes: tmpl ? tmpl.notes : '',
      is_template: true,
      expenses: [],
      total_hotel_amount: 0,
    };
  });
}

function ensureMealRow(db, mealDate, mealSlot, overrides = {}) {
  if (!MEAL_SLOTS.includes(mealSlot)) {
    throw new Error('Invalid meal_slot');
  }
  const existing = db
    .prepare('SELECT * FROM meals WHERE meal_date = ? AND meal_slot = ?')
    .get(mealDate, mealSlot);

  if (existing) {
    return existing;
  }

  const activeUsthads = db.prepare('SELECT id FROM usthads WHERE is_active = 1 ORDER BY id ASC').all();
  const activeIds = activeUsthads.map((u) => u.id);
  const dayOfWeek = new Date(`${mealDate}T00:00:00Z`).getUTCDay();
  const tmpl = db
    .prepare('SELECT * FROM weekly_schedule WHERE day_of_week = ? AND meal_slot = ?')
    .get(dayOfWeek, mealSlot);

  const sourceType = overrides.source_type || (tmpl ? tmpl.source_type : 'madrasa');
  const familyId = overrides.family_id !== undefined ? overrides.family_id : tmpl ? tmpl.family_id : null;
  const attendingIds = overrides.attending_usthad_ids || activeIds;
  const headcount = overrides.headcount ?? (attendingIds.length || 1);
  const notes = overrides.notes ?? (tmpl ? tmpl.notes : '');

  const info = db
    .prepare(
      `INSERT INTO meals (meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(mealDate, mealSlot, sourceType, familyId || null, headcount, JSON.stringify(attendingIds), notes);

  return db.prepare('SELECT * FROM meals WHERE id = ?').get(info.lastInsertRowid);
}

export function createApp(db) {
  const app = express();
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/bootstrap', (req, res) => {
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : new Date().toISOString().slice(0, 10);

    const settingsRows = db.prepare('SELECT key, value FROM settings').all();
    const settings = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));
    const savedHotels = db.prepare('SELECT * FROM saved_hotels ORDER BY name ASC').all();
    const weeklySchedule = db
      .prepare('SELECT * FROM weekly_schedule ORDER BY day_of_week ASC, meal_slot ASC')
      .all();
    const ledger = computeLedgerSummary(db, date);
    const meals = getMealDetailRows(db, date);

    res.json({
      date,
      settings,
      saved_hotels: savedHotels,
      weekly_schedule: weeklySchedule,
      meals,
      ledger,
    });
  });

  // Settings
  app.put('/api/settings', (req, res) => {
    const allowed = [
      'madrasa_name',
      'currency_symbol',
      'food_secretary_name',
      'food_secretary_phone',
      'food_secretary_upi',
      'app_pin',
      'secretary_pin',
    ];
    const upsert = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        upsert.run(key, String(req.body[key]).trim());
      }
    }
    const rows = db.prepare('SELECT key, value FROM settings').all();
    res.json(Object.fromEntries(rows.map((r) => [r.key, r.value])));
  });

  // Usthads
  app.post('/api/usthads', (req, res) => {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Usthad name is required' });
    const phone = String(req.body.phone || '').trim();
    const upiId = String(req.body.upi_id || '').trim();

    const info = db
      .prepare('INSERT INTO usthads (name, phone, upi_id, is_active) VALUES (?, ?, ?, 1)')
      .run(name, phone, upiId);
    const created = db.prepare('SELECT * FROM usthads WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json(created);
  });

  app.put('/api/usthads/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM usthads WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Usthad not found' });

    const name = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
    if (!name) return res.status(400).json({ error: 'Usthad name is required' });
    const phone = req.body.phone !== undefined ? String(req.body.phone).trim() : existing.phone;
    const upiId = req.body.upi_id !== undefined ? String(req.body.upi_id).trim() : existing.upi_id;
    const isActive = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

    db.prepare('UPDATE usthads SET name = ?, phone = ?, upi_id = ?, is_active = ? WHERE id = ?').run(
      name,
      phone,
      upiId,
      isActive,
      id
    );
    res.json(db.prepare('SELECT * FROM usthads WHERE id = ?').get(id));
  });

  app.delete('/api/usthads/:id', (req, res) => {
    const id = Number(req.params.id);
    const usedInExpenses = db.prepare('SELECT COUNT(*) AS c FROM hotel_expenses WHERE paid_by_usthad_id = ?').get(id).c;
    const usedInReimbs = db.prepare('SELECT COUNT(*) AS c FROM reimbursements WHERE received_by_usthad_id = ?').get(id).c;
    const usedInTransfers = db
      .prepare('SELECT COUNT(*) AS c FROM usthad_transfers WHERE from_usthad_id = ? OR to_usthad_id = ?')
      .get(id, id).c;

    if (usedInExpenses + usedInReimbs + usedInTransfers > 0) {
      db.prepare('UPDATE usthads SET is_active = 0 WHERE id = ?').run(id);
      return res.json({ deactivated: true });
    }
    db.prepare('DELETE FROM usthads WHERE id = ?').run(id);
    res.json({ deleted: true });
  });

  // Families (Houses)
  app.post('/api/families', (req, res) => {
    const houseName = String(req.body.house_name || '').trim();
    if (!houseName) return res.status(400).json({ error: 'House / family name is required' });

    const mapsUrl = String(req.body.maps_url || '').trim();
    const extracted = extractLatLngFromMapsUrl(mapsUrl);
    const latitude = req.body.latitude !== undefined && req.body.latitude !== '' && req.body.latitude !== null
      ? Number(req.body.latitude)
      : extracted.lat;
    const longitude = req.body.longitude !== undefined && req.body.longitude !== '' && req.body.longitude !== null
      ? Number(req.body.longitude)
      : extracted.lng;

    const finalMapsUrl =
      mapsUrl || (latitude != null && longitude != null ? `https://maps.google.com/?q=${latitude},${longitude}` : '');

    const info = db
      .prepare(
        `INSERT INTO families (house_name, contact_name, phone, address, landmark, maps_url, latitude, longitude, notes, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        houseName,
        String(req.body.contact_name || '').trim(),
        String(req.body.phone || '').trim(),
        String(req.body.address || '').trim(),
        String(req.body.landmark || '').trim(),
        finalMapsUrl,
        Number.isFinite(latitude) ? latitude : null,
        Number.isFinite(longitude) ? longitude : null,
        String(req.body.notes || '').trim()
      );
    res.status(201).json(db.prepare('SELECT * FROM families WHERE id = ?').get(info.lastInsertRowid));
  });

  app.put('/api/families/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM families WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Family not found' });

    const houseName = req.body.house_name !== undefined ? String(req.body.house_name).trim() : existing.house_name;
    if (!houseName) return res.status(400).json({ error: 'House / family name is required' });

    const mapsUrl = req.body.maps_url !== undefined ? String(req.body.maps_url).trim() : existing.maps_url;
    const extracted = extractLatLngFromMapsUrl(mapsUrl);

    let latitude = existing.latitude;
    if (req.body.latitude !== undefined) {
      latitude = req.body.latitude === '' || req.body.latitude === null ? extracted.lat : Number(req.body.latitude);
    } else if (extracted.lat != null && mapsUrl !== existing.maps_url) {
      latitude = extracted.lat;
    }

    let longitude = existing.longitude;
    if (req.body.longitude !== undefined) {
      longitude = req.body.longitude === '' || req.body.longitude === null ? extracted.lng : Number(req.body.longitude);
    } else if (extracted.lng != null && mapsUrl !== existing.maps_url) {
      longitude = extracted.lng;
    }

    const finalMapsUrl =
      mapsUrl || (latitude != null && longitude != null ? `https://maps.google.com/?q=${latitude},${longitude}` : '');

    db.prepare(
      `UPDATE families
       SET house_name = ?, contact_name = ?, phone = ?, address = ?, landmark = ?, maps_url = ?, latitude = ?, longitude = ?, notes = ?, is_active = ?
       WHERE id = ?`
    ).run(
      houseName,
      req.body.contact_name !== undefined ? String(req.body.contact_name).trim() : existing.contact_name,
      req.body.phone !== undefined ? String(req.body.phone).trim() : existing.phone,
      req.body.address !== undefined ? String(req.body.address).trim() : existing.address,
      req.body.landmark !== undefined ? String(req.body.landmark).trim() : existing.landmark,
      finalMapsUrl,
      Number.isFinite(latitude) ? latitude : null,
      Number.isFinite(longitude) ? longitude : null,
      req.body.notes !== undefined ? String(req.body.notes).trim() : existing.notes,
      req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active,
      id
    );
    res.json(db.prepare('SELECT * FROM families WHERE id = ?').get(id));
  });

  app.delete('/api/families/:id', (req, res) => {
    const id = Number(req.params.id);
    const usedExpenses = db
      .prepare('SELECT COUNT(*) AS c FROM hotel_expenses he JOIN meals m ON m.id = he.meal_id WHERE m.family_id = ?')
      .get(id).c;
    const usedReimbs = db.prepare('SELECT COUNT(*) AS c FROM reimbursements WHERE family_id = ?').get(id).c;
    if (usedExpenses + usedReimbs > 0) {
      db.prepare('UPDATE families SET is_active = 0 WHERE id = ?').run(id);
      return res.json({ deactivated: true });
    }
    db.prepare('DELETE FROM families WHERE id = ?').run(id);
    res.json({ deleted: true });
  });

  // Saved Hotels
  app.post('/api/saved-hotels', (req, res) => {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Hotel name is required' });
    db.prepare(
      `INSERT INTO saved_hotels (name, location, phone) VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET location = excluded.location, phone = excluded.phone`
    ).run(name, String(req.body.location || '').trim(), String(req.body.phone || '').trim());
    res.status(201).json(db.prepare('SELECT * FROM saved_hotels WHERE name = ?').get(name));
  });

  app.delete('/api/saved-hotels/:id', (req, res) => {
    db.prepare('DELETE FROM saved_hotels WHERE id = ?').run(Number(req.params.id));
    res.json({ deleted: true });
  });

  // Weekly Schedule
  app.put('/api/weekly-schedule', (req, res) => {
    const dayOfWeek = Number(req.body.day_of_week);
    const mealSlot = String(req.body.meal_slot || '');
    const sourceType = String(req.body.source_type || '');
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
      return res.status(400).json({ error: 'Invalid day_of_week' });
    }
    if (!MEAL_SLOTS.includes(mealSlot) || !SOURCE_TYPES.includes(sourceType)) {
      return res.status(400).json({ error: 'Invalid meal_slot or source_type' });
    }
    const familyId = req.body.family_id ? Number(req.body.family_id) : null;
    const notes = String(req.body.notes || '').trim();

    db.prepare(
      `INSERT INTO weekly_schedule (day_of_week, meal_slot, source_type, family_id, notes)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day_of_week, meal_slot) DO UPDATE SET
         source_type = excluded.source_type,
         family_id = excluded.family_id,
         notes = excluded.notes`
    ).run(dayOfWeek, mealSlot, sourceType, familyId, notes);

    res.json(
      db
        .prepare('SELECT * FROM weekly_schedule WHERE day_of_week = ? AND meal_slot = ?')
        .get(dayOfWeek, mealSlot)
    );
  });

  // Meals
  app.put('/api/meals', (req, res) => {
    const mealDate = String(req.body.meal_date || '');
    const mealSlot = String(req.body.meal_slot || '');
    const sourceType = String(req.body.source_type || '');

    if (!/^\d{4}-\d{2}-\d{2}$/.test(mealDate)) {
      return res.status(400).json({ error: 'Invalid meal_date' });
    }
    if (!MEAL_SLOTS.includes(mealSlot) || !SOURCE_TYPES.includes(sourceType)) {
      return res.status(400).json({ error: 'Invalid meal_slot or source_type' });
    }

    const attendingIds = Array.isArray(req.body.attending_usthad_ids)
      ? req.body.attending_usthad_ids.map(Number).filter(Number.isFinite)
      : [];
    const headcount = Math.max(
      0,
      Number(req.body.headcount !== undefined ? req.body.headcount : attendingIds.length || 1)
    );
    const familyId = req.body.family_id ? Number(req.body.family_id) : null;
    const notes = String(req.body.notes || '').trim();
    const countNotified = req.body.count_notified ? 1 : 0;

    const existing = db
      .prepare('SELECT * FROM meals WHERE meal_date = ? AND meal_slot = ?')
      .get(mealDate, mealSlot);

    if (existing) {
      db.prepare(
        `UPDATE meals
         SET source_type = ?, family_id = ?, headcount = ?, attending_usthad_ids = ?,
             count_notified = ?, count_notified_at = CASE WHEN ? = 1 AND count_notified = 0 THEN datetime('now') ELSE count_notified_at END,
             notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        sourceType,
        familyId,
        headcount,
        JSON.stringify(attendingIds),
        countNotified,
        countNotified,
        notes,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO meals (meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, count_notified, count_notified_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END, ?)`
      ).run(
        mealDate,
        mealSlot,
        sourceType,
        familyId,
        headcount,
        JSON.stringify(attendingIds),
        countNotified,
        countNotified,
        notes
      );
    }

    const updatedMeals = getMealDetailRows(db, mealDate);
    res.json(updatedMeals.find((m) => m.meal_slot === mealSlot));
  });

  app.post('/api/meals/swap', (req, res) => {
    const fromDate = String(req.body.from_date || '');
    const fromSlot = String(req.body.from_slot || '');
    const toDate = String(req.body.to_date || '');
    const toSlot = String(req.body.to_slot || '');
    const mode = req.body.mode === 'move' ? 'move' : 'swap';

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(toDate) ||
      !MEAL_SLOTS.includes(fromSlot) ||
      !MEAL_SLOTS.includes(toSlot)
    ) {
      return res.status(400).json({ error: 'Valid source and target date/meal are required' });
    }
    if (fromDate === toDate && fromSlot === toSlot) {
      return res.status(400).json({ error: 'Choose a different date or meal slot' });
    }

    const fromMeal = ensureMealRow(db, fromDate, fromSlot);
    const toMeal = ensureMealRow(db, toDate, toSlot);

    if (mode === 'swap') {
      db.prepare(`UPDATE meals SET source_type = ?, family_id = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
        toMeal.source_type,
        toMeal.family_id,
        appendNote(fromMeal.notes, `Swapped with ${toDate} (${toSlot})`),
        fromMeal.id
      );
      db.prepare(`UPDATE meals SET source_type = ?, family_id = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
        fromMeal.source_type,
        fromMeal.family_id,
        appendNote(toMeal.notes, `Swapped with ${fromDate} (${fromSlot})`),
        toMeal.id
      );
    } else {
      const replacementSource = SOURCE_TYPES.includes(req.body.replacement_source_type)
        ? req.body.replacement_source_type
        : 'hotel';
      const replacementFamilyId = req.body.replacement_family_id ? Number(req.body.replacement_family_id) : null;

      db.prepare(`UPDATE meals SET source_type = ?, family_id = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
        fromMeal.source_type,
        fromMeal.family_id,
        appendNote(toMeal.notes, `Moved from ${fromDate} (${fromSlot})`),
        toMeal.id
      );
      db.prepare(`UPDATE meals SET source_type = ?, family_id = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
        replacementSource,
        replacementFamilyId,
        appendNote(fromMeal.notes, `Moved to ${toDate} (${toSlot})`),
        fromMeal.id
      );
    }

    res.json({ ok: true });
  });

  app.post('/api/meals/:date/:slot/notify-count', (req, res) => {
    const mealDate = req.params.date;
    const mealSlot = req.params.slot;
    const meal = ensureMealRow(db, mealDate, mealSlot, {
      source_type: req.body.source_type,
      family_id: req.body.family_id,
      headcount: req.body.headcount,
      attending_usthad_ids: req.body.attending_usthad_ids,
    });
    db.prepare(
      `UPDATE meals SET count_notified = 1, count_notified_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(meal.id);

    const updatedMeals = getMealDetailRows(db, mealDate);
    res.json(updatedMeals.find((m) => m.meal_slot === mealSlot));
  });

  // Hotel Expenses
  app.post('/api/hotel-expenses', (req, res) => {
    const mealDate = String(req.body.meal_date || '');
    const mealSlot = String(req.body.meal_slot || '');
    const hotelName = String(req.body.hotel_name || '').trim() || 'Hotel';
    const amount = Number(req.body.amount);
    const paidByUsthadId = Number(req.body.paid_by_usthad_id);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(mealDate) || !MEAL_SLOTS.includes(mealSlot)) {
      return res.status(400).json({ error: 'Valid meal_date and meal_slot are required' });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Amount must be greater than 0' });
    }
    if (!Number.isInteger(paidByUsthadId)) {
      return res.status(400).json({ error: 'Payer Usthad is required' });
    }

    const meal = ensureMealRow(db, mealDate, mealSlot, {
      source_type: 'hotel',
      family_id: req.body.family_id !== undefined ? (req.body.family_id ? Number(req.body.family_id) : null) : undefined,
      headcount: req.body.headcount,
      attending_usthad_ids: req.body.attending_usthad_ids,
    });

    // Ensure meal is set to hotel and family_id synced if passed
    if (meal.source_type !== 'hotel' || req.body.family_id !== undefined) {
      const nextFamilyId = req.body.family_id !== undefined ? (req.body.family_id ? Number(req.body.family_id) : null) : meal.family_id;
      db.prepare(`UPDATE meals SET source_type = 'hotel', family_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
        nextFamilyId,
        meal.id
      );
    }

    const coveredIds = Array.isArray(req.body.covered_usthad_ids)
      ? req.body.covered_usthad_ids.map(Number).filter(Number.isFinite)
      : [];
    const coveredCount = Math.max(1, Number(req.body.covered_count || coveredIds.length || 1));
    const familyInformed = req.body.family_informed ? 1 : 0;
    const notes = String(req.body.notes || '').trim();

    const info = db
      .prepare(
        `INSERT INTO hotel_expenses (meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed, family_informed_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END, ?)`
      )
      .run(
        meal.id,
        hotelName,
        amount,
        paidByUsthadId,
        coveredCount,
        JSON.stringify(coveredIds),
        familyInformed,
        familyInformed,
        notes
      );

    // Save hotel name for quick reuse
    if (hotelName && hotelName.toLowerCase() !== 'hotel') {
      db.prepare('INSERT OR IGNORE INTO saved_hotels (name) VALUES (?)').run(hotelName);
    }

    res.status(201).json({ id: info.lastInsertRowid, meal_id: meal.id });
  });

  app.post('/api/hotel-expenses/bulk', (req, res) => {
    const mealDate = String(req.body.meal_date || '');
    const mealSlot = String(req.body.meal_slot || '');
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(mealDate) || !MEAL_SLOTS.includes(mealSlot)) {
      return res.status(400).json({ error: 'Valid meal_date and meal_slot are required' });
    }
    const validItems = items.filter((it) => Number(it.amount) > 0 && Number.isInteger(Number(it.paid_by_usthad_id)));
    if (validItems.length === 0) {
      return res.status(400).json({ error: 'Enter at least one valid hotel bill amount' });
    }

    const meal = ensureMealRow(db, mealDate, mealSlot, {
      source_type: 'hotel',
      family_id: req.body.family_id !== undefined ? (req.body.family_id ? Number(req.body.family_id) : null) : undefined,
      headcount: req.body.headcount,
      attending_usthad_ids: req.body.attending_usthad_ids,
    });

    const nextFamilyId = req.body.family_id !== undefined ? (req.body.family_id ? Number(req.body.family_id) : null) : meal.family_id;
    db.prepare(`UPDATE meals SET source_type = 'hotel', family_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
      nextFamilyId,
      meal.id
    );

    const ins = db.prepare(
      `INSERT INTO hotel_expenses (meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed, notes)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    );
    const saveHotel = db.prepare('INSERT OR IGNORE INTO saved_hotels (name) VALUES (?)');

    for (const it of validItems) {
      const hotelName = String(it.hotel_name || '').trim() || 'Hotel';
      const coveredIds = Array.isArray(it.covered_usthad_ids)
        ? it.covered_usthad_ids.map(Number).filter(Number.isFinite)
        : [Number(it.paid_by_usthad_id)];
      ins.run(
        meal.id,
        hotelName,
        Number(it.amount),
        Number(it.paid_by_usthad_id),
        Math.max(1, Number(it.covered_count || coveredIds.length || 1)),
        JSON.stringify(coveredIds),
        String(it.notes || '').trim()
      );
      if (hotelName.toLowerCase() !== 'hotel') saveHotel.run(hotelName);
    }

    res.status(201).json({ meal_id: meal.id, count: validItems.length });
  });

  app.put('/api/hotel-expenses/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM hotel_expenses WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Expense not found' });

    const hotelName = req.body.hotel_name !== undefined ? String(req.body.hotel_name).trim() || 'Hotel' : existing.hotel_name;
    const amount = req.body.amount !== undefined ? Number(req.body.amount) : existing.amount;
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Amount must be > 0' });
    const paidBy = req.body.paid_by_usthad_id !== undefined ? Number(req.body.paid_by_usthad_id) : existing.paid_by_usthad_id;
    const coveredIds = Array.isArray(req.body.covered_usthad_ids)
      ? req.body.covered_usthad_ids.map(Number).filter(Number.isFinite)
      : safeParseJsonArray(existing.covered_usthad_ids);
    const coveredCount = req.body.covered_count !== undefined ? Math.max(1, Number(req.body.covered_count)) : existing.covered_count;
    const familyInformed = req.body.family_informed !== undefined ? (req.body.family_informed ? 1 : 0) : existing.family_informed;
    const notes = req.body.notes !== undefined ? String(req.body.notes).trim() : existing.notes;

    db.prepare(
      `UPDATE hotel_expenses
       SET hotel_name = ?, amount = ?, paid_by_usthad_id = ?, covered_count = ?, covered_usthad_ids = ?,
           family_informed = ?, family_informed_at = CASE WHEN ? = 1 AND family_informed = 0 THEN datetime('now') ELSE family_informed_at END,
           notes = ?
       WHERE id = ?`
    ).run(hotelName, amount, paidBy, coveredCount, JSON.stringify(coveredIds), familyInformed, familyInformed, notes, id);

    res.json(db.prepare('SELECT * FROM hotel_expenses WHERE id = ?').get(id));
  });

  app.post('/api/hotel-expenses/:id/mark-informed', (req, res) => {
    const id = Number(req.params.id);
    db.prepare(
      `UPDATE hotel_expenses SET family_informed = 1, family_informed_at = COALESCE(family_informed_at, datetime('now')) WHERE id = ?`
    ).run(id);
    res.json({ ok: true });
  });

  app.post('/api/meals/:mealId/mark-all-informed', (req, res) => {
    const mealId = Number(req.params.mealId);
    db.prepare(
      `UPDATE hotel_expenses SET family_informed = 1, family_informed_at = COALESCE(family_informed_at, datetime('now')) WHERE meal_id = ?`
    ).run(mealId);
    res.json({ ok: true });
  });

  app.delete('/api/hotel-expenses/:id', (req, res) => {
    db.prepare('DELETE FROM hotel_expenses WHERE id = ?').run(Number(req.params.id));
    res.json({ deleted: true });
  });

  // Reimbursements (payments received from families — usually to Food Secretary's GPay)
  app.post('/api/reimbursements', (req, res) => {
    const familyId = Number(req.body.family_id);
    const receivedByType = req.body.received_by_type === 'usthad' ? 'usthad' : 'food_secretary';
    const receivedByUsthadId =
      receivedByType === 'usthad' && req.body.received_by_usthad_id ? Number(req.body.received_by_usthad_id) : null;
    const amount = Number(req.body.amount);
    const paymentDate = String(req.body.payment_date || new Date().toISOString().slice(0, 10));
    const paymentMethod = String(req.body.payment_method || 'UPI / GPay').trim() || 'UPI / GPay';
    const expenseId = req.body.expense_id ? Number(req.body.expense_id) : null;
    const notes = String(req.body.notes || '').trim();

    if (!Number.isInteger(familyId)) {
      return res.status(400).json({ error: 'Sponsor family is required' });
    }
    if (receivedByType === 'usthad' && !Number.isInteger(receivedByUsthadId)) {
      return res.status(400).json({ error: 'Select receiving Usthad' });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Payment amount must be greater than 0' });
    }

    const info = db
      .prepare(
        `INSERT INTO reimbursements (family_id, received_by_type, received_by_usthad_id, amount, payment_date, payment_method, expense_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(familyId, receivedByType, receivedByUsthadId, amount, paymentDate, paymentMethod, expenseId, notes);

    res.status(201).json(db.prepare('SELECT * FROM reimbursements WHERE id = ?').get(info.lastInsertRowid));
  });

  app.delete('/api/reimbursements/:id', (req, res) => {
    db.prepare('DELETE FROM reimbursements WHERE id = ?').run(Number(req.params.id));
    res.json({ deleted: true });
  });

  // Usthad Transfers & Food Secretary Distributions
  app.post('/api/usthad-transfers', (req, res) => {
    const fromType = req.body.from_type === 'usthad' ? 'usthad' : 'food_secretary';
    const fromId = fromType === 'usthad' && req.body.from_usthad_id ? Number(req.body.from_usthad_id) : null;
    const toId = Number(req.body.to_usthad_id);
    const amount = Number(req.body.amount);
    const transferDate = String(req.body.transfer_date || new Date().toISOString().slice(0, 10));
    const notes = String(req.body.notes || '').trim();

    if (!Number.isInteger(toId)) {
      return res.status(400).json({ error: 'Recipient Usthad is required' });
    }
    if (fromType === 'usthad' && (!Number.isInteger(fromId) || fromId === toId)) {
      return res.status(400).json({ error: 'Choose two different Usthads' });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Amount must be greater than 0' });
    }

    const info = db
      .prepare(
        `INSERT INTO usthad_transfers (from_type, from_usthad_id, to_usthad_id, amount, transfer_date, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(fromType, fromId, toId, amount, transferDate, notes);
    res.status(201).json(db.prepare('SELECT * FROM usthad_transfers WHERE id = ?').get(info.lastInsertRowid));
  });

  app.post('/api/secretary-distribute', (req, res) => {
    const payouts = Array.isArray(req.body.payouts) ? req.body.payouts : [];
    const transferDate = String(req.body.transfer_date || new Date().toISOString().slice(0, 10));
    const notes = String(req.body.notes || 'Divided by Food Secretary').trim();
    const valid = payouts.filter((p) => Number.isInteger(Number(p.to_usthad_id)) && Number(p.amount) > 0);
    if (valid.length === 0) {
      return res.status(400).json({ error: 'Enter at least one payout amount > 0' });
    }
    const ins = db.prepare(
      `INSERT INTO usthad_transfers (from_type, from_usthad_id, to_usthad_id, amount, transfer_date, notes)
       VALUES ('food_secretary', NULL, ?, ?, ?, ?)`
    );
    for (const p of valid) {
      ins.run(Number(p.to_usthad_id), Number(p.amount), transferDate, notes);
    }
    res.status(201).json({ count: valid.length });
  });

  app.delete('/api/usthad-transfers/:id', (req, res) => {
    db.prepare('DELETE FROM usthad_transfers WHERE id = ?').run(Number(req.params.id));
    res.json({ deleted: true });
  });

  // Demo seed & reset
  app.post('/api/demo/seed', (req, res) => {
    const todayStr = typeof req.body?.today === 'string' ? req.body.today : new Date().toISOString().slice(0, 10);
    seedDemoData(db, todayStr);
    res.json({ ok: true });
  });

  app.post('/api/demo/reset', (_req, res) => {
    db.exec(`
      DELETE FROM usthad_transfers;
      DELETE FROM reimbursements;
      DELETE FROM hotel_expenses;
      DELETE FROM meals;
      DELETE FROM weekly_schedule;
      DELETE FROM saved_hotels;
      DELETE FROM families;
      DELETE FROM usthads;
    `);
    res.json({ ok: true });
  });

  // Full backup export
  app.get('/api/export', (_req, res) => {
    const data = {
      exported_at: new Date().toISOString(),
      settings: db.prepare('SELECT * FROM settings').all(),
      usthads: db.prepare('SELECT * FROM usthads').all(),
      families: db.prepare('SELECT * FROM families').all(),
      saved_hotels: db.prepare('SELECT * FROM saved_hotels').all(),
      weekly_schedule: db.prepare('SELECT * FROM weekly_schedule').all(),
      meals: db.prepare('SELECT * FROM meals').all(),
      hotel_expenses: db.prepare('SELECT * FROM hotel_expenses').all(),
      reimbursements: db.prepare('SELECT * FROM reimbursements').all(),
      usthad_transfers: db.prepare('SELECT * FROM usthad_transfers').all(),
    };
    res.json(data);
  });

  app.post('/api/import', (req, res) => {
    const data = req.body;
    if (!data || typeof data !== 'object') {
      return res.status(400).json({ error: 'Invalid backup payload' });
    }
    db.exec(`
      DELETE FROM usthad_transfers;
      DELETE FROM reimbursements;
      DELETE FROM hotel_expenses;
      DELETE FROM meals;
      DELETE FROM weekly_schedule;
      DELETE FROM saved_hotels;
      DELETE FROM families;
      DELETE FROM usthads;
    `);
    const insSetting = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    if (Array.isArray(data.settings)) {
      for (const s of data.settings) insSetting.run(s.key, String(s.value));
    } else if (data.settings && typeof data.settings === 'object') {
      for (const [k, v] of Object.entries(data.settings)) insSetting.run(k, String(v));
    }
    const insU = db.prepare('INSERT INTO usthads (id, name, phone, upi_id, is_active) VALUES (?, ?, ?, ?, ?)');
    for (const u of data.usthads || []) insU.run(u.id, u.name, u.phone || '', u.upi_id || '', u.is_active ?? 1);

    const insF = db.prepare(
      'INSERT INTO families (id, house_name, contact_name, phone, address, landmark, maps_url, latitude, longitude, notes, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const f of data.families || []) {
      insF.run(
        f.id,
        f.house_name,
        f.contact_name || '',
        f.phone || '',
        f.address || '',
        f.landmark || '',
        f.maps_url || '',
        f.latitude ?? null,
        f.longitude ?? null,
        f.notes || '',
        f.is_active ?? 1
      );
    }
    const insH = db.prepare('INSERT OR IGNORE INTO saved_hotels (id, name, location, phone) VALUES (?, ?, ?, ?)');
    for (const h of data.saved_hotels || []) insH.run(h.id, h.name, h.location || '', h.phone || '');

    const insW = db.prepare(
      'INSERT OR IGNORE INTO weekly_schedule (day_of_week, meal_slot, source_type, family_id, notes) VALUES (?, ?, ?, ?, ?)'
    );
    for (const w of data.weekly_schedule || []) {
      insW.run(w.day_of_week, w.meal_slot, w.source_type, w.family_id || null, w.notes || '');
    }
    const insM = db.prepare(
      'INSERT INTO meals (id, meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, count_notified, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const m of data.meals || []) {
      insM.run(
        m.id,
        m.meal_date,
        m.meal_slot,
        m.source_type,
        m.family_id || null,
        m.headcount || 1,
        typeof m.attending_usthad_ids === 'string' ? m.attending_usthad_ids : JSON.stringify(m.attending_usthad_ids || []),
        m.count_notified || 0,
        m.notes || ''
      );
    }
    const insE = db.prepare(
      'INSERT INTO hotel_expenses (id, meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const e of data.hotel_expenses || []) {
      insE.run(
        e.id,
        e.meal_id,
        e.hotel_name || 'Hotel',
        e.amount,
        e.paid_by_usthad_id,
        e.covered_count || 1,
        typeof e.covered_usthad_ids === 'string' ? e.covered_usthad_ids : JSON.stringify(e.covered_usthad_ids || []),
        e.family_informed || 0,
        e.notes || ''
      );
    }
    const insR = db.prepare(
      'INSERT INTO reimbursements (id, family_id, received_by_type, received_by_usthad_id, amount, payment_date, payment_method, expense_id, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const r of data.reimbursements || []) {
      insR.run(
        r.id,
        r.family_id,
        r.received_by_type || (r.received_by_usthad_id ? 'usthad' : 'food_secretary'),
        r.received_by_usthad_id ?? null,
        r.amount,
        r.payment_date,
        r.payment_method || 'UPI / GPay',
        r.expense_id || null,
        r.notes || ''
      );
    }
    const insT = db.prepare(
      'INSERT INTO usthad_transfers (id, from_type, from_usthad_id, to_usthad_id, amount, transfer_date, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const t of data.usthad_transfers || []) {
      insT.run(t.id, t.from_type || (t.from_usthad_id ? 'usthad' : 'food_secretary'), t.from_usthad_id ?? null, t.to_usthad_id, t.amount, t.transfer_date, t.notes || '');
    }
    res.json({ ok: true });
  });

  return app;
}

function appendNote(existing, addition) {
  const clean = String(existing || '').trim();
  if (!clean) return addition;
  if (clean.includes(addition)) return clean;
  return `${clean} • ${addition}`;
}

function addDays(dateStr, delta) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function seedDemoData(db, todayStr) {
  // Only seed if empty so we never clobber real records accidentally
  const existingUsthads = db.prepare('SELECT COUNT(*) AS c FROM usthads').get().c;
  const existingFamilies = db.prepare('SELECT COUNT(*) AS c FROM families').get().c;
  if (existingUsthads > 0 || existingFamilies > 0) {
    return;
  }

  db.prepare(`UPDATE settings SET value = 'Darul Huda Madrasa' WHERE key = 'madrasa_name'`).run();
  db.prepare(`UPDATE settings SET value = 'Secretary Rasheed' WHERE key = 'food_secretary_name'`).run();
  db.prepare(`UPDATE settings SET value = 'madrasasecretary@okicici' WHERE key = 'food_secretary_upi'`).run();

  const insU = db.prepare('INSERT INTO usthads (name, phone, upi_id, is_active) VALUES (?, ?, ?, 1)');
  const u1 = insU.run('Usthad Ahmad', '919847001101', 'ahmad@okicici').lastInsertRowid;
  const u2 = insU.run('Usthad Bilal', '919847001102', 'bilal@okaxis').lastInsertRowid;
  const u3 = insU.run('Usthad Yusuf', '919847001103', 'yusuf@oksbi').lastInsertRowid;
  const u4 = insU.run('Usthad Zaid', '919847001104', '').lastInsertRowid;

  const insF = db.prepare(
    `INSERT INTO families (house_name, contact_name, phone, address, landmark, maps_url, latitude, longitude, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const f1 = insF.run(
    'Haji Ibrahim House',
    'Ibrahim K.',
    '919895112201',
    'Pallikkara Road, Ward 4',
    'Near Old Juma Masjid, 2nd right after bridge, green gate',
    'https://maps.google.com/?q=11.2588,75.7804',
    11.2588,
    75.7804,
    'Usually sends money via GPay on Fridays'
  ).lastInsertRowid;

  const f2 = insF.run(
    'Koya Thangal House',
    'Musthafa Koya',
    '919895112202',
    'Market Junction East',
    'Behind Cooperative Bank, white two-storey house',
    'https://maps.google.com/?q=11.2612,75.7841',
    11.2612,
    75.7841,
    'Confirm count by 11:30 AM for lunch'
  ).lastInsertRowid;

  const f3 = insF.run(
    'Abdurrahman Haji House',
    'Sadiq Ali',
    '919895112203',
    'Canal Side Lane',
    'Opposite Primary School gate, blue roof',
    'https://maps.google.com/?q=11.2545,75.7762',
    11.2545,
    75.7762,
    'Sometimes asks Usthads to eat at hotel and settles next week'
  ).lastInsertRowid;

  const f4 = insF.run(
    'Noor Mahal (Rashid)',
    'Rashid P.',
    '919895112204',
    'Hilltop Cross Road',
    '100m up from petrol pump, stone compound wall',
    'https://maps.google.com/?q=11.2640,75.7790',
    11.264,
    75.779,
    ''
  ).lastInsertRowid;

  const insH = db.prepare('INSERT OR IGNORE INTO saved_hotels (name, location) VALUES (?, ?)');
  insH.run('Bismillah Hotel', 'Town Junction');
  insH.run('Malabar Kitchen', 'Bus Stand Road');
  insH.run('Al-Baik Restaurant', 'Market Corner');

  // Weekly rotation
  const insW = db.prepare(
    'INSERT OR IGNORE INTO weekly_schedule (day_of_week, meal_slot, source_type, family_id, notes) VALUES (?, ?, ?, ?, ?)'
  );
  for (let d = 0; d < 7; d++) {
    insW.run(d, 'morning', d % 2 === 0 ? 'madrasa' : 'home', d % 2 === 0 ? null : f2, '');
    insW.run(d, 'noon', 'home', [f1, f2, f3, f4, f1, f2, f3][d], '');
    insW.run(d, 'night', d === 4 ? 'hotel' : 'home', [f4, f1, f2, f3, f1, f4, f2][d], '');
  }

  // Past 9 days ago: Hotel lunch for 4 Usthads, still pending (overdue 9 days!)
  const nineDaysAgo = addDays(todayStr, -9);
  const mPast1 = db
    .prepare(
      `INSERT INTO meals (meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, count_notified, notes)
       VALUES (?, 'noon', 'hotel', ?, 4, ?, 1, 'Family had guests, asked us to eat at hotel')`
    )
    .run(nineDaysAgo, f3, JSON.stringify([u1, u2, u3, u4])).lastInsertRowid;
  db.prepare(
    `INSERT INTO hotel_expenses (meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed, family_informed_at)
     VALUES (?, 'Bismillah Hotel', 560, ?, 4, ?, 1, datetime('now', '-9 days'))`
  ).run(mPast1, u1, JSON.stringify([u1, u2, u3, u4]));

  // Past 3 days ago: 3 Usthads ate at 2 different hotels! Partial repayment received.
  const threeDaysAgo = addDays(todayStr, -3);
  const mPast2 = db
    .prepare(
      `INSERT INTO meals (meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, count_notified, notes)
       VALUES (?, 'night', 'hotel', ?, 3, ?, 1, '3 Usthads ate from 2 different hotels')`
    )
    .run(threeDaysAgo, f1, JSON.stringify([u1, u2, u3])).lastInsertRowid;
  db.prepare(
    `INSERT INTO hotel_expenses (meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed, family_informed_at)
     VALUES (?, 'Malabar Kitchen', 300, ?, 2, ?, 1, datetime('now', '-3 days'))`
  ).run(mPast2, u2, JSON.stringify([u1, u2]));
  db.prepare(
    `INSERT INTO hotel_expenses (meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed, family_informed_at)
     VALUES (?, 'Al-Baik Restaurant', 160, ?, 1, ?, 1, datetime('now', '-3 days'))`
  ).run(mPast2, u3, JSON.stringify([u3]));
  // Partial payment from Haji Ibrahim House sent to Food Secretary's GPay
  db.prepare(
    `INSERT INTO reimbursements (family_id, received_by_type, received_by_usthad_id, amount, payment_date, payment_method, notes)
     VALUES (?, 'food_secretary', NULL, 200, ?, 'UPI / GPay', 'Sent to Food Secretary GPay, balance next week')`
  ).run(f1, addDays(todayStr, -1));

  // Today: Morning = Madrasa (4 Usthads), Noon = Home at Haji Ibrahim (3 Usthads), Night = Hotel (2 Usthads, not yet informed!)
  db.prepare(
    `INSERT INTO meals (meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, count_notified, notes)
     VALUES (?, 'morning', 'madrasa', NULL, 4, ?, 0, 'Tea & Pathiri at Madrasa')`
  ).run(todayStr, JSON.stringify([u1, u2, u3, u4]));

  db.prepare(
    `INSERT INTO meals (meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, count_notified, notes)
     VALUES (?, 'noon', 'home', ?, 3, ?, 1, 'Usthad Zaid is on leave today')`
  ).run(todayStr, f1, JSON.stringify([u1, u2, u3]));

  const mTodayNight = db
    .prepare(
      `INSERT INTO meals (meal_date, meal_slot, source_type, family_id, headcount, attending_usthad_ids, count_notified, notes)
       VALUES (?, 'night', 'hotel', ?, 2, ?, 1, 'Two Usthads ate at separate hotels')`
    )
    .run(todayStr, f2, JSON.stringify([u1, u2])).lastInsertRowid;
  db.prepare(
    `INSERT INTO hotel_expenses (meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed)
     VALUES (?, 'Bismillah Hotel', 180, ?, 1, ?, 0)`
  ).run(mTodayNight, u1, JSON.stringify([u1]));
  db.prepare(
    `INSERT INTO hotel_expenses (meal_id, hotel_name, amount, paid_by_usthad_id, covered_count, covered_usthad_ids, family_informed)
     VALUES (?, 'Malabar Kitchen', 150, ?, 1, ?, 0)`
  ).run(mTodayNight, u2, JSON.stringify([u2]));
}
