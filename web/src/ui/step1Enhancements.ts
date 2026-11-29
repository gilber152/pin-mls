/* PIN_DOUBLE_VOLUME_APPLIED */
import {
  loadPinAliases,
  loadUiPreferences,
  saveUiPreferences,
  setPinAlias,
  type PinAliasMap,
  type UiPreferences,
} from '../storage/vaultDb.js';

export interface Step1Controller {
  getDisplayName: (pin: string) => string;
  setAliasForPin: (pin: string, alias: string) => Promise<void>;
  getAliases: () => PinAliasMap;
  openMobileChatView: () => void;
  closeMobileChatView: () => void;
  notifyIncomingMessage: (senderPin: string, previewText: string) => void;
  applySearchFilter: (query: string) => void;
  refreshSidebarBadges: () => void;
}

function playSoftTone(enabled: boolean): void {
  if (!enabled) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-14, now);
    compressor.ratio.setValueAtTime(12, now);
    compressor.connect(ctx.destination);

    const notes = [
      { freq: 880, start: 0.0, dur: 0.16 },
      { freq: 1318.51, start: 0.19, dur: 0.24 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.75, now + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(compressor);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
    window.setTimeout(() => { ctx.close().catch(() => undefined); }, 700);
  } catch {
    // Ignorar si el navegador bloquea el audio
  }
}

async function showBrowserNotification(
  prefs: UiPreferences,
  title: string,
  body: string,
): Promise<void> {
  if (!prefs.notificationsEnabled) return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  if (!('Notification' in window)) return;

  if (Notification.permission === 'default') {
    try {
      await Notification.requestPermission();
    } catch {
      return;
    }
  }

  if (Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body,
        silent: true,
      });
    } catch {
      // Ignorar si el navegador bloquea notificaciones
    }
  }
}

