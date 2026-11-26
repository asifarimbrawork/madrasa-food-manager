/**
 * Builds standard UPI payment URI and launches Google Pay (direct Intent in Android APK,
 * or upi:// link in mobile browser PWA), returning the payment result when available.
 */

export function buildUpiPayUrl({ upiId, name, amount, note }) {
  const params = new URLSearchParams({
    pa: String(upiId || '').trim(),
    pn: String(name || 'Usthad').trim(),
    am: Number(amount).toFixed(2),
    cu: 'INR',
    tn: String(note || 'Madrasa food payout').trim(),
  });
  return `upi://pay?${params.toString()}`;
}

export function isAndroidUpiBridgeAvailable() {
  return Boolean(typeof window !== 'undefined' && window.AndroidUpi && window.AndroidUpi.isAvailable?.());
}

/**
 * Launches Google Pay / UPI app.
 * Resolves with { status: 'SUCCESS' | 'SUBMITTED' | 'FAILURE' | 'CANCELLED' | 'UNKNOWN' | 'NO_APP' | 'BROWSER_OPENED', rawResponse? }
 */
export function launchGPayPayment({ upiId, name, amount, note }) {
  const url = buildUpiPayUrl({ upiId, name, amount, note });

  if (isAndroidUpiBridgeAvailable()) {
    return new Promise((resolve) => {
      const cleanup = () => window.removeEventListener('upiPaymentResult', onResult);
      const onResult = (e) => {
        cleanup();
        resolve(e.detail || { status: 'UNKNOWN' });
      };
      window.addEventListener('upiPaymentResult', onResult, { once: true });
      window.AndroidUpi.pay(url, true);
    });
  }

  // Fallback for mobile browser / PWA: open upi:// link and resolve when user returns
  return new Promise((resolve) => {
    window.location.href = url;
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onReturn);
        window.removeEventListener('focus', onReturn);
        resolve({ status: 'BROWSER_OPENED' });
      }
    };
    setTimeout(() => {
      document.addEventListener('visibilitychange', onReturn);
      window.addEventListener('focus', onReturn);
    }, 600);
  });
}
