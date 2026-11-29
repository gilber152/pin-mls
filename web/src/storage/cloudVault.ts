import type { VaultChatMessage, VaultState } from '../types.js';
import { applySyncedPinAliases, loadPinAliases } from './vaultDb.js';
import { archiveMessagesForPin } from './pinGroupConsolidator.js';
import { applySyncedFoldersState, loadFoldersState, type FoldersState } from '../ui/folders.js';
import { applySyncedThemePrefs, loadThemePrefs, type ThemePreferences } from '../ui/themeEngine.js';

const CLOUD_AUTO_SYNC_KEY = 'pin_mls_cloud_autosync_v1';
const CLOUD_LAST_SYNC_KEY = 'pin_mls_cloud_last_sync_v1';
const CLOUD_REVISION_KEY = 'pin_mls_cloud_revision_v1';
const CLOUD_HASH_KEY = 'pin_mls_cloud_hash_v1';
const MAX_MSGS_PER_CHAT = 300;

export interface CloudVaultSnapshot {
  schema: 1;
  updatedAtMs: number;
  pin: string;
  contacts: VaultState['contacts'];
  aliases: Record<string, string>;
  folders: FoldersState;
  theme: ThemePreferences;
  historyByPin: Record<string, VaultChatMessage[]>;
}

interface CloudVaultApiClient {
  authedFetch(vault: VaultState, path: string, init?: RequestInit): Promise<Response>;
}

function hexToUint8Array(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

async function computeSnapshotContentHash(snapshot: CloudVaultSnapshot): Promise<string> {
  const stable = {
    schema: snapshot.schema,
    pin: snapshot.pin,
    contacts: snapshot.contacts,
    aliases: snapshot.aliases,
    folders: snapshot.folders.folders,
    theme: { ...snapshot.theme, updatedAt: 0 },
    historyByPin: snapshot.historyByPin,
  };
  const data = new TextEncoder().encode(JSON.stringify(stable));
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(data));
  return bytesToHex(new Uint8Array(digest));
}

async function compressPayload(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    const out = new Uint8Array(raw.length + 1);
    out[0] = 0;
    out.set(raw, 1);
    return out;
  }
  try {
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    await writer.write(toArrayBuffer(raw));
    await writer.close();
    const compressedBuf = await new Response(cs.readable).arrayBuffer();
    const compressed = new Uint8Array(compressedBuf);
    const out = new Uint8Array(compressed.length + 1);
    out[0] = 1;
    out.set(compressed, 1);
    return out;
  } catch {
    const out = new Uint8Array(raw.length + 1);
    out[0] = 0;
    out.set(raw, 1);
    return out;
  }
}

async function decompressPayload(flagged: Uint8Array): Promise<Uint8Array> {
  if (flagged.length === 0) return new Uint8Array(0);
  const flag = flagged[0];
  const body = flagged.subarray(1);
  if (flag === 0) return body;
  if (flag === 1 && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    await writer.write(toArrayBuffer(body));
    await writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }
  throw new Error('Formato de compresión no soportado en este navegador');
}

async function deriveCloudAesKey(skInviteHex: string): Promise<CryptoKey> {
  const ikmBytes = hexToUint8Array(skInviteHex);
  const baseKey = await crypto.subtle.importKey('raw', toArrayBuffer(ikmBytes), 'HKDF', false, [
    'deriveKey',
  ]);
  const salt = new TextEncoder().encode('pin-mls-zk-cloud-vault-salt-v1');
  const info = new TextEncoder().encode('pin-mls-zk-cloud-vault-aes256gcm-v1');
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function isCloudAutoSyncEnabled(): boolean {
  try {
    const v = window.localStorage.getItem(CLOUD_AUTO_SYNC_KEY);
    return v === null ? true : v === '1';
  } catch {
    return true;
  }
}

export function setCloudAutoSyncEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(CLOUD_AUTO_SYNC_KEY, enabled ? '1' : '0');
  } catch {
    // Ignorado
  }
}

