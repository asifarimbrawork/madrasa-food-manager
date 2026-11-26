import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from './db.js';
import { createApp, extractLatLngFromMapsUrl, seedDemoData } from './app.js';
import { computeLedgerSummary } from './ledger.js';

async function withServer(fn) {
  const db = createDatabase(':memory:');
  const app = createApp(db);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn({ db, baseUrl });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}

async function api(baseUrl, path, method = 'GET', body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('extractLatLngFromMapsUrl parses common Google Maps URLs', () => {
  assert.deepEqual(extractLatLngFromMapsUrl('https://www.google.com/maps/@11.2588,75.7804,17z'), {
    lat: 11.2588,
    lng: 75.7804,
  });
  assert.deepEqual(extractLatLngFromMapsUrl('https://maps.google.com/?q=11.2612,75.7841'), {
    lat: 11.2612,
    lng: 75.7841,
  });
  assert.deepEqual(extractLatLngFromMapsUrl('https://maps.app.goo.gl/xyz'), { lat: null, lng: null });
});

test('multi-hotel split meal, partial delayed reimbursement, and usthad transfer math', async () => {
  await withServer(async ({ db, baseUrl }) => {
    const u1 = (await api(baseUrl, '/api/usthads', 'POST', { name: 'Usthad Ahmad', upi_id: 'ahmad@upi' })).data;
    const u2 = (await api(baseUrl, '/api/usthads', 'POST', { name: 'Usthad Bilal' })).data;
    const u3 = (await api(baseUrl, '/api/usthads', 'POST', { name: 'Usthad Yusuf' })).data;

    const fam = (
      await api(baseUrl, '/api/families', 'POST', {
        house_name: 'Haji Ibrahim House',
        phone: '919895000001',
        landmark: 'Near Old Masjid',
        maps_url: 'https://maps.google.com/?q=11.2588,75.7804',
      })
    ).data;
    assert.equal(fam.latitude, 11.2588);
    assert.equal(fam.longitude, 75.7804);

    // Day 1: 3 Usthads ate at 3 different hotels, paid separately!
    await api(baseUrl, '/api/meals', 'PUT', {
      meal_date: '2026-11-10',
      meal_slot: 'noon',
      source_type: 'hotel',
      family_id: fam.id,
      headcount: 3,
      attending_usthad_ids: [u1.id, u2.id, u3.id],
    });

    await api(baseUrl, '/api/hotel-expenses', 'POST', {
      meal_date: '2026-11-10',
      meal_slot: 'noon',
      hotel_name: 'Bismillah Hotel',
      amount: 150,
      paid_by_usthad_id: u1.id,
      covered_count: 1,
    });
    await api(baseUrl, '/api/hotel-expenses', 'POST', {
      meal_date: '2026-11-10',
      meal_slot: 'noon',
      hotel_name: 'Malabar Kitchen',
      amount: 180,
      paid_by_usthad_id: u2.id,
      covered_count: 1,
    });
    await api(baseUrl, '/api/hotel-expenses', 'POST', {
      meal_date: '2026-11-10',
      meal_slot: 'noon',
      hotel_name: 'Al-Baik',
      amount: 120,
      paid_by_usthad_id: u3.id,
      covered_count: 1,
    });

    // Check ledger 15 days later (before any repayment)
    let ledger = computeLedgerSummary(db, '2026-11-25');
    assert.equal(ledger.totals.total_pending_from_families, 450);
    assert.equal(ledger.families[0].pending_balance, 450);
    assert.equal(ledger.families[0].max_days_pending, 15);
    assert.equal(ledger.families[0].unnotified_count, 3);

    // Family sends partial ₹250 to Usthad Ahmad 10 days later
    await api(baseUrl, '/api/reimbursements', 'POST', {
      family_id: fam.id,
      received_by_type: 'usthad',
      received_by_usthad_id: u1.id,
      amount: 250,
      payment_date: '2026-11-20',
      payment_method: 'UPI / GPay',
    });

    ledger = computeLedgerSummary(db, '2026-11-25');
    assert.equal(ledger.families[0].pending_balance, 200);
    // FIFO: expense 1 (150) settled, expense 2 (180) partial (100 paid, 80 due), expense 3 (120) pending
    const exps = [...ledger.expenses].reverse(); // chronological
    assert.equal(exps[0].settlement_status, 'settled');
    assert.equal(exps[1].settlement_status, 'partial');
    assert.equal(exps[1].remaining_due, 80);
    assert.equal(exps[2].settlement_status, 'pending');

    // Usthad Ahmad paid 150, collected 250 -> holds +100 -> net_owed = -100
    const sU1 = ledger.usthads.find((u) => u.id === u1.id);
    const sU2 = ledger.usthads.find((u) => u.id === u2.id);
    assert.equal(sU1.net_owed, -100);
    assert.equal(sU2.net_owed, 180);

    // Ahmad hands ₹100 to Bilal
    await api(baseUrl, '/api/usthad-transfers', 'POST', {
      from_type: 'usthad',
      from_usthad_id: u1.id,
      to_usthad_id: u2.id,
      amount: 100,
      transfer_date: '2026-11-21',
    });

    ledger = computeLedgerSummary(db, '2026-11-25');
    assert.equal(ledger.usthads.find((u) => u.id === u1.id).net_owed, 0);
    assert.equal(ledger.usthads.find((u) => u.id === u2.id).net_owed, 80);
    assert.equal(ledger.usthads.find((u) => u.id === u3.id).net_owed, 120);
  });
});

test('weekly schedule auto-populates unedited meals and demo seed works', async () => {
  await withServer(async ({ db, baseUrl }) => {
    seedDemoData(db, '2026-11-25');
    const boot = (await api(baseUrl, '/api/bootstrap?date=2026-11-25')).data;
    assert.equal(boot.meals.length, 3);
    assert.equal(boot.ledger.usthads.length, 4);
    assert.equal(boot.ledger.families.length, 4);
    assert.ok(boot.totals === undefined);
    assert.ok(boot.ledger.totals.total_pending_from_families > 0);

    // Tomorrow uses weekly schedule template
    const tomorrow = (await api(baseUrl, '/api/bootstrap?date=2026-11-26')).data;
    assert.equal(tomorrow.meals[0].is_template, true);
    assert.equal(tomorrow.meals[1].is_template, true);
    assert.equal(tomorrow.meals[2].is_template, true);
  });
});

test('3 usthads eat at 3 hotels, family pays Food Secretary GPay, secretary divides back to usthads', async () => {
  await withServer(async ({ db, baseUrl }) => {
    const u1 = (await api(baseUrl, '/api/usthads', 'POST', { name: 'Usthad 1' })).data;
    const u2 = (await api(baseUrl, '/api/usthads', 'POST', { name: 'Usthad 2' })).data;
    const u3 = (await api(baseUrl, '/api/usthads', 'POST', { name: 'Usthad 3' })).data;
    const fam = (await api(baseUrl, '/api/families', 'POST', { house_name: 'House A' })).data;

    await api(baseUrl, '/api/hotel-expenses/bulk', 'POST', {
      meal_date: '2026-11-25',
      meal_slot: 'morning',
      family_id: fam.id,
      attending_usthad_ids: [u1.id, u2.id, u3.id],
      items: [
        { paid_by_usthad_id: u1.id, hotel_name: 'Hotel One', amount: 120 },
        { paid_by_usthad_id: u2.id, hotel_name: 'Hotel Two', amount: 150 },
        { paid_by_usthad_id: u3.id, hotel_name: 'Hotel Three', amount: 130 },
      ],
    });

    // Family sends ₹400 to Food Secretary's GPay
    await api(baseUrl, '/api/reimbursements', 'POST', {
      family_id: fam.id,
      received_by_type: 'food_secretary',
      amount: 400,
      payment_date: '2026-11-27',
      payment_method: 'UPI / GPay',
    });

    let ledger = computeLedgerSummary(db, '2026-11-27');
    assert.equal(ledger.families[0].pending_balance, 0);
    assert.equal(ledger.secretary.balance_in_hand, 400);
    assert.equal(ledger.totals.total_owed_to_usthads, 400);

    // Food Secretary divides ₹400 among the 3 Usthads
    await api(baseUrl, '/api/secretary-distribute', 'POST', {
      transfer_date: '2026-11-27',
      payouts: [
        { to_usthad_id: u1.id, amount: 120 },
        { to_usthad_id: u2.id, amount: 150 },
        { to_usthad_id: u3.id, amount: 130 },
      ],
    });

    ledger = computeLedgerSummary(db, '2026-11-27');
    assert.equal(ledger.secretary.balance_in_hand, 0);
    assert.equal(ledger.totals.total_owed_to_usthads, 0);
    assert.equal(ledger.usthads.find((u) => u.id === u1.id).net_owed, 0);
    assert.equal(ledger.usthads.find((u) => u.id === u2.id).net_owed, 0);
    assert.equal(ledger.usthads.find((u) => u.id === u3.id).net_owed, 0);
  });
});

test('families can swap or move food dates back and forth cleanly', async () => {
  await withServer(async ({ db, baseUrl }) => {
    const f1 = (await api(baseUrl, '/api/families', 'POST', { house_name: 'House One' })).data;
    const f2 = (await api(baseUrl, '/api/families', 'POST', { house_name: 'House Two' })).data;

    await api(baseUrl, '/api/meals', 'PUT', {
      meal_date: '2026-11-26',
      meal_slot: 'noon',
      source_type: 'home',
      family_id: f1.id,
      headcount: 4,
    });
    await api(baseUrl, '/api/meals', 'PUT', {
      meal_date: '2026-11-28',
      meal_slot: 'noon',
      source_type: 'home',
      family_id: f2.id,
      headcount: 4,
    });

    // Swap Nov 26 Noon <-> Nov 28 Noon
    await api(baseUrl, '/api/meals/swap', 'POST', {
      from_date: '2026-11-26',
      from_slot: 'noon',
      to_date: '2026-11-28',
      to_slot: 'noon',
      mode: 'swap',
    });

    const d26 = (await api(baseUrl, '/api/bootstrap?date=2026-11-26')).data.meals.find((m) => m.meal_slot === 'noon');
    const d28 = (await api(baseUrl, '/api/bootstrap?date=2026-11-28')).data.meals.find((m) => m.meal_slot === 'noon');
    assert.equal(d26.family_id, f2.id);
    assert.equal(d28.family_id, f1.id);
    assert.match(d26.notes, /Swapped with 2026-11-28/);

    // Move Nov 26 Noon to Nov 29 Noon, replacing Nov 26 with Hotel
    await api(baseUrl, '/api/meals/swap', 'POST', {
      from_date: '2026-11-26',
      from_slot: 'noon',
      to_date: '2026-11-29',
      to_slot: 'noon',
      mode: 'move',
      replacement_source_type: 'hotel',
    });

    const d26After = (await api(baseUrl, '/api/bootstrap?date=2026-11-26')).data.meals.find((m) => m.meal_slot === 'noon');
    const d29After = (await api(baseUrl, '/api/bootstrap?date=2026-11-29')).data.meals.find((m) => m.meal_slot === 'noon');
    assert.equal(d26After.source_type, 'hotel');
    assert.equal(d26After.family_id, null);
    assert.equal(d29After.family_id, f2.id);
    assert.equal(d29After.source_type, 'home');
  });
});
