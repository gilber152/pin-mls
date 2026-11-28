export type FontPresetId = 'system' | 'rounded' | 'serif' | 'mono';

export interface ThemePreferences {
  version: 1;
  updatedAt: number;
  presetId: string;
  accentColor: string;
  bubbleMineBg: string;
  bubbleTheirsBg: string;
  chatBg: string;
  panelBg: string;
  fontPreset: FontPresetId;
  fontSizePx: number;
}

const THEME_STORAGE_KEY = 'pin_mls_theme_prefs_v1';

interface ThemePreset {
  id: string;
  label: string;
  accentColor: string;
  bubbleMineBg: string;
  bubbleTheirsBg: string;
  chatBg: string;
  panelBg: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'midnight',
    label: 'Noche Azul (Original)',
    accentColor: '#4f7cff',
    bubbleMineBg: '#1d4ed8',
    bubbleTheirsBg: '#182242',
    chatBg: '#0b1020',
    panelBg: '#121933',
  },
  {
    id: 'oled',
    label: 'Oscuro OLED',
    accentColor: '#0ea5e9',
    bubbleMineBg: '#0369a1',
    bubbleTheirsBg: '#18181b',
    chatBg: '#000000',
    panelBg: '#09090b',
  },
  {
    id: 'light',
    label: 'Claro Limpio',
    accentColor: '#2563eb',
    bubbleMineBg: '#dbeafe',
    bubbleTheirsBg: '#ffffff',
    chatBg: '#f1f5f9',
    panelBg: '#ffffff',
  },
  {
    id: 'emerald',
    label: 'Bosque Esmeralda',
    accentColor: '#10b981',
    bubbleMineBg: '#065f46',
    bubbleTheirsBg: '#132a24',
    chatBg: '#071512',
    panelBg: '#0c201b',
  },
  {
    id: 'neon',
    label: 'Púrpura Neón',
    accentColor: '#a855f7',
    bubbleMineBg: '#6d28d9',
    bubbleTheirsBg: '#23163b',
    chatBg: '#10081f',
    panelBg: '#170d2b',
  },
];

const FONT_STACKS: Record<FontPresetId, string> = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  rounded: '"Nunito", "Quicksand", "Trebuchet MS", system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", Cambria, serif',
  mono: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace',
};

function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim());
}

function getContrastTextColor(hex: string): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#0f172a' : '#f8fafc';
}

export function getDefaultThemePrefs(): ThemePreferences {
  const base = THEME_PRESETS[0]!;
  return {
    version: 1,
    updatedAt: 0,
    presetId: base.id,
    accentColor: base.accentColor,
    bubbleMineBg: base.bubbleMineBg,
    bubbleTheirsBg: base.bubbleTheirsBg,
    chatBg: base.chatBg,
    panelBg: base.panelBg,
    fontPreset: 'system',
    fontSizePx: 15,
  };
}

export function loadThemePrefs(): ThemePreferences {
  const def = getDefaultThemePrefs();
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<ThemePreferences>;
    return {
      version: 1,
      updatedAt: typeof p.updatedAt === 'number' && Number.isFinite(p.updatedAt) ? p.updatedAt : 0,
      presetId: typeof p.presetId === 'string' ? p.presetId : def.presetId,
      accentColor: isHexColor(p.accentColor) ? p.accentColor : def.accentColor,
      bubbleMineBg: isHexColor(p.bubbleMineBg) ? p.bubbleMineBg : def.bubbleMineBg,
      bubbleTheirsBg: isHexColor(p.bubbleTheirsBg) ? p.bubbleTheirsBg : def.bubbleTheirsBg,
      chatBg: isHexColor(p.chatBg) ? p.chatBg : def.chatBg,
      panelBg: isHexColor(p.panelBg) ? p.panelBg : def.panelBg,
      fontPreset:
        p.fontPreset && p.fontPreset in FONT_STACKS ? (p.fontPreset as FontPresetId) : def.fontPreset,
      fontSizePx:
        typeof p.fontSizePx === 'number' && p.fontSizePx >= 13 && p.fontSizePx <= 19
          ? Math.round(p.fontSizePx)
          : def.fontSizePx,
    };
  } catch {
    return def;
  }
}