export function getLastCloudSyncMs(): number {
  try {
    const v = Number(window.localStorage.getItem(CLOUD_LAST_SYNC_KEY) ?? '0');
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

function setLastCloudSyncMs(ts: number): void {
  try {
    window.localStorage.setItem(CLOUD_LAST_SYNC_KEY, String(ts));
  } catch {
    // Ignorado
  }
}

function getLastCloudRevision(): number {
  try {
    const v = Number(window.localStorage.getItem(CLOUD_REVISION_KEY) ?? '0');
    return Number.isSafeInteger(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
}

function setLastCloudRevision(rev: number): void {
  try {
    window.localStorage.setItem(CLOUD_REVISION_KEY, String(Math.max(0, rev)));
  } catch {
    // Ignorado
  }
}

function getLastCloudHash(): string {
  try {
    return window.localStorage.getItem(CLOUD_HASH_KEY) ?? '';
  } catch {
    return '';
  }
}

function setLastCloudHash(hash: string): void {
  try {
    if (!hash) window.localStorage.removeItem(CLOUD_HASH_KEY);
    else window.localStorage.setItem(CLOUD_HASH_KEY, hash);
  } catch {
    // Ignorado
  }
}

function isInternalControlMessage(text: string): boolean {
  if (!text) return true;
  return (
    text.includes('"__pin_alias_sync"') ||
    text.includes('"__pin_history_sync"') ||
    text.includes('"__pin_prefs_sync"') ||
    text.includes('"__pin_msg_delete"') ||
    text.includes('"__pin_delete"')
  );
}

function normalizeCompactPin(pin: string): string {
  return pin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export async function buildCloudSnapshot(vault: VaultState): Promise<CloudVaultSnapshot> {
  const ownCompact = normalizeCompactPin(vault.pin);
  const historyByPin: Record<string, VaultChatMessage[]> = {};

  for (const grp of Object.values(vault.groups)) {
    const peerCompact = normalizeCompactPin(grp.peerPin || '');
    if (peerCompact.length !== 8 || peerCompact === ownCompact) continue;
    const cleanMsgs = grp.messages
      .filter((m) => !isInternalControlMessage(m.text))
      .slice(-MAX_MSGS_PER_CHAT);
    if (cleanMsgs.length > 0) {
      historyByPin[peerCompact] = cleanMsgs;
    }
  }

  return {
    schema: 1,
    updatedAtMs: Date.now(),
    pin: vault.pin,
    contacts: Array.isArray(vault.contacts) ? vault.contacts : [],
    aliases: await loadPinAliases(),
    folders: loadFoldersState(),
    theme: loadThemePrefs(),
    historyByPin,
  };
}

export async function uploadCloudVaultSnapshot(
  vault: VaultState,
  api: CloudVaultApiClient,
  opts?: { force?: boolean },
): Promise<{ sizeBytes: number; updatedAtMs: number; skipped?: boolean }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snapshot = await buildCloudSnapshot(vault);
    const contentHash = await computeSnapshotContentHash(snapshot);
    const currentRev = getLastCloudRevision();

    if (!opts?.force && attempt === 0 && currentRev > 0 && contentHash === getLastCloudHash()) {
      return { sizeBytes: 0, updatedAtMs: getLastCloudSyncMs(), skipped: true };
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(snapshot));
    const packed = await compressPayload(jsonBytes);
    const key = await deriveCloudAesKey(vault.skInviteHex);
    const iv = crypto.getRandomValues(new Uint8Array(12));

    const encryptedBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(packed),
    );
    const ciphertext = new Uint8Array(encryptedBuf);

    const res = await api.authedFetch(vault, '/v1/cloud-vault', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: 1,
        expectedRevision: currentRev,
        ivB64: bytesToBase64(iv),
        ciphertextB64: bytesToBase64(ciphertext),
      }),
    });

    if (res.status === 409 && attempt === 0) {
      // Otro dispositivo subió una revisión más nueva: descargar, fusionar y reintentar
      await downloadAndRestoreCloudVault(vault, api);
      continue;
    }

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
    }

    const data = (await res.json()) as { sizeBytes: number; updatedAtMs: number; revision?: number };
    const ts = data.updatedAtMs ?? Date.now();
    setLastCloudSyncMs(ts);
    if (typeof data.revision === 'number' && Number.isSafeInteger(data.revision)) {
      setLastCloudRevision(data.revision);
    }
    setLastCloudHash(contentHash);

    return {
      sizeBytes: data.sizeBytes ?? ciphertext.length,
      updatedAtMs: ts,
    };
  }

  throw new Error('Conflicto persistente al sincronizar la Nube Cifrada.');
}

