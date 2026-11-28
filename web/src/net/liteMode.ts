export const LITE_MODE_STORAGE_KEY = 'pin_mls_ultra_lite_mode_v1';

interface NetInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

export function isSlowNetworkDetected(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: NetInfoLike }).connection;
  if (!conn) return false;
  return Boolean(conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g');
}

export function isUltraLiteModeEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem(LITE_MODE_STORAGE_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Ignorado
  }
  return isSlowNetworkDetected();
}

export function setUltraLiteModeEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LITE_MODE_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignorado
  }
  document.documentElement.classList.toggle('pin-ultra-lite-mode', enabled);
  window.dispatchEvent(new CustomEvent('pin:lite-mode-changed', { detail: { enabled } }));
}

export function toggleUltraLiteMode(): boolean {
  const next = !isUltraLiteModeEnabled();
  setUltraLiteModeEnabled(next);
  return next;
}