export function applyThemePrefs(prefs: ThemePreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDefault =
    prefs.presetId === 'midnight' &&
    prefs.accentColor.toLowerCase() === '#4f7cff' &&
    prefs.bubbleMineBg.toLowerCase() === '#1d4ed8' &&
    prefs.bubbleTheirsBg.toLowerCase() === '#182242' &&
    prefs.chatBg.toLowerCase() === '#0b1020' &&
    prefs.panelBg.toLowerCase() === '#121933' &&
    prefs.fontPreset === 'system' &&
    prefs.fontSizePx === 15;

  root.style.setProperty('--pin-accent', prefs.accentColor);
  root.style.setProperty('--accent', prefs.accentColor);
  root.style.setProperty('--pin-bubble-mine-bg', prefs.bubbleMineBg);
  root.style.setProperty('--pin-bubble-mine-fg', getContrastTextColor(prefs.bubbleMineBg));
  root.style.setProperty('--pin-bubble-theirs-bg', prefs.bubbleTheirsBg);
  root.style.setProperty('--pin-bubble-theirs-fg', getContrastTextColor(prefs.bubbleTheirsBg));
  root.style.setProperty('--pin-chat-bg', prefs.chatBg);
  root.style.setProperty('--pin-panel-bg', prefs.panelBg);
  root.style.setProperty('--pin-panel-fg', getContrastTextColor(prefs.panelBg));
  root.style.setProperty('--pin-font-family', FONT_STACKS[prefs.fontPreset] ?? FONT_STACKS.system);
  root.style.setProperty('--pin-msg-font-size', `${prefs.fontSizePx}px`);

  document.body.classList.toggle('pin-theme-custom', !isDefault);
}

export function saveThemePrefs(prefs: ThemePreferences, source: 'local' | 'sync' = 'local'): void {
  const next: ThemePreferences = {
    ...prefs,
    version: 1,
    updatedAt: source === 'local' ? Date.now() : prefs.updatedAt,
  };
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignorado
  }
  applyThemePrefs(next);
  if (source === 'local') {
    window.dispatchEvent(new CustomEvent('pin:prefs-updated', { detail: { kind: 'theme' } }));
  }
}

export function applySyncedThemePrefs(incoming: unknown): boolean {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return false;
  const p = incoming as Partial<ThemePreferences>;
  const incomingTs = typeof p.updatedAt === 'number' && Number.isFinite(p.updatedAt) ? p.updatedAt : 0;
  const current = loadThemePrefs();
  if (incomingTs > 0 && current.updatedAt > incomingTs) return false;

  const def = getDefaultThemePrefs();
  const merged: ThemePreferences = {
    version: 1,
    updatedAt: incomingTs || Date.now(),
    presetId: typeof p.presetId === 'string' ? p.presetId : def.presetId,
    accentColor: isHexColor(p.accentColor) ? p.accentColor : def.accentColor,
    bubbleMineBg: isHexColor(p.bubbleMineBg) ? p.bubbleMineBg : def.bubbleMineBg,
    bubbleTheirsBg: isHexColor(p.bubbleTheirsBg) ? p.bubbleTheirsBg : def.bubbleTheirsBg,
    chatBg: isHexColor(p.chatBg) ? p.chatBg : def.chatBg,
    panelBg: isHexColor(p.panelBg) ? p.panelBg : def.panelBg,
    fontPreset:
      p.fontPreset && p.fontPreset in FONT_STACKS ? (p.fontPreset as FontPresetId) : def.fontPreset,
    fontSizePx:
      typeof p.fontSizePx === 'number' && p.fontSizePx >= 13 && p.fontSizePx <= 19
        ? Math.round(p.fontSizePx)
        : def.fontSizePx,
  };

  saveThemePrefs(merged, 'sync');
  return true;
}

