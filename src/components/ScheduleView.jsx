import { api } from '../lib/api';
import { DAY_NAMES, MEAL_SLOT_META } from '../lib/format';

const SLOTS = ['morning', 'noon', 'night'];

export function ScheduleView({ data, onRefresh }) {
  const { weekly_schedule: schedule, ledger } = data;
  const activeFamilies = ledger.families.filter((f) => f.is_active);

  const scheduleMap = new Map(schedule.map((s) => [`${s.day_of_week}-${s.meal_slot}`, s]));

  const updateSlot = async (dayOfWeek, mealSlot, patch) => {
    const existing = scheduleMap.get(`${dayOfWeek}-${mealSlot}`) || {
      source_type: 'madrasa',
      family_id: null,
      notes: '',
    };
    await api.updateWeeklySchedule({
      day_of_week: dayOfWeek,
      meal_slot: mealSlot,
      source_type: patch.source_type ?? existing.source_type,
      family_id: patch.family_id !== undefined ? patch.family_id : existing.family_id,
      notes: existing.notes || '',
    });
    await onRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white border border-slate-200 p-4">
        <h2 className="text-base font-bold text-slate-900">Weekly Meal Rotation</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Set the default family and food mode (Home / Hotel / Madrasa) for each day. Daily meals load from this schedule automatically, and you can still override any single day.
        </p>
      </div>

      <div className="space-y-3">
        {DAY_NAMES.map((dayName, dayIdx) => (
          <div key={dayName} className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 font-bold text-sm text-slate-800">
              {dayName}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-100">
              {SLOTS.map((slot) => {
                const entry = scheduleMap.get(`${dayIdx}-${slot}`) || { source_type: 'madrasa', family_id: null };
                return (
                  <div key={slot} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">
                        {MEAL_SLOT_META[slot].label}{' '}
                        <span className="font-normal text-slate-400">({MEAL_SLOT_META[slot].sublabel})</span>
                      </span>
                      <select
                        value={entry.source_type}
                        onChange={(e) => updateSlot(dayIdx, slot, { source_type: e.target.value })}
                        className={`rounded-lg px-2 py-1 text-xs font-semibold border focus:outline-none ${
                          entry.source_type === 'home'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : entry.source_type === 'hotel'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-teal-50 border-teal-200 text-teal-800'
                        }`}
                      >
                        <option value="home">Home</option>
                        <option value="hotel">Hotel</option>
                        <option value="madrasa">Madrasa</option>
                      </select>
                    </div>

                    <select
                      value={entry.family_id || ''}
                      onChange={(e) =>
                        updateSlot(dayIdx, slot, { family_id: e.target.value ? Number(e.target.value) : null })
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
                    >
                      <option value="">{entry.source_type === 'madrasa' ? 'Madrasa (No Family)' : '-- Select House --'}</option>
                      {activeFamilies.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.house_name}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
