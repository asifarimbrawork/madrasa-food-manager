import { useState } from 'react';
import {
  ExternalLink,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  buildLocationShareMessage,
  buildWhatsAppUrl,
  formatCurrency,
  getGoogleMapsLink,
} from '../lib/format';
import { FamilyFormModal, MessageShareModal } from './ActionModals';

export function FamiliesView({ data, onRefresh }) {
  const { settings, ledger } = data;
  const currency = settings.currency_symbol || '₹';
  const [query, setQuery] = useState('');
  const [formModal, setFormModal] = useState({ open: false, family: null });
  const [shareModal, setShareModal] = useState({ open: false, title: '', text: '' });

  const filtered = ledger.families
    .filter((f) => f.is_active)
    .filter((f) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return (
        f.house_name.toLowerCase().includes(q) ||
        f.contact_name.toLowerCase().includes(q) ||
        f.landmark.toLowerCase().includes(q) ||
        f.address.toLowerCase().includes(q) ||
        f.phone.includes(q)
      );
    });

  const handleSave = async (payload) => {
    if (payload.id) {
      await api.updateFamily(payload.id, payload);
    } else {
      await api.createFamily(payload);
    }
    await onRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search houses by name, landmark, or phone..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setFormModal({ open: true, family: null })}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add House / Family
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-sm text-slate-500">
          No sponsor houses found. Tap <strong>Add House / Family</strong> to save house contacts, landmarks, and Google Maps pins so all Usthads can navigate easily.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((fam) => {
            const mapsLink = getGoogleMapsLink(fam);
            const hasPin = Boolean(fam.maps_url || (fam.latitude != null && fam.longitude != null));

            return (
              <div key={fam.id} className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">{fam.house_name}</h3>
                      {fam.contact_name && <p className="text-xs text-slate-500">{fam.contact_name}</p>}
                    </div>
                    <div className="flex items-center gap-1">
                      {fam.pending_balance > 0 && (
                        <span className="rounded-full bg-amber-100 text-amber-900 px-2.5 py-0.5 text-xs font-bold">
                          Due {formatCurrency(fam.pending_balance, currency)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setFormModal({ open: true, family: fam })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                        title="Edit house"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteFamily(fam.id);
                          await onRefresh();
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                        title="Remove house"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Location Details Box */}
                  <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
                        <MapPin className="w-3.5 h-3.5 text-teal-700" />
                        Location & Directions
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          hasPin ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {hasPin ? 'GPS Pin Saved' : 'Text Only'}
                      </span>
                    </div>
                    {fam.landmark ? (
                      <p className="text-xs text-slate-700">{fam.landmark}</p>
                    ) : (
                      <p className="text-xs text-slate-400 italic">No landmark added yet</p>
                    )}
                    {fam.address && <p className="text-[11px] text-slate-500">{fam.address}</p>}
                    {fam.notes && <p className="text-[11px] text-teal-700 pt-0.5">Note: {fam.notes}</p>}
                  </div>
                </div>

                {/* Quick Action Buttons */}
                <div className="flex flex-wrap gap-2 pt-1">
                  {mapsLink && (
                    <a
                      href={mapsLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Maps
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setShareModal({
                        open: true,
                        title: `Share House Location: ${fam.house_name}`,
                        text: buildLocationShareMessage(fam),
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share
                  </button>
                  {fam.phone && (
                    <>
                      <a
                        href={`tel:${fam.phone}`}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        title={`Call ${fam.phone}`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </a>
                      <a
                        href={buildWhatsAppUrl(fam.phone, `Assalamu Alaikum ${fam.contact_name || fam.house_name},`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        title="Open WhatsApp chat"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </a>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <FamilyFormModal
        open={formModal.open}
        onClose={() => setFormModal({ open: false, family: null })}
        onSave={handleSave}
        initialFamily={formModal.family}
      />

      <MessageShareModal
        open={shareModal.open}
        onClose={() => setShareModal({ open: false, title: '', text: '' })}
        title={shareModal.title}
        phone=""
        initialText={shareModal.text}
        confirmLabel="Share Location via WhatsApp"
      />
    </div>
  );
}
