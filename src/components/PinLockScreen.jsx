import { useEffect, useState } from 'react';
import { Delete, Lock, ShieldCheck } from 'lucide-react';

export function PinLockScreen({
  title = 'Madrasa Food Manager',
  subtitle = 'Enter your 4-digit PIN to continue',
  expectedPin,
  onUnlock,
  onCancel,
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);

  const maxLen = Math.max(4, String(expectedPin || '').length);

  const submitPin = (candidate) => {
    if (candidate === expectedPin) {
      setError(false);
      onUnlock();
    } else {
      setError(true);
      setTimeout(() => {
        setPin('');
        setError(false);
      }, 550);
    }
  };

  const handleDigit = (d) => {
    if (pin.length >= maxLen) return;
    const next = pin + d;
    setPin(next);
    setError(false);
    if (next.length === String(expectedPin).length) {
      setTimeout(() => submitPin(next), 120);
    }
  };

  const handleBackspace = () => {
    setError(false);
    setPin((p) => p.slice(0, -1));
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key >= '0' && e.key <= '9') {
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Escape' && onCancel) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div className="min-h-screen bg-gradient-to-b from-teal-900 via-teal-800 to-emerald-950 text-white flex flex-col items-center justify-center px-6 py-8 select-none">
      <div className="w-full max-w-xs flex flex-col items-center text-center space-y-6">
        <div className="space-y-2">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-white/15 backdrop-blur border border-white/20 flex items-center justify-center shadow-lg">
            <Lock className="w-7 h-7 text-amber-200" />
          </div>
          <h1 className="text-xl font-bold tracking-tight">{title}</h1>
          <p className="text-xs text-teal-100/80">{subtitle}</p>
        </div>

        {/* PIN Dots */}
        <div className={`flex items-center justify-center gap-3.5 py-2 ${error ? 'animate-pulse' : ''}`}>
          {Array.from({ length: String(expectedPin || '1234').length }).map((_, i) => {
            const filled = i < pin.length;
            return (
              <div
                key={i}
                className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                  error
                    ? 'bg-rose-400 scale-110'
                    : filled
                    ? 'bg-white scale-110 shadow-[0_0_10px_rgba(255,255,255,0.6)]'
                    : 'bg-white/25 border border-white/30'
                }`}
              />
            );
          })}
        </div>

        <div className="h-4 text-xs font-medium text-rose-200">
          {error ? 'Incorrect PIN — please try again' : ''}
        </div>

        {/* Mobile Numeric Keypad */}
        <div className="grid grid-cols-3 gap-3.5 w-full max-w-[260px]">
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => handleDigit(k)}
              className="h-16 rounded-2xl bg-white/10 hover:bg-white/20 active:bg-white/30 active:scale-95 border border-white/15 text-2xl font-semibold transition flex items-center justify-center"
            >
              {k}
            </button>
          ))}
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="h-16 rounded-2xl text-xs font-semibold text-teal-100 hover:bg-white/10 active:scale-95 transition flex items-center justify-center"
            >
              Cancel
            </button>
          ) : (
            <div className="h-16 flex items-center justify-center text-white/30">
              <ShieldCheck className="w-5 h-5" />
            </div>
          )}
          <button
            type="button"
            onClick={() => handleDigit('0')}
            className="h-16 rounded-2xl bg-white/10 hover:bg-white/20 active:bg-white/30 active:scale-95 border border-white/15 text-2xl font-semibold transition flex items-center justify-center"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleBackspace}
            className="h-16 rounded-2xl hover:bg-white/10 active:scale-95 transition flex items-center justify-center text-teal-100"
            aria-label="Backspace"
          >
            <Delete className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
}