export async function downloadAndRestoreCloudVault(
  vault: VaultState,
  api: CloudVaultApiClient,
): Promise<{
  found: boolean;
  chatsRestored: number;
  messagesRestored: number;
  updatedAtMs: number;
}> {
  const res = await api.authedFetch(vault, '/v1/cloud-vault', { method: 'GET' });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
  }

  const data = (await res.json()) as {
    exists: boolean;
    revision?: number;
    ivB64?: string;
    ciphertextB64?: string;
    updatedAtMs?: number;
  };

  if (!data.exists || !data.ivB64 || !data.ciphertextB64) {
    setLastCloudRevision(0);
    return { found: false, chatsRestored: 0, messagesRestored: 0, updatedAtMs: 0 };
  }

  const key = await deriveCloudAesKey(vault.skInviteHex);
  const iv = base64ToBytes(data.ivB64);
  const ct = base64ToBytes(data.ciphertextB64);

  const plainPackedBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ct),
  );
  const jsonBytes = await decompressPayload(new Uint8Array(plainPackedBuf));
  const snapshot = JSON.parse(new TextDecoder().decode(jsonBytes)) as Partial<CloudVaultSnapshot>;

  if (Array.isArray(snapshot.contacts) && snapshot.contacts.length > 0) {
    const byPin = new Map(vault.contacts.map((c) => [normalizeCompactPin(c.pin), c]));
    for (const c of snapshot.contacts) {
      if (!c || typeof c.pin !== 'string') continue;
      const k = normalizeCompactPin(c.pin);
      if (!byPin.has(k)) {
        byPin.set(k, c);
      }
    }
    vault.contacts = Array.from(byPin.values());
  }

  if (snapshot.aliases && typeof snapshot.aliases === 'object') {
    await applySyncedPinAliases(snapshot.aliases);
  }
  if (snapshot.folders) {
    applySyncedFoldersState(snapshot.folders);
  }
  if (snapshot.theme) {
    applySyncedThemePrefs(snapshot.theme);
  }

  let chatsRestored = 0;
  let messagesRestored = 0;
  if (snapshot.historyByPin && typeof snapshot.historyByPin === 'object') {
    for (const [peerPin, msgs] of Object.entries(snapshot.historyByPin)) {
      if (!Array.isArray(msgs) || msgs.length === 0) continue;
      chatsRestored += 1;
      messagesRestored += msgs.length;
      archiveMessagesForPin(peerPin, msgs);

      const compact = normalizeCompactPin(peerPin);
      const existingGrp = Object.values(vault.groups).find(
        (g) => normalizeCompactPin(g.peerPin) === compact,
      );
      if (existingGrp) {
        const seen = new Set(existingGrp.messages.map((m) => `${m.sentAtMs}|${m.groupSeq}|${m.text}`));
        for (const m of msgs) {
          const k = `${m.sentAtMs}|${m.groupSeq}|${m.text}`;
          if (!seen.has(k)) {
            existingGrp.messages.push(m);
            seen.add(k);
          }
        }
        existingGrp.messages.sort((a, b) => a.sentAtMs - b.sentAtMs);
      } else {
        const archiveId = `cloud-archive-${compact}`;
        vault.groups[archiveId] = {
          groupIdB64: archiveId,
          groupIdB64Url: archiveId,
          peerPin: compact,
          cipherSuite: 1,
          epoch: 0,
          lastSeq: 0,
          active: false,
          messages: [...msgs].sort((a, b) => a.sentAtMs - b.sentAtMs),
        };
      }
    }
  }

  const ts = data.updatedAtMs || snapshot.updatedAtMs || Date.now();
  setLastCloudSyncMs(ts);
  if (typeof data.revision === 'number' && Number.isSafeInteger(data.revision)) {
    setLastCloudRevision(data.revision);
  }
  return { found: true, chatsRestored, messagesRestored, updatedAtMs: ts };
}

export async function deleteCloudVaultRemote(
  vault: VaultState,
  api: CloudVaultApiClient,
): Promise<void> {
  const res = await api.authedFetch(vault, '/v1/cloud-vault', { method: 'DELETE' });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
  }
  setLastCloudSyncMs(0);
  setLastCloudRevision(0);
  setLastCloudHash('');
}