export function openAppearanceModal(): void {
  const existing = document.getElementById('pin-theme-modal-overlay');
  if (existing) existing.remove();

  let draft = loadThemePrefs();

  const overlay = document.createElement('div');
  overlay.id = 'pin-theme-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-theme-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = '🎨 Apariencia y personalización';

  const presetsWrap = document.createElement('div');
  presetsWrap.className = 'pin-theme-presets';

  const makeColorRow = (label: string, value: string, onChange: (val: string) => void) => {
    const row = document.createElement('label');
    row.className = 'pin-theme-row';
    const span = document.createElement('span');
    span.textContent = label;
    const input = document.createElement('input');
    input.type = 'color';
    input.value = value;
    input.addEventListener('input', () => {
      draft.presetId = 'custom';
      onChange(input.value);
      applyThemePrefs(draft);
    });
    row.append(span, input);
    return { row, input };
  };

  const cMine = makeColorRow('Burbuja enviada (tú)', draft.bubbleMineBg, (v) => { draft.bubbleMineBg = v; });
  const cTheirs = makeColorRow('Burbuja recibida', draft.bubbleTheirsBg, (v) => { draft.bubbleTheirsBg = v; });
  const cAccent = makeColorRow('Color de acento / botones', draft.accentColor, (v) => { draft.accentColor = v; });
  const cChat = makeColorRow('Fondo del chat', draft.chatBg, (v) => { draft.chatBg = v; });
  const cPanel = makeColorRow('Fondo de paneles', draft.panelBg, (v) => { draft.panelBg = v; });

  for (const preset of THEME_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pin-theme-preset-btn ${draft.presetId === preset.id ? 'is-active' : ''}`;
    btn.textContent = preset.label;
    btn.style.borderLeft = `6px solid ${preset.accentColor}`;
    btn.addEventListener('click', () => {
      draft = {
        ...draft,
        presetId: preset.id,
        accentColor: preset.accentColor,
        bubbleMineBg: preset.bubbleMineBg,
        bubbleTheirsBg: preset.bubbleTheirsBg,
        chatBg: preset.chatBg,
        panelBg: preset.panelBg,
      };
      cMine.input.value = draft.bubbleMineBg;
      cTheirs.input.value = draft.bubbleTheirsBg;
      cAccent.input.value = draft.accentColor;
      cChat.input.value = draft.chatBg;
      cPanel.input.value = draft.panelBg;
      presetsWrap.querySelectorAll('.pin-theme-preset-btn').forEach((el) => el.classList.remove('is-active'));
      btn.classList.add('is-active');
      applyThemePrefs(draft);
    });
    presetsWrap.appendChild(btn);
  }

  const fontRow = document.createElement('label');
  fontRow.className = 'pin-theme-row';
  const fontLabel = document.createElement('span');
  fontLabel.textContent = 'Tipografía';
  const fontSelect = document.createElement('select');
  fontSelect.className = 'pin-alias-modal-input pin-theme-select';
  const fontOpts: Array<[FontPresetId, string]> = [
    ['system', 'Sistema (Moderna)'],
    ['rounded', 'Redondeada'],
    ['serif', 'Editorial (Serif)'],
    ['mono', 'Técnica (Monospace)'],
  ];
  for (const [val, text] of fontOpts) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = text;
    if (draft.fontPreset === val) opt.selected = true;
    fontSelect.appendChild(opt);
  }
  fontSelect.addEventListener('change', () => {
    draft.fontPreset = fontSelect.value as FontPresetId;
    applyThemePrefs(draft);
  });
  fontRow.append(fontLabel, fontSelect);

  const sizeRow = document.createElement('label');
  sizeRow.className = 'pin-theme-row';
  const sizeLabel = document.createElement('span');
  sizeLabel.textContent = `Tamaño de texto (${draft.fontSizePx}px)`;
  const sizeInput = document.createElement('input');
  sizeInput.type = 'range';
  sizeInput.min = '13';
  sizeInput.max = '19';
  sizeInput.step = '1';
  sizeInput.value = String(draft.fontSizePx);
  sizeInput.addEventListener('input', () => {
    draft.fontSizePx = Number(sizeInput.value);
    sizeLabel.textContent = `Tamaño de texto (${draft.fontSizePx}px)`;
    applyThemePrefs(draft);
  });
  sizeRow.append(sizeLabel, sizeInput);

  const actions = document.createElement('div');
  actions.className = 'pin-alias-modal-actions';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pin-msg-action-btn is-primary';
  saveBtn.textContent = 'Guardar tema';
  saveBtn.addEventListener('click', () => {
    saveThemePrefs(draft, 'local');
    overlay.remove();
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'pin-msg-action-btn';
  resetBtn.textContent = 'Restablecer';
  resetBtn.addEventListener('click', () => {
    const def = getDefaultThemePrefs();
    saveThemePrefs(def, 'local');
    overlay.remove();
  });

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'pin-msg-action-btn is-cancel';
  cancelBtn.textContent = 'Cancelar';
  cancelBtn.addEventListener('click', () => {
    applyThemePrefs(loadThemePrefs());
    overlay.remove();
  });

  actions.append(saveBtn, resetBtn, cancelBtn);
  card.append(
    title,
    presetsWrap,
    cMine.row,
    cTheirs.row,
    cAccent.row,
    cChat.row,
    cPanel.row,
    fontRow,
    sizeRow,
    actions,
  );
  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) {
      applyThemePrefs(loadThemePrefs());
      overlay.remove();
    }
  });
  document.body.appendChild(overlay);
}
