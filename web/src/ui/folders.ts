import type { VaultGroup } from '../types.js';

export interface ChatFolder {
  id: string;
  name: string;
  icon: string;
  hideFromMain: boolean;
  chatKeys: string[]; // peerPin compacto (8 chars) o groupIdB64 para grupos multi-PIN
}

export interface FoldersState {
  version: 1;
  updatedAt: number;
  folders: ChatFolder[];
}

const FOLDERS_STORAGE_KEY = 'pin_mls_folders_v1';
const ACTIVE_FOLDER_KEY = 'pin_mls_active_folder_v1';

const DEFAULT_FOLDERS: ChatFolder[] = [
  { id: 'work', name: 'Trabajo', icon: '💼', hideFromMain: false, chatKeys: [] },
  { id: 'family', name: 'Familia', icon: '🏠', hideFromMain: false, chatKeys: [] },
  { id: 'study', name: 'Estudios', icon: '📚', hideFromMain: false, chatKeys: [] },
];

function normalizeCompactPin(pin: string): string {
  return pin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function getChatFolderKey(grp: Pick<VaultGroup, 'peerPin' | 'groupIdB64'>): string {
  const compact = normalizeCompactPin(grp.peerPin || '');
  if (compact.length === 8 && !(grp.peerPin || '').includes(',')) {
    return `pin:${compact}`;
  }
  return `gid:${grp.groupIdB64}`;
}

export function loadFoldersState(): FoldersState {
  try {
    const raw = window.localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FoldersState>;
      if (parsed && Array.isArray(parsed.folders)) {
        const cleanFolders: ChatFolder[] = parsed.folders
          .filter((f): f is ChatFolder => Boolean(f && typeof f.id === 'string' && typeof f.name === 'string'))
          .map((f) => ({
            id: f.id.trim().slice(0, 32),
            name: f.name.trim().slice(0, 24) || 'Carpeta',
            icon: typeof f.icon === 'string' && f.icon.trim() ? f.icon.trim().slice(0, 4) : '📁',
            hideFromMain: Boolean(f.hideFromMain),
            chatKeys: Array.isArray(f.chatKeys)
              ? Array.from(new Set(f.chatKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)))
              : [],
          }));
        return {
          version: 1,
          updatedAt: typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
          folders: cleanFolders,
        };
      }
    }
  } catch {
    // Fallback por defecto
  }
  return {
    version: 1,
    updatedAt: 0,
    folders: DEFAULT_FOLDERS.map((f) => ({ ...f, chatKeys: [...f.chatKeys] })),
  };
}

export function saveFoldersState(state: FoldersState, source: 'local' | 'sync' = 'local'): void {
  const next: FoldersState = {
    version: 1,
    updatedAt: source === 'local' ? Date.now() : state.updatedAt,
    folders: state.folders,
  };
  try {
    window.localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignorado
  }
  window.dispatchEvent(new CustomEvent('pin:folders-changed', { detail: { state: next, source } }));
  if (source === 'local') {
    window.dispatchEvent(new CustomEvent('pin:prefs-updated', { detail: { kind: 'folders' } }));
  }
}

export function applySyncedFoldersState(incoming: unknown): boolean {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return false;
  const rec = incoming as Partial<FoldersState>;
  if (!Array.isArray(rec.folders)) return false;
  const incomingTs = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0;
  const current = loadFoldersState();
  if (incomingTs > 0 && current.updatedAt > incomingTs) return false;

  const cleanFolders: ChatFolder[] = rec.folders
    .filter((f): f is ChatFolder => Boolean(f && typeof f.id === 'string' && typeof f.name === 'string'))
    .map((f) => ({
      id: f.id.trim().slice(0, 32),
      name: f.name.trim().slice(0, 24) || 'Carpeta',
      icon: typeof f.icon === 'string' && f.icon.trim() ? f.icon.trim().slice(0, 4) : '📁',
      hideFromMain: Boolean(f.hideFromMain),
      chatKeys: Array.isArray(f.chatKeys)
        ? Array.from(new Set(f.chatKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)))
        : [],
    }));

  saveFoldersState({ version: 1, updatedAt: incomingTs || Date.now(), folders: cleanFolders }, 'sync');
  return true;
}

export function getActiveFolderId(): string {
  try {
    return window.localStorage.getItem(ACTIVE_FOLDER_KEY) || 'all';
  } catch {
    return 'all';
  }
}

export function setActiveFolderId(folderId: string): void {
  try {
    window.localStorage.setItem(ACTIVE_FOLDER_KEY, folderId);
  } catch {
    // Ignorado
  }
  window.dispatchEvent(new CustomEvent('pin:folders-changed', { detail: { activeFolderId: folderId } }));
}

