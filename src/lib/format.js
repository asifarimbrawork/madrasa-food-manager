export const MEAL_SLOT_META = {
  morning: { label: 'Morning', sublabel: 'Breakfast', order: 1 },
  noon: { label: 'Noon', sublabel: 'Lunch', order: 2 },
  night: { label: 'Night', sublabel: 'Dinner', order: 3 },
};

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function getTodayLocalStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftDateStr(dateStr, deltaDays) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export function formatReadableDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatCurrency(amount, symbol = '₹') {
  const num = Number(amount || 0);
  return `${symbol}${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function formatDaysAgo(days) {
  if (!days || days <= 0) return 'Today';
  if (days === 1) return '1 day pending';
  if (days < 7) return `${days} days pending`;
  const weeks = Math.floor(days / 7);
  const rem = days % 7;
  if (weeks === 1 && rem === 0) return '1 week pending';
  if (rem === 0) return `${weeks} weeks pending`;
  return `${days} days (${weeks}w ${rem}d) pending`;
}

export function getGoogleMapsLink(family) {
  if (!family) return '';
  if (family.maps_url) return family.maps_url;
  if (family.latitude != null && family.longitude != null) {
    return `https://maps.google.com/?q=${family.latitude},${family.longitude}`;
  }
  const q = [family.house_name, family.landmark, family.address].filter(Boolean).join(', ');
  return q ? `https://maps.google.com/?q=${encodeURIComponent(q)}` : '';
}

export function normalizeWhatsAppPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function buildWhatsAppUrl(phone, text) {
  const clean = normalizeWhatsAppPhone(phone);
  const encoded = encodeURIComponent(text);
  return clean ? `https://wa.me/${clean}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildCountMessage({ madrasaName, mealDate, mealSlot, family, headcount, attendingNames }) {
  const slotMeta = MEAL_SLOT_META[mealSlot] || { label: mealSlot, sublabel: '' };
  const greetingName = family?.contact_name || family?.house_name || 'Family';
  const dateLabel = formatReadableDate(mealDate);
  const namesLine = attendingNames.length > 0 ? `\nUsthads: ${attendingNames.join(', ')}` : '';
  return [
    `Assalamu Alaikum ${greetingName},`,
    ``,
    `Food headcount update from *${madrasaName || 'Madrasa'}*:`,
    `Date: ${dateLabel}`,
    `Meal: ${slotMeta.label} (${slotMeta.sublabel})`,
    `Total Usthads: *${headcount}*${namesLine}`,
    ``,
    `JazakAllahu Khairan.`,
  ].join('\n');
}

export function buildHotelBillMessage({
  madrasaName,
  mealDate,
  mealSlot,
  family,
  headcount,
  expenses,
  currency = '₹',
  totalFamilyBalance,
  secretary,
}) {
  const slotMeta = MEAL_SLOT_META[mealSlot] || { label: mealSlot, sublabel: '' };
  const greetingName = family?.contact_name || family?.house_name || 'Family';
  const dateLabel = formatReadableDate(mealDate);
  const totalMeal = expenses.reduce((s, e) => s + Number(e.amount), 0);

  const lines = expenses.map((e, i) => {
    return `${i + 1}. ${e.hotel_name}: ${formatCurrency(e.amount, currency)} (${e.paid_by_name})`;
  });

  const extraBalance =
    totalFamilyBalance > totalMeal
      ? `\nTotal pending balance (including earlier bills): *${formatCurrency(totalFamilyBalance, currency)}*`
      : '';

  const gpayLine = secretary?.upi_id
    ? `\n*Send via GPay / UPI (${secretary.name || 'Food Secretary'}):* ${secretary.upi_id}`
    : '';

  return [
    `Assalamu Alaikum ${greetingName},`,
    ``,
    `Hotel food bill details from *${madrasaName || 'Madrasa'}*:`,
    `Date: ${dateLabel}`,
    `Meal: ${slotMeta.label} (${slotMeta.sublabel}) — ${headcount} Usthads`,
    ``,
    ...lines,
    ``,
    `Meal Total: *${formatCurrency(totalMeal, currency)}*${extraBalance}${gpayLine}`,
    `Kindly send when convenient. JazakAllahu Khairan.`,
  ].join('\n');
}

export function buildFamilyReminderMessage({ madrasaName, family, currency = '₹', secretary }) {
  const greetingName = family?.contact_name || family?.house_name || 'Family';
  const unpaid = family?.unpaid_expenses || [];
  const billLines = unpaid.map((e) => {
    const slotLabel = MEAL_SLOT_META[e.meal_slot]?.label || e.meal_slot;
    const dueStr =
      e.settlement_status === 'partial'
        ? `${formatCurrency(e.remaining_due, currency)} due of ${formatCurrency(e.amount, currency)}`
        : formatCurrency(e.amount, currency);
    return `• ${formatReadableDate(e.meal_date)} (${slotLabel}) — ${e.hotel_name}: ${dueStr}`;
  });

  const gpayLine = secretary?.upi_id
    ? `\n*GPay / UPI (${secretary.name || 'Food Secretary'}):* ${secretary.upi_id}`
    : '';

  return [
    `Assalamu Alaikum ${greetingName},`,
    ``,
    `Gentle payment reminder from *${madrasaName || 'Madrasa'}* for hotel food expenses:`,
    ...billLines,
    ``,
    `Total Pending Balance: *${formatCurrency(family.pending_balance, currency)}*${gpayLine}`,
    `Kindly send when convenient. JazakAllahu Khairan.`,
  ].join('\n');
}

export function buildLocationShareMessage(family) {
  const link = getGoogleMapsLink(family);
  return [
    `House Location: *${family.house_name}*`,
    family.contact_name ? `Contact: ${family.contact_name}` : '',
    family.phone ? `Phone: ${family.phone}` : '',
    family.landmark ? `Landmark: ${family.landmark}` : '',
    family.address ? `Address: ${family.address}` : '',
    link ? `Google Maps: ${link}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