export function openCloudVaultModal(params: {
  onUploadNow: () => Promise<{ sizeBytes: number; updatedAtMs: number; skipped?: boolean }>;
  onRestoreNow: () => Promise<{ found: boolean; chatsRestored: number; messagesRestored: number }>;
  onDeleteRemote: () => Promise<void>;
}): void {
  const existing = document.getElementById('pin-cloud-modal-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'pin-cloud-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-folder-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = '☁️ Nube Cifrada Zero-Knowledge';

  const desc = document.createElement('div');
  desc.className = 'muted-small';
  desc.textContent =
    'Tu historial, contactos, alias, carpetas y tema se cifran con AES-256-GCM usando una llave derivada de tus 12 palabras antes de salir del dispositivo. El servidor no puede leer nada.';

  const lastMs = getLastCloudSyncMs();
  const statusEl = document.createElement('div');
  statusEl.className = 'pin-msg-action-preview';
  statusEl.textContent = lastMs
    ? `Última sincronización: ${new Date(lastMs).toLocaleString()}`
    : 'Aún no se ha sincronizado en este dispositivo.';

  const autoRow = document.createElement('label');
  autoRow.className = 'pin-folder-check-row';
  const autoCb = document.createElement('input');
  autoCb.type = 'checkbox';
  autoCb.checked = isCloudAutoSyncEnabled();
  autoCb.addEventListener('change', () => {
    setCloudAutoSyncEnabled(autoCb.checked);
    statusEl.textContent = autoCb.checked
      ? 'Sincronización automática ACTIVADA.'
      : 'Sincronización automática PAUSADA (solo respaldo manual).';
  });
  const autoSpan = document.createElement('span');
  autoSpan.textContent = 'Respaldo automático cifrado en segundo plano';
  autoRow.append(autoCb, autoSpan);

  const uploadBtn = document.createElement('button');
  uploadBtn.type = 'button';
  uploadBtn.className = 'pin-msg-action-btn is-primary';
  uploadBtn.textContent = '☁️ Subir copia cifrada ahora';
  uploadBtn.addEventListener('click', async () => {
    uploadBtn.disabled = true;
    statusEl.textContent = 'Verificando cambios y cifrando bóveda…';
    try {
      const out = await params.onUploadNow();
      if (out.skipped) {
        statusEl.textContent = 'Tu copia en la nube ya está al día (sin cambios nuevos).';
      } else {
        const kb = Math.max(1, Math.round(out.sizeBytes / 1024));
        statusEl.textContent = `Copia guardada (${kb} KiB) · ${new Date(out.updatedAtMs).toLocaleTimeString()}`;
      }
    } catch (err) {
      statusEl.textContent = `Error subiendo: ${(err as Error).message}`;
    } finally {
      uploadBtn.disabled = false;
    }
  });

  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'pin-msg-action-btn';
  restoreBtn.textContent = '⬇️ Descargar y fusionar desde la nube';
  restoreBtn.addEventListener('click', async () => {
    restoreBtn.disabled = true;
    statusEl.textContent = 'Descargando y descifrando historial…';
    try {
      const out = await params.onRestoreNow();
      statusEl.textContent = out.found
        ? `Restaurado: ${out.chatsRestored} chats (${out.messagesRestored} mensajes) + carpetas y tema.`
        : 'No hay ninguna copia guardada en la nube para este PIN.';
    } catch (err) {
      statusEl.textContent = `Error restaurando: ${(err as Error).message}`;
    } finally {
      restoreBtn.disabled = false;
    }
  });

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'pin-msg-action-btn is-danger';
  deleteBtn.textContent = '🗑️ Eliminar copia de la nube';
  deleteBtn.addEventListener('click', async () => {
    if (!window.confirm('¿Eliminar permanentemente tu copia cifrada de la nube? (Tus chats locales no se borran)')) {
      return;
    }
    deleteBtn.disabled = true;
    try {
      await params.onDeleteRemote();
      statusEl.textContent = 'Copia en la nube eliminada por completo.';
    } catch (err) {
      statusEl.textContent = `Error eliminando: ${(err as Error).message}`;
    } finally {
      deleteBtn.disabled = false;
    }
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pin-msg-action-btn is-cancel';
  closeBtn.textContent = 'Cerrar';
  closeBtn.addEventListener('click', () => overlay.remove());

  card.append(title, desc, statusEl, autoRow, uploadBtn, restoreBtn, deleteBtn, closeBtn);
  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
}