export function filterGroupsByFolder(groups: VaultGroup[], folderId: string): VaultGroup[] {
  const state = loadFoldersState();
  if (folderId === 'all') {
    const hiddenKeys = new Set<string>();
    for (const f of state.folders) {
      if (f.hideFromMain) {
        for (const k of f.chatKeys) hiddenKeys.add(k);
      }
    }
    if (hiddenKeys.size === 0) return groups;
    return groups.filter((g) => !hiddenKeys.has(getChatFolderKey(g)));
  }

  const target = state.folders.find((f) => f.id === folderId);
  if (!target) return groups;
  const keySet = new Set(target.chatKeys);
  return groups.filter((g) => keySet.has(getChatFolderKey(g)));
}

export function renderFolderTabs(container: HTMLElement | null, allGroups: VaultGroup[]): string {
  if (!container) return 'all';
  const state = loadFoldersState();
  let activeId = getActiveFolderId();
  if (activeId !== 'all' && !state.folders.some((f) => f.id === activeId)) {
    activeId = 'all';
    setActiveFolderId('all');
  }

  container.innerHTML = '';

  const makeTab = (
    id: string,
    label: string,
    count: number,
    opts?: { isHiddenFromMain?: boolean; onContext?: () => void },
  ) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pin-folder-tab ${activeId === id ? 'is-active' : ''}`;
    btn.title = opts?.isHiddenFromMain
      ? `${label} (chats ocultos de la lista principal · clic derecho para editar)`
      : id === 'all'
        ? 'Lista principal de chats'
        : `${label} (clic derecho para editar carpeta)`;

    const textSpan = document.createElement('span');
    textSpan.textContent = label;
    btn.appendChild(textSpan);

    if (count > 0) {
      const badge = document.createElement('span');
      badge.className = 'pin-folder-count';
      badge.textContent = String(count);
      btn.appendChild(badge);
    }

    btn.addEventListener('click', () => {
      setActiveFolderId(id);
    });

    if (opts?.onContext) {
      btn.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        opts.onContext?.();
      });
    }

    return btn;
  };

  const mainCount = filterGroupsByFolder(allGroups, 'all').length;
  container.appendChild(makeTab('all', 'Todos', mainCount));

  for (const folder of state.folders) {
    const count = filterGroupsByFolder(allGroups, folder.id).length;
    const label = `${folder.icon} ${folder.name}${folder.hideFromMain ? ' 🙈' : ''}`;
    container.appendChild(
      makeTab(folder.id, label, count, {
        isHiddenFromMain: folder.hideFromMain,
        onContext: () => openManageFoldersModal(folder.id),
      }),
    );
  }

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'pin-folder-tab pin-folder-add-btn';
  addBtn.textContent = '＋';
  addBtn.title = 'Crear o administrar carpetas';
  addBtn.addEventListener('click', () => openManageFoldersModal());
  container.appendChild(addBtn);

  return activeId;
}

export function openAssignChatToFoldersModal(grp: VaultGroup, chatLabel: string): void {
  const existing = document.getElementById('pin-folder-modal-overlay');
  if (existing) existing.remove();

  const state = loadFoldersState();
  const chatKey = getChatFolderKey(grp);

  const overlay = document.createElement('div');
  overlay.id = 'pin-folder-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-folder-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = `📁 Carpetas para ${chatLabel}`;

  const list = document.createElement('div');
  list.className = 'pin-folder-checklist';

  const checkboxes = new Map<string, HTMLInputElement>();

  for (const folder of state.folders) {
    const row = document.createElement('label');
    row.className = 'pin-folder-check-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = folder.chatKeys.includes(chatKey);
    checkboxes.set(folder.id, cb);

    const text = document.createElement('span');
    text.textContent = `${folder.icon} ${folder.name}${folder.hideFromMain ? ' (oculta de Todos)' : ''}`;

    row.append(cb, text);
    list.appendChild(row);
  }

  if (state.folders.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted-small';
    empty.textContent = 'Aún no tienes carpetas. Crea una nueva primero.';
    list.appendChild(empty);
  }

  const actions = document.createElement('div');
  actions.className = 'pin-alias-modal-actions';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pin-msg-action-btn is-primary';
  saveBtn.textContent = 'Guardar';
  saveBtn.addEventListener('click', () => {
    for (const folder of state.folders) {
      const checked = checkboxes.get(folder.id)?.checked ?? false;
      const set = new Set(folder.chatKeys);
      if (checked) set.add(chatKey);
      else set.delete(chatKey);
      folder.chatKeys = Array.from(set);
    }
    saveFoldersState(state, 'local');
    overlay.remove();
  });

  const manageBtn = document.createElement('button');
  manageBtn.type = 'button';
  manageBtn.className = 'pin-msg-action-btn';
  manageBtn.textContent = '⚙️ Carpetas';
  manageBtn.addEventListener('click', () => {
    overlay.remove();
    openManageFoldersModal();
  });

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'pin-msg-action-btn is-cancel';
  cancelBtn.textContent = 'Cerrar';
  cancelBtn.addEventListener('click', () => overlay.remove());

  actions.append(saveBtn, manageBtn, cancelBtn);
  card.append(title, list, actions);
  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
}

export function openManageFoldersModal(editFolderId?: string): void {
  const existing = document.getElementById('pin-folder-modal-overlay');
  if (existing) existing.remove();

  const state = loadFoldersState();
  const editing = editFolderId ? state.folders.find((f) => f.id === editFolderId) : undefined;

  const overlay = document.createElement('div');
  overlay.id = 'pin-folder-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-folder-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = editing ? `Editar carpeta: ${editing.name}` : '📁 Administrar carpetas';

  const formRow = document.createElement('div');
  formRow.className = 'pin-folder-form-row';

  const iconInput = document.createElement('input');
  iconInput.type = 'text';
  iconInput.className = 'pin-alias-modal-input pin-folder-icon-input';
  iconInput.maxLength = 4;
  iconInput.placeholder = '📁';
  iconInput.value = editing?.icon ?? '📁';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'pin-alias-modal-input';
  nameInput.maxLength = 24;
  nameInput.placeholder = 'Nombre (ej: Clientes, VIP...)';
  nameInput.value = editing?.name ?? '';

  formRow.append(iconInput, nameInput);

  const hideLabel = document.createElement('label');
  hideLabel.className = 'pin-folder-check-row';
  const hideCb = document.createElement('input');
  hideCb.type = 'checkbox';
  hideCb.checked = editing?.hideFromMain ?? false;
  const hideText = document.createElement('span');
  hideText.textContent = 'Ocultar estos chats de la lista principal («Todos»)';
  hideLabel.append(hideCb, hideText);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pin-msg-action-btn is-primary';
  saveBtn.textContent = editing ? 'Guardar cambios' : 'Crear carpeta';
  saveBtn.addEventListener('click', () => {
    const cleanName = nameInput.value.trim();
    if (!cleanName) {
      nameInput.focus();
      return;
    }
    const cleanIcon = iconInput.value.trim() || '📁';
    if (editing) {
      editing.name = cleanName;
      editing.icon = cleanIcon;
      editing.hideFromMain = hideCb.checked;
    } else {
      state.folders.push({
        id: `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        icon: cleanIcon,
        hideFromMain: hideCb.checked,
        chatKeys: [],
      });
    }
    saveFoldersState(state, 'local');
    overlay.remove();
  });

  card.append(title, formRow, hideLabel, saveBtn);

  if (state.folders.length > 0) {
    const existingList = document.createElement('div');
    existingList.className = 'pin-folder-manage-list';
    for (const f of state.folders) {
      const row = document.createElement('div');
      row.className = 'pin-folder-manage-item';

      const info = document.createElement('span');
      info.textContent = `${f.icon} ${f.name}${f.hideFromMain ? ' · 🙈 Oculta de Todos' : ''} (${f.chatKeys.length})`;

      const btns = document.createElement('div');
      btns.className = 'pin-folder-manage-btns';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-sm btn-secondary';
      editBtn.textContent = '✏️';
      editBtn.title = 'Editar carpeta';
      editBtn.addEventListener('click', () => openManageFoldersModal(f.id));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-sm btn-danger-ghost';
      delBtn.textContent = '🗑️';
      delBtn.title = 'Eliminar carpeta';
      delBtn.addEventListener('click', () => {
        if (!window.confirm(`¿Eliminar la carpeta "${f.name}"? (Tus chats no se borran)`)) return;
        state.folders = state.folders.filter((item) => item.id !== f.id);
        saveFoldersState(state, 'local');
        openManageFoldersModal();
      });

      btns.append(editBtn, delBtn);
      row.append(info, btns);
      existingList.appendChild(row);
    }
    card.appendChild(existingList);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pin-msg-action-btn is-cancel';
  closeBtn.textContent = 'Cerrar';
  closeBtn.addEventListener('click', () => overlay.remove());
  card.appendChild(closeBtn);

  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
  nameInput.focus();
}