export async function initStep1Enhancements(options?: {
  onAliasChanged?: (pin: string, alias: string) => void;
  onSearchQuery?: (query: string) => void;
}): Promise<Step1Controller> {
  let aliases: PinAliasMap = await loadPinAliases();
  let prefs: UiPreferences = await loadUiPreferences();

  document.body.classList.add('pin-step1-ready');

  const existingToolbar = document.getElementById('pin-step1-toolbar');
  if (existingToolbar) existingToolbar.remove();

  const toolbar = document.createElement('div');
  toolbar.id = 'pin-step1-toolbar';
  toolbar.className = 'pin-step1-toolbar';
  toolbar.innerHTML = `
    <button type="button" id="pin-btn-mobile-back" class="pin-btn-ghost pin-mobile-only" aria-label="Volver a chats">
      ← Chats
    </button>
    <div class="pin-search-wrap">
      <input
        type="search"
        id="pin-local-search"
        class="pin-search-input"
        placeholder="Buscar localmente en mensajes o PINs..."
        autocomplete="off"
      />
      <button type="button" id="pin-btn-clear-search" class="pin-btn-icon" title="Limpiar búsqueda">✕</button>
    </div>
    <div class="pin-step1-actions">
      <button type="button" id="pin-btn-edit-alias" class="pin-btn-secondary" title="Asignar alias local a un PIN">
        Alias PIN
      </button>
      <button type="button" id="pin-btn-toggle-sound" class="pin-btn-icon" title="Alternar sonido">
        ${prefs.soundEnabled ? '🔊' : '🔇'}
      </button>
      <button type="button" id="pin-btn-toggle-notif" class="pin-btn-icon" title="Alternar notificaciones del navegador">
        ${prefs.notificationsEnabled ? '🔔' : '🔕'}
      </button>
    </div>
  `;

  const appRoot = document.getElementById('app') ?? document.body;
  appRoot.prepend(toolbar);

  const backBtn = toolbar.querySelector('#pin-btn-mobile-back') as HTMLButtonElement;
  const searchInput = toolbar.querySelector('#pin-local-search') as HTMLInputElement;
  const clearSearchBtn = toolbar.querySelector('#pin-btn-clear-search') as HTMLButtonElement;
  const aliasBtn = toolbar.querySelector('#pin-btn-edit-alias') as HTMLButtonElement;
  const soundBtn = toolbar.querySelector('#pin-btn-toggle-sound') as HTMLButtonElement;
  const notifBtn = toolbar.querySelector('#pin-btn-toggle-notif') as HTMLButtonElement;

  const getDisplayName = (pin: string): string => {
    const clean = pin.trim().toUpperCase();
    const alias = aliases[clean];
    return alias ? `${alias} (${clean})` : clean;
  };

  const applySearchFilter = (query: string): void => {
    const q = query.trim().toLowerCase();
    const searchableNodes = document.querySelectorAll<HTMLElement>(
      '[data-searchable], .conversation-item, .conv-item, .chat-item, .message-item, .msg-item, .bubble',
    );

    searchableNodes.forEach((el) => {
      if (
        el.querySelector(
          '[data-searchable], .conversation-item, .conv-item, .chat-item, .message-item, .msg-item, .bubble',
        )
      ) {
        return;
      }
      if (!q) {
        el.classList.remove('pin-search-hidden');
        return;
      }
      const text = (el.textContent ?? '').toLowerCase();
      el.classList.toggle('pin-search-hidden', !text.includes(q));
    });

    options?.onSearchQuery?.(query);
  };

  const refreshSidebarBadges = (): void => {
    const items = document.querySelectorAll<HTMLElement>(
      '[data-pin], .conversation-item, .conv-item, .chat-item',
    );
    items.forEach((el) => {
      const rawText = el.textContent ?? '';
      const match =
        el.dataset.pin ?? rawText.match(/\b[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}\b/i)?.[0];
      if (!match) return;
      const pinKey = match.trim().toUpperCase();
      const alias = aliases[pinKey];
      let badge = el.querySelector('.pin-alias-pill') as HTMLElement | null;
      if (alias) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'pin-alias-pill';
          el.prepend(badge);
        }
        badge.textContent = alias;
      } else if (badge) {
        badge.remove();
      }
    });
  };

  const setAliasForPin = async (pin: string, alias: string): Promise<void> => {
    const cleanPin = pin.trim().toUpperCase();
    aliases = await setPinAlias(cleanPin, alias);
    window.dispatchEvent(new CustomEvent("pin:aliases-updated", { detail: { aliases } }));
    refreshSidebarBadges();
    options?.onAliasChanged?.(cleanPin, aliases[cleanPin] ?? '');
  };

  backBtn.addEventListener('click', () => {
    document.body.classList.remove('pin-mobile-chat-open');
  });

  searchInput.addEventListener('input', () => {
    applySearchFilter(searchInput.value);
  });

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    applySearchFilter('');
    searchInput.focus();
  });

  aliasBtn.addEventListener('click', async () => {
    const targetPin = window.prompt(
      'Ingresa el PIN (ej. TPP1-MET5) al que quieres asignar un alias local:',
    );
    if (!targetPin || !targetPin.trim()) return;
    const cleanPin = targetPin.trim().toUpperCase();
    const currentAlias = aliases[cleanPin] ?? '';
    const nextAlias = window.prompt(
      `Alias local para ${cleanPin} (déjalo vacío para quitarlo):`,
      currentAlias,
    );
    if (nextAlias === null) return;
    await setAliasForPin(cleanPin, nextAlias);
  });

  soundBtn.addEventListener('click', async () => {
    prefs = { ...prefs, soundEnabled: !prefs.soundEnabled };
    soundBtn.textContent = prefs.soundEnabled ? '🔊' : '🔇';
    await saveUiPreferences(prefs);
    if (prefs.soundEnabled) playSoftTone(true);
  });

  const renderNotifBtn = (enabled: boolean, busy = false): void => {
    notifBtn.dataset.busy = busy ? '1' : '0';
    notifBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    notifBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    notifBtn.classList.toggle('pin-notif-active', enabled && !busy);
    notifBtn.classList.toggle('pin-notif-muted', !enabled && !busy);
    notifBtn.textContent = busy ? '⏳' : enabled ? '🔔' : '🔕';
    notifBtn.title = busy
      ? 'Actualizando notificaciones…'
      : enabled
        ? 'Notificaciones activadas (toca para desactivar)'
        : 'Notificaciones desactivadas (toca para activar)';
  };

  const getInitialNotifEnabled = (): boolean => {
    try {
      const saved = window.localStorage.getItem('pin_mls_notif_enabled_v1');
      if (saved === '0') return false;
      if (saved === '1') {
        return !('Notification' in window) || Notification.permission === 'granted';
      }
    } catch {
      // Ignorado
    }
    if ('Notification' in window && Notification.permission !== 'granted') {
      return false;
    }
    return Boolean(prefs.notificationsEnabled);
  };

  prefs = { ...prefs, notificationsEnabled: getInitialNotifEnabled() };
  renderNotifBtn(prefs.notificationsEnabled, false);

  window.addEventListener('pin:notif-state', (ev: Event) => {
    const detail = (ev as CustomEvent<{ enabled?: boolean; busy?: boolean }>).detail ?? {};
    if (typeof detail.enabled === 'boolean') {
      prefs = { ...prefs, notificationsEnabled: detail.enabled };
      void saveUiPreferences(prefs);
    }
    renderNotifBtn(prefs.notificationsEnabled, Boolean(detail.busy));
  });

  notifBtn.addEventListener('click', () => {
    if (notifBtn.dataset.busy === '1') return;
    const permGranted = !('Notification' in window) || Notification.permission === 'granted';
    const currentlyActive = Boolean(prefs.notificationsEnabled) && permGranted;
    const desiredEnabled = !currentlyActive;

    renderNotifBtn(prefs.notificationsEnabled, true);
    window.dispatchEvent(
      new CustomEvent('pin:notif-toggle', {
        detail: { enabled: desiredEnabled },
      }),
    );
  });

  document.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.conversation-item, .conv-item, .chat-item, [data-open-chat]')) {
      if (window.matchMedia('(max-width: 768px)').matches) {
        document.body.classList.add('pin-mobile-chat-open');
      }
    }
  });

  refreshSidebarBadges();

  return {
    getDisplayName,
    setAliasForPin,
    getAliases: () => ({ ...aliases }),
    openMobileChatView: () => {
      if (window.matchMedia('(max-width: 768px)').matches) {
        document.body.classList.add('pin-mobile-chat-open');
      }
    },
    closeMobileChatView: () => {
      document.body.classList.remove('pin-mobile-chat-open');
    },
    notifyIncomingMessage: (senderPin: string, previewText: string) => {
      playSoftTone(prefs.soundEnabled);
      void showBrowserNotification(
        prefs,
        `PIN-MLS · ${getDisplayName(senderPin)}`,
        previewText || 'Nuevo mensaje cifrado recibido',
      );
    },
    applySearchFilter,
    refreshSidebarBadges,
  };
}
