export interface ServerScheduledItem {
  id: string;
  groupIdB64: string;
  clientMsgId: string;
  silent: boolean;
  deliverAtMs: number;
  status: 'pending' | 'epoch_stale' | string;
}

interface LocalScheduledPreview {
  text: string;
  deliverAtMs: number;
  silent: boolean;
}

const PREVIEW_STORAGE_KEY = 'pin_mls_scheduled_previews_v1';

function loadPreviewMap(): Record<string, LocalScheduledPreview> {
  try {
    const raw = window.localStorage.getItem(PREVIEW_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, LocalScheduledPreview>)
      : {};
  } catch {
    return {};
  }
}

function savePreviewMap(map: Record<string, LocalScheduledPreview>): void {
  try {
    window.localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignorado
  }
}

export function rememberScheduledPreview(
  id: string,
  text: string,
  deliverAtMs: number,
  silent: boolean,
): void {
  const map = loadPreviewMap();
  map[id] = { text: text.slice(0, 140), deliverAtMs, silent };
  savePreviewMap(map);
}

export function forgetScheduledPreview(id: string): void {
  const map = loadPreviewMap();
  if (id in map) {
    delete map[id];
    savePreviewMap(map);
  }
}

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface OpenScheduleModalParams {
  chatLabel: string;
  initialText: string;
  initialSilent: boolean;
  onSchedule: (text: string, deliverAtMs: number, silent: boolean) => Promise<void>;
  onLoadList: () => Promise<ServerScheduledItem[]>;
  onCancelItem: (id: string) => Promise<void>;
}

export function openScheduleMessageModal(params: OpenScheduleModalParams): void {
  const existing = document.getElementById('pin-schedule-modal-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'pin-schedule-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-schedule-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = `⏰ Programar mensaje (${params.chatLabel})`;

  const msgInput = document.createElement('input');
  msgInput.type = 'text';
  msgInput.className = 'pin-alias-modal-input';
  msgInput.placeholder = 'Escribe el mensaje a programar...';
  msgInput.value = params.initialText;

  const dtInput = document.createElement('input');
  dtInput.type = 'datetime-local';
  dtInput.className = 'pin-alias-modal-input';
  const defaultMs = Date.now() + 10 * 60 * 1000;
  dtInput.min = toDatetimeLocalValue(Date.now() + 60 * 1000);
  dtInput.value = toDatetimeLocalValue(defaultMs);

  const silentRow = document.createElement('label');
  silentRow.className = 'pin-folder-check-row';
  const silentCb = document.createElement('input');
  silentCb.type = 'checkbox';
  silentCb.checked = params.initialSilent;
  const silentSpan = document.createElement('span');
  silentSpan.textContent = '🔕 Enviar en silencio (sin sonido ni vibración)';
  silentRow.append(silentCb, silentSpan);

  const statusMsg = document.createElement('div');
  statusMsg.className = 'muted-small';

  const actions = document.createElement('div');
  actions.className = 'pin-alias-modal-actions';

  const submitBtn = document.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'pin-msg-action-btn is-primary';
  submitBtn.textContent = '⏰ Programar';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pin-msg-action-btn is-cancel';
  closeBtn.textContent = 'Cerrar';
  closeBtn.addEventListener('click', () => overlay.remove());

  actions.append(submitBtn, closeBtn);

  const listWrap = document.createElement('div');
  listWrap.className = 'pin-folder-manage-list';
  listWrap.innerHTML = '<div class="muted-small">Cargando envíos programados…</div>';

  const refreshList = async () => {
    try {
      const items = await params.onLoadList();
      const previews = loadPreviewMap();
      listWrap.innerHTML = '';

      if (items.length === 0) {
        listWrap.innerHTML = '<div class="muted-small">No hay mensajes programados en este chat.</div>';
        return;
      }

      for (const item of items) {
        const row = document.createElement('div');
        row.className = 'pin-folder-manage-item';

        const info = document.createElement('div');
        const previewText = previews[item.id]?.text || '(Mensaje cifrado)';
        const when = new Date(item.deliverAtMs).toLocaleString([], {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        const staleTag = item.status === 'epoch_stale' ? ' · ⚠️ Época desactualizada' : '';
        const silentTag = item.silent ? ' 🔕' : '';
        info.textContent = `${when}${silentTag} — ${previewText}${staleTag}`;

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-sm btn-danger-ghost';
        cancelBtn.textContent = 'Cancelar';
        cancelBtn.addEventListener('click', async () => {
          cancelBtn.disabled = true;
          try {
            await params.onCancelItem(item.id);
            forgetScheduledPreview(item.id);
            await refreshList();
          } catch (err) {
            statusMsg.textContent = `Error cancelando: ${(err as Error).message}`;
            cancelBtn.disabled = false;
          }
        });

        row.append(info, cancelBtn);
        listWrap.appendChild(row);
      }
    } catch (err) {
      listWrap.innerHTML = `<div class="muted-small">Error cargando lista: ${(err as Error).message}</div>`;
    }
  };

  submitBtn.addEventListener('click', async () => {
    const cleanText = msgInput.value.trim();
    if (!cleanText) {
      statusMsg.textContent = 'Escribe un mensaje antes de programar.';
      msgInput.focus();
      return;
    }
    const deliverAtMs = new Date(dtInput.value).getTime();
    if (!Number.isFinite(deliverAtMs) || deliverAtMs < Date.now() + 30_000) {
      statusMsg.textContent = 'Elige una fecha y hora al menos 1 minuto en el futuro.';
      return;
    }

    submitBtn.disabled = true;
    statusMsg.textContent = 'Cifrando y programando en el servidor…';
    try {
      await params.onSchedule(cleanText, deliverAtMs, silentCb.checked);
      msgInput.value = '';
      statusMsg.textContent = 'Mensaje programado correctamente.';
      await refreshList();
    } catch (err) {
      statusMsg.textContent = `Error: ${(err as Error).message}`;
    } finally {
      submitBtn.disabled = false;
    }
  });

  card.append(title, msgInput, dtInput, silentRow, statusMsg, actions, listWrap);
  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
  void refreshList();
}
