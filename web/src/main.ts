import QRCode from "qrcode";
import jsQR from "jsqr";
import { playInviteSound } from './ui/soundEngine';
import {
  loadOutboxItems,
  putOutboxItem,
  deleteOutboxItem,
  type OutboxItem,
} from './storage/outboxDb.js';
import {
  isUltraLiteModeEnabled,
  toggleUltraLiteMode,
  isSlowNetworkDetected,
} from './net/liteMode.js';
import { installPwaInstallButton } from './ui/pwaInstall.js';
import { installAndroidNativeBridge } from './native/androidBridge.js';
import { setMediaAuthProvider } from './net/e2eeMedia.js';
import { VoiceCallController, isVoiceCallSignalText } from './call/voiceCall.js';
import { ensureWebPushSubscribed, registerAppServiceWorker, unsubscribeWebPush } from './net/webPush.js';
import { applyWhatsAppLayoutClasses, waAlerts } from './ui/whatsappAndAlerts.js';
import type { VaultGroup, VaultState } from './types.js';
import {
  deleteCloudVaultRemote,
  downloadAndRestoreCloudVault,
  isCloudAutoSyncEnabled,
  openCloudVaultModal,
  uploadCloudVaultSnapshot,
} from './storage/cloudVault.js';
import {
  openScheduleMessageModal,
  rememberScheduledPreview,
  type ServerScheduledItem,
} from './ui/scheduledMessages.js';
import {
  applySyncedFoldersState,
  filterGroupsByFolder,
  loadFoldersState,
  openAssignChatToFoldersModal,
  renderFolderTabs,
} from './ui/folders.js';
import {
  applySyncedThemePrefs,
  applyThemePrefs,
  loadThemePrefs,
  openAppearanceModal,
} from './ui/themeEngine.js';
import { loadVault, saveVault, wipeVault, setPinAlias, loadPinAliases, applySyncedPinAliases } from './storage/vaultDb.js';
import { archiveMessagesForPin, consolidateVaultGroupsByPin, markMessageDeletedForPin, markSeqDeletedForPin } from './storage/pinGroupConsolidator.js';
import { CryptoWorkerClient, type StartedLinkSessionDto } from './worker/workerClient.js';
import {
  API_BASE,
  type DevicesListResponse,
  hexToBytes,
  PinApiClient,
  type SyncResponse,
} from './net/api.js';

import { initStep1Enhancements, type Step1Controller } from './ui/step1Enhancements.js';

import { initStep2Enhancements, type Step2Controller } from './ui/step2Enhancements.js';

import { initStep4GroupsAndPresence, type Step4Controller } from './ui/step4GroupsAndPresence.js';

const worker = new CryptoWorkerClient();
const api = new PinApiClient(worker);

let vault: VaultState | null = null;
let activeGroupIdB64: string | null = null;
let ws: WebSocket | null = null;
let wsReconnectTimer: number | null = null;
let syncInFlight = false;

// Safe Backup modal state
let safeAllowUpload = false;
let safeBusy = false;

// Secondary LinkQr polling state
let linkPollTimer: number | null = null;
let activeLinkSession: StartedLinkSessionDto | null = null;

// Primary Devices modal state
let devicesBusy = false;
let selectedRevokeDeviceId: string | null = null;

// DOM refs
const viewOnboarding = document.getElementById('view-onboarding') as HTMLElement;
const viewChat = document.getElementById('view-chat') as HTMLElement;
const onboardingStatus = document.getElementById('onboarding-status') as HTMLParagraphElement;
const btnCreatePin = document.getElementById('btn-create-pin') as HTMLButtonElement;
const btnOnboardingLink = document.getElementById('btn-onboarding-link') as HTMLButtonElement;
const btnOnboardingRestore = document.getElementById('btn-onboarding-restore') as HTMLButtonElement;

const myPinLabel = document.getElementById('my-pin-label') as HTMLElement;
const btnCopyPin = document.getElementById('btn-copy-pin') as HTMLButtonElement;
const wsBadge = document.getElementById('ws-badge') as HTMLSpanElement;
const btnSyncNow = document.getElementById('btn-sync-now') as HTMLButtonElement;
const btnOpenDevices = document.getElementById('btn-open-devices') as HTMLButtonElement;
const btnOpenSafe = document.getElementById('btn-open-safe') as HTMLButtonElement;
const btnWipeVault = document.getElementById('btn-wipe-vault') as HTMLButtonElement;
const btnLogoutSession = document.getElementById('btn-logout-session') as HTMLButtonElement | null;
const btnResumeSession = document.getElementById('btn-resume-session') as HTMLButtonElement | null;
const PIN_MANUAL_LOGOUT_KEY = 'pin_mls_manual_logout_v1';
const globalStatus = document.getElementById('global-status') as HTMLDivElement;

const mnemonicBanner = document.getElementById('mnemonic-banner') as HTMLDivElement;
const mnemonicWordsText = document.getElementById('mnemonic-words-text') as HTMLElement;
const btnDismissMnemonic = document.getElementById('btn-dismiss-mnemonic') as HTMLButtonElement;

const formInvite = document.getElementById('form-invite') as HTMLFormElement;
const inputInvitePin = document.getElementById('input-invite-pin') as HTMLInputElement;
const inputInviteNote = document.getElementById('input-invite-note') as HTMLInputElement;
const btnSendInvite = document.getElementById('btn-send-invite') as HTMLButtonElement;

const badgeInvites = document.getElementById('badge-invites') as HTMLSpanElement;
const listInvites = document.getElementById('list-invites') as HTMLUListElement;
const badgeChats = document.getElementById('badge-chats') as HTMLSpanElement;
const listChats = document.getElementById('list-chats') as HTMLUListElement;

const chatEmpty = document.getElementById('chat-empty') as HTMLDivElement;
const chatActive = document.getElementById('chat-active') as HTMLDivElement;
const activeChatTitle = document.getElementById('active-chat-title') as HTMLElement;
const activeChatMeta = document.getElementById('active-chat-meta') as HTMLElement;
const messagesList = document.getElementById('messages-list') as HTMLDivElement;
const formSendMsg = document.getElementById('form-send-msg') as HTMLFormElement;
const inputMsg = document.getElementById('input-msg') as HTMLInputElement;

// Safe Backup modal refs
const safeDialog = document.getElementById('safe-dialog') as HTMLDialogElement;
const safeDialogTitle = document.getElementById('safe-dialog-title') as HTMLHeadingElement;
const safeMnemonic = document.getElementById('safe-mnemonic') as HTMLTextAreaElement;
const safeWordCount = document.getElementById('safe-word-count') as HTMLSpanElement;
const safeStatus = document.getElementById('safe-status') as HTMLParagraphElement;
const btnSafeUpload = document.getElementById('btn-safe-upload') as HTMLButtonElement;
const btnSafeRestore = document.getElementById('btn-safe-restore') as HTMLButtonElement;

// LinkQr Secondary modal refs
const linkWaitDialog = document.getElementById('link-wait-dialog') as HTMLDialogElement;
const linkQrOutput = document.getElementById('link-qr-output') as HTMLTextAreaElement;
const btnCopyLinkQr = document.getElementById('btn-copy-link-qr') as HTMLButtonElement;
const linkWaitStatus = document.getElementById('link-wait-status') as HTMLParagraphElement;

// Devices Primary modal refs
const devicesDialog = document.getElementById('devices-dialog') as HTMLDialogElement;
const btnRefreshDevices = document.getElementById('btn-refresh-devices') as HTMLButtonElement;
const devicesList = document.getElementById('devices-list') as HTMLUListElement;
const devicesMnemonic = document.getElementById('devices-mnemonic') as HTMLTextAreaElement;
const devicesWordCount = document.getElementById('devices-word-count') as HTMLSpanElement;
const inputLinkQrUri = document.getElementById('input-link-qr-uri') as HTMLTextAreaElement;
const btnAuthorizeLink = document.getElementById('btn-authorize-link') as HTMLButtonElement;
const revokeConfirmBox = document.getElementById('revoke-confirm-box') as HTMLDivElement;
const revokeTargetLabel = document.getElementById('revoke-target-label') as HTMLParagraphElement;
const btnCancelRevoke = document.getElementById('btn-cancel-revoke') as HTMLButtonElement;
const btnConfirmRevoke = document.getElementById('btn-confirm-revoke') as HTMLButtonElement;
const devicesStatus = document.getElementById('devices-status') as HTMLParagraphElement;

function formatPin(pin: string): string {
  return pin.length === 8 ? `${pin.slice(0, 4)}-${pin.slice(4)}` : pin;
}

function normalizePinInput(raw: string): string {
  return raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

let globalStatusHideTimer: number | null = null;
let globalStatusObserverReady = false;

function scheduleGlobalStatusAutoHide(): void {
  if (globalStatusHideTimer !== null) {
    window.clearTimeout(globalStatusHideTimer);
    globalStatusHideTimer = null;
  }
  const text = (globalStatus.textContent ?? '').trim();
  if (!text) {
    globalStatus.classList.remove('pin-toast-visible');
    return;
  }
  globalStatus.classList.add('pin-toast-visible');
  globalStatusHideTimer = window.setTimeout(() => {
    globalStatusHideTimer = null;
    globalStatus.classList.remove('pin-toast-visible');
    window.setTimeout(() => {
      if (!globalStatus.classList.contains('pin-toast-visible')) {
        globalStatus.textContent = '';
      }
    }, 260);
  }, 4000);
}

function ensureGlobalStatusToastObserver(): void {
  if (globalStatusObserverReady || typeof MutationObserver === 'undefined') return;
  globalStatusObserverReady = true;
  const obs = new MutationObserver(() => {
    scheduleGlobalStatusAutoHide();
  });
  obs.observe(globalStatus, { childList: true, characterData: true, subtree: true });
  scheduleGlobalStatusAutoHide();
}

function setGlobalStatus(msg: string): void {
  ensureGlobalStatusToastObserver();
  globalStatus.textContent = msg;
  scheduleGlobalStatusAutoHide();
}

if (typeof document !== 'undefined') {
  ensureGlobalStatusToastObserver();
}

function setWsStatus(online: boolean, label?: string): void {
  wsBadge.className = `ws-badge ${online ? 'online' : 'offline'}`;
  wsBadge.textContent = label ?? (online ? 'En línea' : 'Reconectando...');
}

function showChatView(): void {
  /* === PIN_LOCK_CHAT_VIEW_START === */
  try {
    localStorage.setItem('pin_mls_has_active_session_v1', '1');
    localStorage.removeItem('pin_mls_manual_logout_v1');
  } catch {}
  document.documentElement.classList.add('pin-session-active');
  document.documentElement.classList.remove('pin-boot-hide-onboarding');
  viewOnboarding.hidden = true;
  viewOnboarding.classList.add('hidden');
  viewOnboarding.style.display = 'none';
  viewChat.hidden = false;
  viewChat.classList.remove('hidden');
  viewChat.style.display = '';
  /* === PIN_LOCK_CHAT_VIEW_END === */
  viewOnboarding.classList.add('hidden');
  viewChat.classList.remove('hidden');
  if (vault) myPinLabel.textContent = formatPin(vault.pin);
  renderAll();
}

function showOnboardingView(): void {
  /* === PIN_LOCK_ONBOARDING_VIEW_START === */
  try {
    localStorage.removeItem('pin_mls_has_active_session_v1');
  } catch {}
  document.documentElement.classList.remove('pin-session-active', 'pin-boot-hide-onboarding');
  viewChat.hidden = true;
  viewChat.classList.add('hidden');
  viewChat.style.display = 'none';
  viewOnboarding.hidden = false;
  viewOnboarding.classList.remove('hidden');
  viewOnboarding.style.display = '';
  /* === PIN_LOCK_ONBOARDING_VIEW_END === */
  viewChat.classList.add('hidden');
  viewOnboarding.classList.remove('hidden');
}

async function unsubscribeLocalWebPushSilently(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg =
      (await navigator.serviceWorker.getRegistration("/")) ||
      (await navigator.serviceWorker.ready.catch(() => undefined));
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
  } catch {
    // Ignorar errores de navegador al desuscribir push
  }
}

async function handleRevokedLocalDevice(reason: string): Promise<void> {
  ws?.close();
  ws = null;
  if (wsReconnectTimer !== null) {
    window.clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  await unsubscribeLocalWebPushSilently();
  api.clearSession();
  await wipeVault();
  try { localStorage.removeItem("pin_mls_own_sent_seqs_v1"); } catch {}
  vault = null;
  activeGroupIdB64 = null;
  if (devicesDialog.open) devicesDialog.close();
  if (safeDialog.open) safeDialog.close();
  showOnboardingView();
  onboardingStatus.textContent = reason;
}

async function verifyRevocationBeforeWipe(reason: string): Promise<void> {
  if (!vault) return;
  try {
    await api.authedJson<SyncResponse>(vault, "/v1/sync");
    setWsStatus(false, "Reconectando...");
    wsReconnectTimer = window.setTimeout(() => { void connectWebSocket(); }, 3000);
  } catch (err) {
    const msg = (err as Error)?.message || "";
    if (msg.includes("DEVICE_REVOKED")) {
      await handleRevokedLocalDevice(reason);
      return;
    }
    setWsStatus(false, "Sin conexión · reintentando...");
    if (vault) {
      wsReconnectTimer = window.setTimeout(() => { void connectWebSocket(); }, 5000);
    }
  }
}

/* === PIN_INVITE_SOUND_TRACKER === */
let invitesSoundInitialized = false;
const seenIncomingInviteKeys = new Set<string>();

function notifyIfNewIncomingInvites(invites: unknown[]): void {
  const currentKeys: string[] = invites.map((inv, idx) => {
    const rec = inv as Record<string, unknown>;
    return String(rec?.id ?? rec?.inviteId ?? rec?.fromPin ?? idx);
  });

  if (!invitesSoundInitialized) {
    for (const k of currentKeys) seenIncomingInviteKeys.add(k);
    invitesSoundInitialized = true;
    return;
  }

  let hasNew = false;
  for (const k of currentKeys) {
    if (!seenIncomingInviteKeys.has(k)) {
      seenIncomingInviteKeys.add(k);
      hasNew = true;
    }
  }
  if (hasNew) {
    playInviteSound();
  }
}

function renderAll(): void {
  if (!vault) return;

  badgeInvites.textContent = String(vault.incomingInvites.length);
  notifyIfNewIncomingInvites(vault.incomingInvites);
  listInvites.innerHTML = '';
  if (vault.incomingInvites.length === 0) {
    const li = document.createElement('li');
    li.className = 'muted-small';
    li.textContent = 'Sin solicitudes pendientes.';
    listInvites.appendChild(li);
  } else {
    for (const inv of vault.incomingInvites) {
      const li = document.createElement('li');
      li.className = 'list-card';

      const top = document.createElement('div');
      top.className = 'card-row';
      const strong = document.createElement('strong');
      strong.textContent = formatPin(inv.senderPin);
      top.appendChild(strong);

      const noteEl = document.createElement('p');
      noteEl.className = 'muted-small';
      noteEl.textContent = inv.note || 'Quiere iniciar un chat cifrado contigo.';

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      const btnAccept = document.createElement('button');
      btnAccept.className = 'btn-primary';
      btnAccept.textContent = 'Aceptar';
      btnAccept.onclick = () => { void respondInvite(inv.requestId, inv.senderPin, 'accept'); };

      const btnReject = document.createElement('button');
      btnReject.className = 'btn-danger-ghost';
      btnReject.textContent = 'Rechazar';
      btnReject.onclick = () => { void respondInvite(inv.requestId, inv.senderPin, 'reject'); };

      actions.append(btnAccept, btnReject);
      li.append(top, noteEl, actions);
      listInvites.appendChild(li);
    }
  }

  /* PIN_CONSOLIDATE_BEFORE_RENDER */ consolidateVaultGroupsByPin(vault);
  const groups = Object.values(vault.groups).filter((g) => !isSelfSyncGroup(g, vault!.pin)).sort((a, b) => {
    const aPending = getPendingItemsForGroup(a);
    const bPending = getPendingItemsForGroup(b);
    const aTime = Math.max(
      a.messages[a.messages.length - 1]?.sentAtMs ?? 0,
      aPending[aPending.length - 1]?.createdAtMs ?? 0,
    );
    const bTime = Math.max(
      b.messages[b.messages.length - 1]?.sentAtMs ?? 0,
      bPending[bPending.length - 1]?.createdAtMs ?? 0,
    );
    return bTime - aTime;
  });

  badgeChats.textContent = String(groups.length);
  const folderTabsEl = document.getElementById('pin-folder-tabs');
  const activeFolderId = renderFolderTabs(folderTabsEl, groups);
  const visibleGroups = filterGroupsByFolder(groups, activeFolderId);

  listChats.innerHTML = '';
  if (visibleGroups.length === 0) {
    const li = document.createElement('li');
    li.className = 'muted-small';
    li.textContent =
      groups.length === 0
        ? 'Aún no tienes chats activos.'
        : 'No hay chats en esta carpeta. Toca 📁 en cualquier chat para asignarlo.';
    listChats.appendChild(li);
  } else {
    for (const grp of visibleGroups) {
      const li = document.createElement('li');
      li.className = `list-card clickable ${grp.groupIdB64 === activeGroupIdB64 ? 'active' : ''}`;
      li.dataset.groupId = grp.groupIdB64;
      li.onclick = () => {
        activeGroupIdB64 = grp.groupIdB64;
        renderAll();
      };

      const top = document.createElement('div');
      top.className = 'card-row';
      const name = document.createElement('strong');
      name.textContent = `PIN ${formatPin(grp.peerPin)}`;

      const rightBox = document.createElement('div');
      rightBox.className = 'pin-chat-card-right';
      const ep = document.createElement('span');
      ep.className = 'muted-small';
      ep.textContent = grp.active ? '' : 'removido';

      const btnFolder = document.createElement('button');
      btnFolder.type = 'button';
      btnFolder.className = 'pin-chat-folder-btn';
      btnFolder.textContent = '📁';
      btnFolder.title = 'Asignar chat a carpeta';
      btnFolder.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openAssignChatToFoldersModal(grp, formatPin(grp.peerPin));
      });

      rightBox.append(ep, btnFolder);
      top.append(name, rightBox);

      const pendingForGrp = getPendingItemsForGroup(grp);
      const lastPending = pendingForGrp[pendingForGrp.length - 1];
      const last = grp.messages[grp.messages.length - 1];
      const preview = document.createElement('p');
      preview.className = 'muted-small';
      if (lastPending) {
        preview.textContent = `⏳ ${pendingForGrp.length} pendiente${pendingForGrp.length > 1 ? 's' : ''} · ${formatPendingPreviewText(lastPending.displayText)}`;
      } else {
        preview.textContent = last ? `${last.mine ? 'Tú: ' : ''}${last.text}` : 'Chat MLS listo · envía un mensaje';
      }

      li.append(top, preview);
      listChats.appendChild(li);
    }
  }

  const activeGrp = activeGroupIdB64 ? vault.groups[activeGroupIdB64] : undefined;
  if (!activeGrp) {
    chatEmpty.classList.remove('hidden');
    chatActive.classList.add('hidden');
    return;
  }

  chatEmpty.classList.add('hidden');
  chatActive.classList.remove('hidden');
  activeChatTitle.textContent = `PIN ${formatPin(activeGrp.peerPin)}`;
  activeChatMeta.textContent = ` · ${activeGrp.messages.length} mensajes`;

  messagesList.innerHTML = '';
  for (const m of activeGrp.messages) {
    const bubble = document.createElement('div');
    bubble.className = `msg-bubble ${m.mine ? 'mine' : 'theirs'}`;
    bubble.dataset.groupSeq = String(m.groupSeq);
    bubble.dataset.sentAtMs = String(m.sentAtMs);
    bubble.dataset.senderPin = formatPin(m.senderPin);
    bubble.dataset.peerPin = formatPin(activeGrp.peerPin);
    bubble.dataset.mine = m.mine ? '1' : '0';
    bubble.dataset.groupId = activeGrp.groupIdB64;
    if (m.silent) {
      bubble.dataset.silent = '1';
      bubble.classList.add('pin-msg-silent');
    }

    const body = document.createElement('div');
    body.textContent = m.text;

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const timeStr = new Date(m.sentAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const otherOwnDev = m.mine && m.senderDeviceId !== vault.deviceId ? ' (otro disp.)' : '';
    const silentTag = m.silent ? ' · 🔕 Silencioso' : '';
    const editedTag = m.editedAtMs ? ' · (editado)' : '';
    meta.textContent = `${m.mine ? 'Tú' + otherOwnDev : formatPin(m.senderPin)} · ${timeStr} · #${m.groupSeq}${silentTag}${editedTag}`;
    if (m.mine) {
      const st = m.deliveryStatus ?? 'sent';
      const dot = document.createElement('span');
      dot.className = `pin-msg-status-dot is-${st}`;
      dot.title = st === 'read' ? 'Visto' : st === 'delivered' ? 'Recibido' : 'Enviado (sin recibir)';
      meta.appendChild(dot);
    }

    bubble.append(body, meta);
    messagesList.appendChild(bubble);
  }
  window.setTimeout(() => markActiveGroupReadIfVisible(), 80);

  for (const item of getPendingItemsForGroup(activeGrp)) {
    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble mine pin-msg-pending';
    bubble.dataset.pendingId = item.clientMsgId;
    bubble.dataset.mine = '1';
    bubble.dataset.peerPin = formatPin(activeGrp.peerPin);
    bubble.dataset.groupId = activeGrp.groupIdB64;

    const body = document.createElement('div');
    body.textContent = item.displayText;

    const meta = document.createElement('div');
    meta.className = 'msg-meta pin-pending-meta';
    const timeStr = new Date(item.createdAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const statusLabel = item.lastError
      ? item.lastError
      : navigator.onLine
        ? 'Enviando…'
        : 'Sin señal · en cola';
    if (item.silent) {
      bubble.dataset.silent = '1';
      bubble.classList.add('pin-msg-silent');
    }
    meta.textContent = `Tú · ${timeStr}${item.silent ? ' · 🔕' : ''} · ⏳ ${statusLabel}`;

    const actions = document.createElement('div');
    actions.className = 'pin-pending-actions';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'pin-pending-btn';
    retryBtn.textContent = '↻ Reintentar';
    retryBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void flushOutbox(true);
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pin-pending-btn is-cancel';
    cancelBtn.textContent = '✕ Cancelar';
    cancelBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void cancelPendingOutboxItem(item.clientMsgId);
    });

    actions.append(retryBtn, cancelBtn);
    bubble.append(body, meta, actions);
    messagesList.appendChild(bubble);
  }

  messagesList.scrollTop = messagesList.scrollHeight;
}

// ============================================================================
// ONBOARDING: CREAR PIN NUEVO
// ============================================================================

async function createNewIdentity(): Promise<void> {
  localStorage.removeItem(PIN_MANUAL_LOGOUT_KEY);
  if (btnResumeSession) btnResumeSession.hidden = true;
  btnCreatePin.disabled = true;
  btnOnboardingLink.disabled = true;
  btnOnboardingRestore.disabled = true;
  try {
    onboardingStatus.textContent = 'Generando frase semilla BIP-39 (12 palabras) y claves Ed25519/X25519...';
    const mnemonic = await worker.generateMnemonic();
    const reg = await worker.deriveIdentityRegistration(mnemonic);

    onboardingStatus.textContent = 'Resolviendo prueba de trabajo Argon2id (action=1) en Web Worker...';
    const pow = await api.solvePowChallenge(1, hexToBytes(reg.pkRootHex));

    onboardingStatus.textContent = 'Registrando identidad en el servidor...';
    const regRes = await fetch(`${API_BASE}/v1/identities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pkRoot: reg.pkRootB64Url,
        pkInvite: reg.pkInviteB64Url,
        sigInvite: reg.sigInviteB64Url,
        proofOfPossession: reg.proofOfPossessionB64Url,
        ...pow,
      }),
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!regRes.ok) {
      const txt = await regRes.text().catch(() => '');
      throw new Error(`Fallo registrando PIN (${regRes.status}): ${txt}`);
    }
    const { pin } = (await regRes.json()) as { pin: string };

    vault = await api.enrollDeviceWithMnemonic(
      mnemonic,
      pin,
      reg.pkRootHex,
      reg.skInviteHex,
      reg.pkInviteHex,
      (m) => { onboardingStatus.textContent = m; },
    );
    await saveVault(vault);

    mnemonicWordsText.textContent = mnemonic;
    mnemonicBanner.classList.remove('hidden');

    showChatView();
    setGlobalStatus(`Cuenta OpenMLS creada con PIN ${formatPin(pin)}. Conectando WebSocket...`);
    void connectWebSocket();
    await syncNow();
  } catch (err) {
    onboardingStatus.textContent = `Error: ${(err as Error).message}`;
  } finally {
    btnCreatePin.disabled = false;
    btnOnboardingLink.disabled = false;
    btnOnboardingRestore.disabled = false;
  }
}

// ============================================================================
// VINCULAR DISPOSITIVO SECUNDARIO (LinkQr)
// ============================================================================

function stopLinkPolling(): void {
  if (linkPollTimer !== null) {
    window.clearInterval(linkPollTimer);
    linkPollTimer = null;
  }
  activeLinkSession = null;
}

async function openSecondaryLinkModal(): Promise<void> {
  stopLinkPolling();
  linkQrOutput.value = 'Generando claves efímeras X25519 + Ed25519 en WASM...';
  linkWaitStatus.textContent = 'Iniciando sesión de vinculación...';
  linkWaitDialog.showModal();

  try {
    const sess = await worker.startLinkSession();
    activeLinkSession = sess;
    linkQrOutput.value = sess.linkQrUri;
    linkWaitStatus.textContent = `Esperando autorización del dispositivo principal (device ${sess.deviceId.slice(0, 8)}...)`;

    let polling = false;
    linkPollTimer = window.setInterval(async () => {
      if (polling || !activeLinkSession) return;
      polling = true;
      try {
        const res = await api.pollLinkSessionOnce(
          activeLinkSession.sessionIdHex,
          activeLinkSession.readSecretB64Url,
        );
        if (res.status === 'waiting') return;
        if (res.status === 'expired') {
          stopLinkPolling();
          linkWaitStatus.textContent = 'Sesión expirada o ya consumida (410). Cierra y genera un código nuevo.';
          return;
        }

        const currentSess = activeLinkSession;
        stopLinkPolling();
        linkWaitStatus.textContent = 'Paquete recibido. Descifrando LinkBundle con clave efímera X25519...';
        const bundle = await worker.openLinkBundle({
          skLinkEphHex: currentSess.skLinkEphHex,
          sessionIdHex: currentSess.sessionIdHex,
          deviceId: currentSess.deviceId,
          bundleWire: res.bundleWire,
        });

        linkWaitStatus.textContent = 'Inicializando motor OpenMLS RFC 9420 para este navegador...';
        const rtInit = await worker.mlsInitRuntime({
          storageJson: '',
          pin: bundle.pin,
          deviceId: currentSess.deviceId,
          sigPkB64: '',
        });

        const newVault: VaultState = {
          vaultSchemaVersion: 2,
          pin: bundle.pin,
          deviceId: currentSess.deviceId,
          pkRootHex: bundle.pkRootHex,
          skInviteHex: bundle.skInviteHex,
          pkInviteHex: bundle.pkInviteHex,
          skDevHex: currentSess.skDevHex,
          pkDevHex: currentSess.pkDevHex,
          mlsSigPkB64: rtInit.sigPkB64,
          mlsStorageJson: rtInit.storageJson,
          safeBackupRevision: bundle.safeBackupRevision ?? 0,
          contacts: bundle.contacts ?? [],
          incomingInvites: [],
          groups: {},
        };

        linkWaitStatus.textContent = `PIN ${formatPin(newVault.pin)} vinculado. Subiendo 20 KeyPackages OpenMLS...`;
        /* PIN_LINKQR_RECEIVE_ALIASES */ await hydrateLocalAliasesFromVaultContacts(newVault);
        await api.replenishKeyPackages(newVault, 20, true);
        await api.getJwt(newVault, true);

        vault = newVault;
        await saveVault(vault);
        linkWaitDialog.close();
        showChatView();
        setGlobalStatus(
          `Dispositivo ${vault.deviceId.slice(0, 8)} vinculado al PIN ${formatPin(vault.pin)} (OpenMLS).`,
        );
        void connectWebSocket();
        void syncNow();
      } catch (err) {
        linkWaitStatus.textContent = `Error: ${(err as Error).message}`;
      } finally {
        polling = false;
      }
    }, 2000);
  } catch (err) {
    linkWaitStatus.textContent = `Error generando LinkQr: ${(err as Error).message}`;
  }
}

linkWaitDialog.addEventListener('close', () => {
  stopLinkPolling();
  linkQrOutput.value = '';
});

btnCopyLinkQr.addEventListener('click', async () => {
  if (!linkQrOutput.value) return;
  await navigator.clipboard.writeText(linkQrOutput.value).catch(() => {});
  linkWaitStatus.textContent = 'Código LinkQr copiado. Pégalo en tu dispositivo principal y espera aquí...';
});

// ============================================================================
// CATCH-UP DE CONFLICTO 409 EN COMMITS OPENMLS
// ============================================================================

interface Conflict409Body {
  currentEpoch?: number;
  missingCommits?: Array<{
    groupSeq: number;
    epoch: number;
    ciphertext: string;
    serverTimestamp: number;
  }>;
}

async function handleCommitConflict409(grp: VaultGroup, res: Response): Promise<void> {
  if (!vault) return;
  const cleared = await worker.mlsClearPendingCommit(grp.groupIdB64);
  vault.mlsStorageJson = cleared.storageJson;
  grp.epoch = cleared.epoch;

  const body = (await res.json().catch(() => ({}))) as Conflict409Body;
  const missing = [...(body.missingCommits ?? [])].sort((a, b) => a.groupSeq - b.groupSeq);
  for (const mc of missing) {
    if (mc.groupSeq <= grp.lastSeq) continue;
    const outcome = await worker.mlsProcessEnvelope(grp.groupIdB64, mc.ciphertext);
    vault.mlsStorageJson = outcome.storageJson;
    grp.epoch = outcome.epoch;
    grp.active = outcome.active;
    grp.lastSeq = Math.max(grp.lastSeq, mc.groupSeq);
  }
  await saveVault(vault);
}

// ============================================================================
// GESTIÓN DE DISPOSITIVOS (LISTAR, AUTORIZAR LINKQR, SYNC, REVOCAR PCS)
// ============================================================================

function refreshDevicesButtons(): void {
  const words = devicesMnemonic.value.trim().split(/\s+/).filter(Boolean);
  devicesWordCount.textContent = String(words.length);
  const has12Words = words.length === 12;
  const hasLinkUri = inputLinkQrUri.value.trim().startsWith('pinapp://v1/link?');

  btnAuthorizeLink.disabled = devicesBusy || !has12Words || !hasLinkUri;
  btnConfirmRevoke.disabled = devicesBusy || !has12Words || !selectedRevokeDeviceId;
}

function clearRevokeSelection(): void {
  selectedRevokeDeviceId = null;
  revokeTargetLabel.textContent = '';
  revokeConfirmBox.classList.add('hidden');
  refreshDevicesButtons();
}

async function renderDevicesList(): Promise<DevicesListResponse | null> {
  if (!vault) return null;
  devicesList.innerHTML = '<li class="muted-small">Cargando dispositivos...</li>';
  try {
    const info = await api.listDevices(vault);
    devicesList.innerHTML = '';
    const connectedDevices = info.devices.filter((d) => d.status === 'active' && d.online);
    if (connectedDevices.length === 0) {
      devicesList.innerHTML = '<li class="muted-small">No hay dispositivos conectados en este momento.</li>';
      return info;
    }
    for (const d of connectedDevices) {
      const li = document.createElement('li');
      li.className = 'list-card';

      const top = document.createElement('div');
      top.className = 'card-row';

      const idSpan = document.createElement('strong');
      idSpan.className = 'mono';
      idSpan.title = d.deviceId;
      idSpan.textContent = d.isCurrent
        ? `${d.deviceId.slice(0, 8)}… (Este navegador)`
        : `${d.deviceId.slice(0, 8)}…`;

      const badge = document.createElement('span');
      if (d.status === 'revoked') {
        badge.className = 'ws-badge revoked';
        badge.textContent = 'Revocado';
      } else if (d.online) {
        badge.className = 'ws-badge online';
        badge.textContent = 'Activo · En línea';
      } else {
        badge.className = 'ws-badge offline';
        badge.textContent = 'Activo · Desconectado';
      }
      top.append(idSpan, badge);

      const meta = document.createElement('p');
      meta.className = 'muted-small';
      meta.textContent = `Creado: ${new Date(d.createdAt).toLocaleString()}`;
      li.append(top, meta);

      if (!d.isCurrent && d.status === 'active') {
        const actions = document.createElement('div');
        actions.className = 'card-actions';

        const btnSyncChats = document.createElement('button');
        btnSyncChats.type = 'button';
        btnSyncChats.className = 'btn-secondary';
        btnSyncChats.textContent = 'Sincronizar chats';
        btnSyncChats.onclick = () => {
          if (btnSyncChats.dataset.busy === '1') return;
          btnSyncChats.dataset.busy = '1';
          const prevLabel = btnSyncChats.textContent || 'Sincronizar chats';
          btnSyncChats.textContent = 'Sincronizando…';
          void syncSiblingDeviceIntoAllGroups(
            d.deviceId,
            (m) => { devicesStatus.textContent = m; },
            3,
          )
            .catch((err) => {
              devicesStatus.textContent = `Error sincronizando chats: ${(err as Error).message}`;
            })
            .finally(() => {
              btnSyncChats.dataset.busy = '0';
              btnSyncChats.textContent = prevLabel;
            });
        };

        const btnRevoke = document.createElement('button');
        btnRevoke.type = 'button';
        btnRevoke.className = 'btn-danger-ghost';
        btnRevoke.textContent = 'Revocar';
        btnRevoke.onclick = () => {
          selectedRevokeDeviceId = d.deviceId;
          revokeTargetLabel.textContent = `Dispositivo objetivo: ${d.deviceId}`;
          revokeConfirmBox.classList.remove('hidden');
          devicesMnemonic.focus();
          refreshDevicesButtons();
        };

        actions.append(btnSyncChats, btnRevoke);
        li.appendChild(actions);
      }

      devicesList.appendChild(li);
    }
    return info;
  } catch (err) {
    devicesList.innerHTML = `<li class="muted-small">Error cargando dispositivos: ${(err as Error).message}</li>`;
    return null;
  }
}

async function openDevicesModal(): Promise<void> {
  devicesMnemonic.value = '';
  inputLinkQrUri.value = '';
  devicesStatus.textContent = '';
  clearRevokeSelection();
  devicesDialog.showModal();
  await renderDevicesList();
}

async function syncSiblingDeviceIntoAllGroups(
  targetDeviceId: string,
  onProgress: (msg: string) => void,
  maxWaitAttempts = 3,
): Promise<number> {
  if (!vault) return 0;

  const activeGroupIds = Object.keys(vault.groups).filter((gid) => Boolean(vault?.groups[gid]?.active));
  if (activeGroupIds.length === 0) {
    onProgress('No tienes chats activos aún para sincronizar con ese dispositivo.');
    return 0;
  }

  // Procesar primero los chats con contactos y al final el canal interno entre dispositivos propios
  activeGroupIds.sort((a, b) => {
    const selfA = isSelfSyncGroup(vault?.groups[a], vault?.pin ?? '') ? 1 : 0;
    const selfB = isSelfSyncGroup(vault?.groups[b], vault?.pin ?? '') ? 1 : 0;
    return selfA - selfB;
  });

  let syncedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let outOfKeyPackages = false;

  for (const gid of activeGroupIds) {
    const currentGrp = vault.groups[gid];
    if (!currentGrp || !currentGrp.active) continue;

    let kp: { kpRef: string; kpRaw: string } | null = null;
    try {
      for (let attempt = 1; attempt <= maxWaitAttempts; attempt += 1) {
        try {
          kp = await api.selfClaimKeyPackage(vault, targetDeviceId);
          break;
        } catch (err) {
          const msg = (err as Error).message;
          if (attempt < maxWaitAttempts && msg.includes('404')) {
            onProgress(`Esperando KeyPackages OpenMLS del dispositivo destino (${attempt}/${maxWaitAttempts})...`);
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('404')) {
        outOfKeyPackages = true;
        break;
      }
      failedCount += 1;
      console.warn('[sync-sibling] Error reclamando KeyPackage para grupo', gid, err);
      continue;
    }

    if (!kp) {
      failedCount += 1;
      continue;
    }

    try {
      for (let retry = 0; retry < 2; retry += 1) {
        const grp = vault.groups[gid];
        if (!grp || !grp.active) break;

        const label = isSelfSyncGroup(grp, vault.pin)
          ? 'canal interno de dispositivos'
          : formatPin(grp.peerPin);
        onProgress(`Sincronizando grupo OpenMLS (${label})...`);

        const prep = await worker.mlsPrepareAddMember(grp.groupIdB64, kp.kpRaw);
        vault.mlsStorageJson = prep.storageJson;

        const res = await api.authedFetch(vault, `/v1/groups/${grp.groupIdB64Url}/commits`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedBaseEpoch: prep.baseEpoch,
            clientMsgId: crypto.randomUUID(),
            commitRaw: prep.commitRawB64,
            welcomeRaw: prep.welcomeRawB64,
            addedDevices: [targetDeviceId],
            addedKpRefs: [kp.kpRef],
            removedDevices: [],
          }),
        });

        if (res.status === 409 && retry === 0) {
          await handleCommitConflict409(grp, res);
          continue;
        }
        if (!res.ok) {
          const cleared = await worker.mlsClearPendingCommit(grp.groupIdB64);
          vault.mlsStorageJson = cleared.storageJson;
          await saveVault(vault);
          const txt = await res.text().catch(() => '');
          throw new Error(`Fallo Commit add (${res.status}): ${txt.slice(0, 140)}`);
        }

        const data = (await res.json()) as { confirmedCommitSeq: number; newEpoch: number };
        const confirmed = await worker.mlsConfirmPendingCommit(grp.groupIdB64);
        vault.mlsStorageJson = confirmed.storageJson;
        grp.epoch = confirmed.epoch;
        grp.lastSeq = Math.max(grp.lastSeq, data.confirmedCommitSeq);
        syncedCount += 1;
        break;
      }
    } catch (err) {
      const msg = (err as Error).message || '';
      try {
        const cleared = await worker.mlsClearPendingCommit(gid);
        vault.mlsStorageJson = cleared.storageJson;
      } catch {
        // Ignorado si no había commit pendiente
      }
      if (/duplicate|already|same leaf|credential/i.test(msg)) {
        skippedCount += 1;
      } else {
        failedCount += 1;
        console.warn('[sync-sibling] Falló sincronización de grupo', gid, err);
      }
    }
  }

  await saveVault(vault);
  renderAll();

  if (outOfKeyPackages && syncedCount === 0) {
    onProgress(
      'El dispositivo destino no tiene KeyPackages disponibles. Ábrelo, pulsa «Sincronizar» allí y reintenta.',
    );
    return 0;
  }

  // Asegurar canal interno de dispositivos, enviar alias y transferir historial reciente E2EE
  let historySummary = { messagesSent: 0, chunksSent: 0 };
  try {
    onProgress('Sincronizando alias y contactos E2EE con tus dispositivos...');
    await syncAliasesWithOwnDevicesIfNeeded(true);
    historySummary = await syncChatHistoryToOwnDevices(targetDeviceId, onProgress);
  } catch (err) {
    console.warn('[sync-sibling] Error en transferencia de alias/historial:', err);
  }

  const parts: string[] = [
    `${syncedCount} grupo(s) OpenMLS sincronizados`,
  ];
  if (historySummary.messagesSent > 0) {
    parts.push(`${historySummary.messagesSent} mensaje(s) de historial enviados`);
  }
  if (skippedCount > 0) {
    parts.push(`${skippedCount} ya existían`);
  }
  if (failedCount > 0) {
    parts.push(`${failedCount} con error`);
  }
  if (outOfKeyPackages) {
    parts.push('faltaron KeyPackages en destino (pulsa «Sincronizar» allí y repite si faltó algún chat)');
  }

  onProgress(`Listo (${targetDeviceId.slice(0, 8)}): ${parts.join(' · ')}. Ahora pulsa «Sincronizar» en el otro dispositivo.`);
  return syncedCount;
}

async function rotateAllGroupsAfterRevocation(
  revokedDeviceId: string,
  onProgress: (msg: string) => void,
): Promise<number> {
  if (!vault) return 0;
  const groupIds = Object.keys(vault.groups);
  let rotated = 0;

  for (const gid of groupIds) {
    for (let retry = 0; retry < 2; retry += 1) {
      const grp = vault.groups[gid];
      if (!grp || !grp.active) break;

      onProgress(`Ejecutando remove_members TreeKEM en chat con ${formatPin(grp.peerPin)} (PCS)...`);
      const prep = await worker.mlsPrepareRemoveDevice(grp.groupIdB64, revokedDeviceId);
      vault.mlsStorageJson = prep.storageJson;
      if (prep.skipped) break;

      const res = await api.authedFetch(vault, `/v1/groups/${grp.groupIdB64Url}/commits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedBaseEpoch: prep.baseEpoch,
          clientMsgId: crypto.randomUUID(),
          commitRaw: prep.commitRawB64,
          removedDevices: [revokedDeviceId],
        }),
      });

      if (res.status === 409 && retry === 0) {
        await handleCommitConflict409(grp, res);
        continue;
      }
      if (!res.ok) {
        const cleared = await worker.mlsClearPendingCommit(grp.groupIdB64);
        vault.mlsStorageJson = cleared.storageJson;
        break;
      }

      const data = (await res.json()) as { confirmedCommitSeq: number; newEpoch: number };
      const confirmed = await worker.mlsConfirmPendingCommit(grp.groupIdB64);
      vault.mlsStorageJson = confirmed.storageJson;
      grp.epoch = confirmed.epoch;
      grp.lastSeq = Math.max(grp.lastSeq, data.confirmedCommitSeq);
      rotated += 1;
      break;
    }
  }

  await saveVault(vault);
  renderAll();
  return rotated;
}

devicesMnemonic.addEventListener('input', refreshDevicesButtons);
inputLinkQrUri.addEventListener('input', refreshDevicesButtons);
devicesDialog.addEventListener('close', () => {
  devicesMnemonic.value = '';
  inputLinkQrUri.value = '';
  clearRevokeSelection();
});
btnRefreshDevices.addEventListener('click', () => { void renderDevicesList(); });
btnCancelRevoke.addEventListener('click', clearRevokeSelection);

btnAuthorizeLink.addEventListener('click', async () => {
  if (!vault) return;
  const phrase = devicesMnemonic.value;
  const uri = inputLinkQrUri.value.trim();
  devicesMnemonic.value = '';
  devicesBusy = true;
  refreshDevicesButtons();

  try {
    /* PIN_LINKQR_UPLOAD_ALIASES */ await mergeLocalAliasesIntoVaultContacts(vault);
    const out = await api.authorizeAndUploadLinkSession(vault, phrase, uri, (m) => {
      devicesStatus.textContent = m;
    });
    inputLinkQrUri.value = '';
    await renderDevicesList();

    if (Object.keys(vault.groups).length > 0) {
      devicesStatus.textContent = `Dispositivo ${out.targetDeviceId.slice(0, 8)} autorizado. Esperando KeyPackages OpenMLS para enviar tus chats...`;
      try {
        await syncSiblingDeviceIntoAllGroups(
          out.targetDeviceId,
          (m) => { devicesStatus.textContent = m; },
          15,
        );
      } catch (syncErr) {
        devicesStatus.textContent = `Dispositivo vinculado, pero falló auto-sync de chats: ${(syncErr as Error).message}. Usa 'Sincronizar chats'.`;
      }
    } else {
      devicesStatus.textContent = `Dispositivo ${out.targetDeviceId.slice(0, 8)} vinculado correctamente.`;
    }
    setGlobalStatus(`Nuevo dispositivo ${out.targetDeviceId.slice(0, 8)} vinculado al PIN ${formatPin(vault.pin)}.`);
  } catch (err) {
    devicesStatus.textContent = `Error: ${(err as Error).message}`;
  } finally {
    devicesBusy = false;
    refreshDevicesButtons();
  }
});

btnConfirmRevoke.addEventListener('click', async () => {
  if (!vault || !selectedRevokeDeviceId) return;
  const targetId = selectedRevokeDeviceId;
  const phrase = devicesMnemonic.value;
  devicesMnemonic.value = '';
  devicesBusy = true;
  refreshDevicesButtons();

  try {
    const rev = await api.revokeDevice(vault, phrase, targetId, (m) => {
      devicesStatus.textContent = m;
    });
    const rotated = await rotateAllGroupsAfterRevocation(targetId, (m) => {
      devicesStatus.textContent = m;
    });
    clearRevokeSelection();
    await renderDevicesList();

    const msg = `Dispositivo ${targetId.slice(0, 8)} revocado (seq #${rev.seqNum}, WS 4001 enviado, ${rotated} chat(s) rotados con TreeKEM PCS).`;
    devicesStatus.textContent = msg;
    setGlobalStatus(msg);
  } catch (err) {
    devicesStatus.textContent = `Error revocando: ${(err as Error).message}`;
  } finally {
    devicesBusy = false;
    refreshDevicesButtons();
  }
});

// ============================================================================
// INVITACIONES, GRANTS Y CREACIÓN DE CHAT OPENMLS RFC 9420
// ============================================================================

async function sendInvite(targetPinRaw: string, note: string): Promise<void> {
  if (!vault) return;
  const targetPin = normalizePinInput(targetPinRaw);
  if (targetPin.length !== 8) {
    setGlobalStatus('El PIN debe tener exactamente 8 caracteres.');
    return;
  }
  if (targetPin === vault.pin) {
    setGlobalStatus('No puedes invitarte a tu propio PIN.');
    return;
  }

  btnSendInvite.disabled = true;
  try {
    setGlobalStatus(`Consultando perfil público de ${formatPin(targetPin)}...`);
    const profile = await api.authedJson<{
      pin: string;
      pkRoot: string;
      pkInvite: string;
      sigInvite: string;
    }>(vault, `/v1/identities/${targetPin}/invite-profile`);

    setGlobalStatus('Verificando firma sigInvite contra pkRoot y cifrando solicitud...');
    const sealed = await worker.sealInvite({
      senderPin: vault.pin,
      targetPin,
      targetPkRootB64Url: profile.pkRoot,
      targetPkInviteB64Url: profile.pkInvite,
      targetSigInviteB64Url: profile.sigInvite,
      note,
    });

    if (!vault.contacts.some((c) => c.pin === targetPin)) {
      vault.contacts.push({
        pin: targetPin,
        pk_root_b64: sealed.verifiedPkRootB64,
        trust_state: 'tofu',
        alias_local: null,
        updated_at: Math.floor(Date.now() / 1000),
      });
      await saveVault(vault);
    }

    setGlobalStatus('Resolviendo PoW Argon2id (action=2) en Web Worker...');
    const pow = await api.solvePowChallenge(2, new TextEncoder().encode(targetPin));

    setGlobalStatus(`Enviando invitación cifrada a ${formatPin(targetPin)}...`);
    await api.authedJson(vault, '/v1/invites', 'POST', {
      targetPin,
      ciphertext: sealed.ciphertextB64,
      ...pow,
    });

    inputInvitePin.value = '';
    inputInviteNote.value = '';
    setGlobalStatus(`Invitación cifrada enviada a ${formatPin(targetPin)}. Esperando aceptación...`);
  } catch (err) {
    setGlobalStatus(`Error enviando invitación: ${(err as Error).message}`);
  } finally {
    btnSendInvite.disabled = false;
  }
}

async function respondInvite(
  requestId: string,
  senderPin: string,
  decision: 'accept' | 'reject',
): Promise<void> {
  if (!vault) return;
  try {
    let grantRaw: string | undefined;
    if (decision === 'accept') {
      setGlobalStatus(`Firmando KeyPackageGrant (121B) para ${formatPin(senderPin)}...`);
      grantRaw = await worker.buildKeyPackageGrant({
        targetPin: vault.pin,
        requesterPin: senderPin,
        signerDeviceId: vault.deviceId,
        skDevHex: vault.skDevHex,
        nowUnixSec: Math.floor(Date.now() / 1000),
      });
    }

    await api.authedJson(vault, `/v1/invites/${requestId}/respond`, 'POST', {
      decision,
      ...(grantRaw ? { grantRaw } : {}),
    });

    vault.incomingInvites = vault.incomingInvites.filter((i) => i.requestId !== requestId);
    await saveVault(vault);
    renderAll();

    setGlobalStatus(
      decision === 'accept'
        ? `Invitación de ${formatPin(senderPin)} aceptada. Esperando Welcome OpenMLS...`
        : `Invitación de ${formatPin(senderPin)} rechazada (cooldown 30 días).`,
    );
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (errMsg.includes('CONTACT_REQUEST_NOT_FOUND') || errMsg.includes('HTTP 404')) {
      if (vault) {
        vault.incomingInvites = vault.incomingInvites.filter((i) => i.requestId !== requestId);
        await saveVault(vault);
        renderAll();
      }
      setGlobalStatus('Esta solicitud ya fue procesada o expiró. Actualizando lista...');
      document.getElementById('btn-sync-now')?.click();
    } else {
      setGlobalStatus(`Error respondiendo invitación: ${(err as Error).message}`);
    }
  }
}

async function processGrantAndCreateGroup(targetPin: string, grantRawB64Url: string): Promise<void> {
  if (!vault) return;
  setGlobalStatus(`Canjeando KeyPackageGrant de ${formatPin(targetPin)}...`);
  const claimed = await api.signedDevicePost<{
    targetPin: string;
    keyPackages: Array<{ deviceId: string; kpRef: string; kpRaw: string }>;
  }>(vault, '/v1/keypackages/claim', { grantRaw: grantRawB64Url });

  if (!claimed.keyPackages.length) throw new Error('El contacto no tiene KeyPackages activos.');

  const allTargetKps: Array<{ deviceId: string; kpRef: string; kpRaw: string }> = [...claimed.keyPackages];
  try {
    const devList = await api.listDevices(vault);
    for (const ownDev of devList.devices) {
      if (!ownDev.isCurrent && ownDev.status === 'active') {
        try {
          const ownKp = await api.selfClaimKeyPackage(vault, ownDev.deviceId);
          allTargetKps.push({
            deviceId: ownDev.deviceId,
            kpRef: ownKp.kpRef,
            kpRaw: ownKp.kpRaw,
          });
        } catch {
          // Si otro dispositivo aún no subió KPs, podrá sincronizarse luego
        }
      }
    }
  } catch {
    // Continuar con los dispositivos del contacto
  }

  setGlobalStatus(`Creando grupo OpenMLS RFC 9420 (${allTargetKps.length} disp.) para ${formatPin(targetPin)}...`);
  const created = await worker.mlsCreateGroupAndAddMembers(
    JSON.stringify(allTargetKps.map((k) => k.kpRaw)),
  );
  vault.mlsStorageJson = created.storageJson;

  await api.authedJson(vault, '/v1/groups', 'POST', {
    groupId: created.groupIdB64,
    cipherSuite: created.cipherSuite,
  });

  const commitRes = await api.authedJson<{ confirmedCommitSeq: number; newEpoch: number }>(
    vault,
    `/v1/groups/${created.groupIdB64Url}/commits`,
    'POST',
    {
      expectedBaseEpoch: created.baseEpoch,
      clientMsgId: crypto.randomUUID(),
      commitRaw: created.commitRawB64,
      welcomeRaw: created.welcomeRawB64,
      addedDevices: allTargetKps.map((k) => k.deviceId),
      addedKpRefs: allTargetKps.map((k) => k.kpRef),
      removedDevices: [],
    },
  );

  const confirmed = await worker.mlsConfirmPendingCommit(created.groupIdB64);
  vault.mlsStorageJson = confirmed.storageJson;

  const grp: VaultGroup = {
    groupIdB64: created.groupIdB64,
    groupIdB64Url: created.groupIdB64Url,
    peerPin: targetPin,
    cipherSuite: created.cipherSuite,
    epoch: confirmed.epoch,
    active: true,
    lastSeq: commitRes.confirmedCommitSeq,
    messages: [],
  };

  vault.groups[grp.groupIdB64] = grp;
  activeGroupIdB64 = grp.groupIdB64;
  await saveVault(vault);
  renderAll();
  setGlobalStatus(`Chat OpenMLS RFC 9420 listo con ${formatPin(targetPin)} (época ${grp.epoch}).`);
}

// ============================================================================
// SYNC + ENVIAR MENSAJE + WEBSOCKET TIEMPO REAL
// ============================================================================

let syncQueuedAfterFlight = false;

async function syncNow(): Promise<void> {
  if (!vault) return;
  if (syncInFlight) {
    syncQueuedAfterFlight = true;
    return;
  }
  syncInFlight = true;
  try {
    const data = await api.authedJson<SyncResponse>(vault, '/v1/sync');
    let dirty = false;

    // 1. Invitaciones entrantes
    for (const cr of data.contactRequests) {
      if (vault.incomingInvites.some((i) => i.requestId === cr.requestId)) continue;
      let note = '';
      try {
        const opened = await worker.openInvite({
          skInviteHex: vault.skInviteHex,
          pkInviteHex: vault.pkInviteHex,
          myPin: vault.pin,
          ciphertextB64: cr.ciphertext,
        });
        note = opened.note;
      } catch {
        note = '(solicitud cifrada)';
      }
      vault.incomingInvites.push({
        requestId: cr.requestId,
        senderPin: cr.senderPin,
        note,
        createdAt: cr.createdAt,
      });
      dirty = true;
    }

    /* PIN_PRUNE_STALE_INVITES */
    const liveServerInviteIds = new Set(data.contactRequests.map((item) => item.requestId));
    const prevInvitesLen = vault.incomingInvites.length;
    vault.incomingInvites = vault.incomingInvites.filter((inv) => liveServerInviteIds.has(inv.requestId));
    if (vault.incomingInvites.length !== prevInvitesLen) {
      dirty = true;
    }

    // 2. Grants aceptados -> crear grupo OpenMLS
    for (const g of data.pendingGrants) {
      try {
        await processGrantAndCreateGroup(g.targetPin, g.grantRaw);
        dirty = true;
      } catch (err) {
        setGlobalStatus(`Aviso procesando grant de ${formatPin(g.targetPin)}: ${(err as Error).message}`);
      }
    }

    // 3. Welcomes OpenMLS recibidos
    const ackWelcomeIds: string[] = [];
    for (const w of data.welcomes) {
      const existingGrp = vault.groups[w.groupId];
      if (existingGrp && existingGrp.epoch >= w.targetEpoch) {
        ackWelcomeIds.push(w.welcomeBlobId);
        continue;
      }
      try {
        const joined = await worker.mlsJoinFromWelcome(w.welcomeRaw);
        vault.mlsStorageJson = joined.storageJson;

        if (!vault.groups[joined.groupIdB64]) {
          vault.groups[joined.groupIdB64] = {
            groupIdB64: joined.groupIdB64,
            groupIdB64Url: joined.groupIdB64Url,
            peerPin: joined.peerPin,
            cipherSuite: 3,
            epoch: joined.epoch,
            active: true,
            lastSeq: w.commitSeq,
            messages: [],
          };
          const joinedGrp = vault.groups[joined.groupIdB64];
          if (!activeGroupIdB64 && joinedGrp && !isSelfSyncGroup(joinedGrp, vault.pin)) {
            activeGroupIdB64 = joined.groupIdB64;
          }
        } else {
          const grp = vault.groups[joined.groupIdB64];
          grp.epoch = joined.epoch;
          grp.active = true;
          grp.lastSeq = Math.max(grp.lastSeq, w.commitSeq);
        }
        ackWelcomeIds.push(w.welcomeBlobId);
        dirty = true;
      } catch (err) {
        console.warn('Error abriendo Welcome OpenMLS:', err);
      }
    }

    // 4. Sobres MLS (Commits, Proposals y ApplicationMessages) ordenados por groupSeq ASC
    const sortedEnvelopes = [...data.envelopes].sort((a, b) => a.groupSeq - b.groupSeq);
    const groupAckMap = new Map<string, number>();

    for (const env of sortedEnvelopes) {
      const grp = vault.groups[env.groupId];
      if (!grp) continue;

      // Crucial en OpenMLS (Forward Secrecy): jamás re-procesar un groupSeq ya aplicado
      if (env.groupSeq <= grp.lastSeq) {
        groupAckMap.set(env.groupId, Math.max(groupAckMap.get(env.groupId) ?? 0, env.groupSeq));
        continue;
      }
      const ownSentSet = pinOwnSentSeqsByGroup.get(grp.groupIdB64);
      if (ownSentSet?.has(env.groupSeq)) {
        ownSentSet.delete(env.groupSeq);
        persistOwnSentSeqs();
        grp.lastSeq = Math.max(grp.lastSeq, env.groupSeq);
        groupAckMap.set(env.groupId, Math.max(groupAckMap.get(env.groupId) ?? 0, env.groupSeq));
        dirty = true;
        continue;
      }

      try {
        const outcome = await worker.mlsProcessEnvelope(grp.groupIdB64, env.ciphertext);
        vault.mlsStorageJson = outcome.storageJson;
        grp.epoch = outcome.epoch;
        grp.active = outcome.active;
        grp.lastSeq = Math.max(grp.lastSeq, env.groupSeq);
        groupAckMap.set(env.groupId, Math.max(groupAckMap.get(env.groupId) ?? 0, env.groupSeq));
        dirty = true;

        if (outcome.kind === 'commit') {
          if (!isSelfSyncGroup(grp, vault.pin)) {
            setGlobalStatus(
            outcome.active
              ? `Grupo OpenMLS con ${formatPin(grp.peerPin)} avanzó a época ${outcome.epoch}.`
              : `Este dispositivo fue excluido del grupo con ${formatPin(grp.peerPin)}.`,
          );
          }
        } else if (outcome.kind === 'application' && outcome.plaintextJson) {
          if (!grp.messages.some((m) => m.groupSeq === env.groupSeq)) {
            const parsed = JSON.parse(outcome.plaintextJson) as {
              text: string;
              sentAtMs: number;
              silent?: boolean;
            };
            if (outcome.senderPin === vault.pin && (await tryHandleIncomingAliasSync(grp, parsed.text))) {
              dirty = true;
              continue;
            }
            if (outcome.senderPin === vault.pin && tryHandleIncomingHistorySync(grp, parsed.text)) {
              dirty = true;
              continue;
            }
            if (outcome.senderPin === vault.pin && tryHandleIncomingPrefsSync(grp, parsed.text)) {
              dirty = true;
              continue;
            }
            if (tryHandleIncomingMessageReceipt(grp, outcome.senderPin, parsed.text)) {
              dirty = true;
              continue;
            }
            if (tryHandleIncomingMessageEdit(grp, outcome.senderPin, parsed.text)) {
              dirty = true;
              continue;
            }
            if (tryHandleIncomingMessageDelete(grp, outcome.senderPin, parsed.text)) {
              waAlerts.suppressAlertsTemporarily(2400);
              dirty = true;
              continue;
            }
            if (isVoiceCallSignalText(parsed.text)) {
              void voiceCallController.handleIncomingSignal({
                groupIdB64: grp.groupIdB64,
                peerPin: grp.peerPin,
                senderPin: outcome.senderPin,
                senderDeviceId: outcome.senderDeviceId,
                ownPin: vault.pin,
                ownDeviceId: vault.deviceId,
                sentAtMs: parsed.sentAtMs,
                rawText: parsed.text,
              });
              continue;
            }
            const isIncomingSilent = parsed.silent === true;
            if (isIncomingSilent && outcome.senderPin !== vault.pin) {
              waAlerts.markSilentGroup(grp.groupIdB64, grp.peerPin);
            }
            grp.messages.push({
              groupSeq: env.groupSeq,
              senderPin: outcome.senderPin,
              senderDeviceId: outcome.senderDeviceId,
              text: parsed.text,
              sentAtMs: parsed.sentAtMs,
              mine: outcome.senderPin === vault.pin,
              ...(isIncomingSilent ? { silent: true } : {}),
            });
            grp.messages.sort((a, b) => a.groupSeq - b.groupSeq);
            if (outcome.senderPin !== vault.pin) {
              const isViewingNow = isGroupCurrentlyVisibleOnScreen(grp.groupIdB64);
              scheduleGroupReceiptAck(grp, isViewingNow ? 'read' : 'delivered', env.groupSeq);
            }
          }
        }
      } catch (err) {
        console.warn('Error procesando sobre OpenMLS:', err);
      }
    }

    if (dirty) {
      await saveVault(vault);
      renderAll();
    }

    if (ackWelcomeIds.length > 0 || groupAckMap.size > 0) {
      const groupCursors = Array.from(groupAckMap.entries()).map(([groupId, lastSeq]) => ({
        groupId,
        lastSeq,
      }));
      await api.authedJson(vault, '/v1/acks', 'POST', {
        welcomeBlobIds: ackWelcomeIds,
        groupCursors,
      });
    }

    if (data.kpRemaining < 5) {
      await api.replenishKeyPackages(vault, 15, false);
      await saveVault(vault);
    }

    if (flushPendingHistoryIntoVault()) {
      await saveVault(vault);
      renderAll();
    }
    void syncAliasesWithOwnDevicesIfNeeded();
    /* PIN_WEBPUSH_AUTOSYNC */ void ensureWebPushAutoSync();
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes('DEVICE_REVOKED')) {
      await handleRevokedLocalDevice('Este dispositivo fue revocado por tu clave raíz.');
      return;
    }
    setGlobalStatus(`Error en sincronización: ${msg}`);
  } finally {
    syncInFlight = false;
    if (syncQueuedAfterFlight && vault) {
      syncQueuedAfterFlight = false;
      window.setTimeout(() => { void syncNow(); }, 60);
    }
  }
}

async function sendMessage(text: string, opts?: { silent?: boolean }): Promise<void> {
  if (!vault || !activeGroupIdB64) return;
  const grp = vault.groups[activeGroupIdB64];
  if (!grp) return;
  if (!grp.active) {
    setGlobalStatus('Este grupo ya no está activo en este dispositivo.');
    return;
  }

  const clean = text.trim();
  if (!clean) return;

  const w = window as unknown as {
    __pinStep2?: { wrapOutgoingText?: (t: string) => string };
    __pinStep3?: { getPendingAttachment?: () => unknown; clearPendingAttachment?: () => void };
  };
  const wrappedText = w.__pinStep2?.wrapOutgoingText ? w.__pinStep2.wrapOutgoingText(clean) : clean;
  const att = w.__pinStep3?.getPendingAttachment?.() ?? null;
  w.__pinStep3?.clearPendingAttachment?.();

  const item: OutboxItem = {
    clientMsgId: crypto.randomUUID(),
    groupIdB64: grp.groupIdB64,
    peerPin: grp.peerPin,
    displayText: clean,
    wireText: wrappedText,
    ...(att ? { attachment: att } : {}),
    ...(opts?.silent ? { silent: true } : {}),
    createdAtMs: Date.now(),
    attempts: 0,
    ...(typeof navigator !== 'undefined' && !navigator.onLine
      ? { lastError: 'Sin señal · en cola' }
      : {}),
  };

  await putOutboxItem(item);
  pendingOutbox.push(item);
  pendingOutbox.sort((a, b) => a.createdAtMs - b.createdAtMs);
  renderAll();

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setGlobalStatus('Sin señal: mensaje guardado en cola offline. Se enviará al reconectar.');
    scheduleOutboxRetry();
    return;
  }

  await flushOutbox(false);
}

async function connectWebSocket(): Promise<void> {
  if (!vault) return;
  if (wsReconnectTimer !== null) {
    window.clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    setWsStatus(false, 'Conectando...');
    const { ticket } = await api.authedJson<{ ticket: string }>(vault, '/v1/auth/ws-ticket', 'POST');
    const socket = new WebSocket(api.wsEndpointUrl(ticket));
    ws = socket;

    socket.onopen = () => {
      setWsStatus(true, 'En línea');
    };

    socket.onmessage = (ev) => {
      try {
        const frame = JSON.parse(String(ev.data)) as { type?: string };
        if (
          frame.type === 'hello' ||
          frame.type === 'contact_request' ||
          frame.type === 'keypackage_grant' ||
          frame.type === 'mls_welcome' ||
          frame.type === 'mls_event'
        ) {
          void syncNow();
        }
      } catch {
        // ignore malformed frame
      }
    };

    socket.onclose = async (ev) => {
      ws = null;
      if (ev.code === 4001) {
        await verifyRevocationBeforeWipe('Este dispositivo fue revocado por tu clave raíz (WS 4001).');
        return;
      }
      setWsStatus(false, 'Reconectando...');
      if (vault) {
        wsReconnectTimer = window.setTimeout(() => { void connectWebSocket(); }, 3000);
      }
    };
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes('DEVICE_REVOKED')) {
      await handleRevokedLocalDevice('Este dispositivo fue revocado por tu clave raíz.');
      return;
    }
    setWsStatus(false, 'Sin conexión');
    setGlobalStatus(`WebSocket: ${msg}`);
    if (vault) {
      wsReconnectTimer = window.setTimeout(() => { void connectWebSocket(); }, 5000);
    }
  }
}

// ============================================================================
// SAFE BACKUP MODAL
// ============================================================================

function refreshSafeButtons(): void {
  const words = safeMnemonic.value.trim().split(/\s+/).filter(Boolean);
  safeWordCount.textContent = String(words.length);
  const ready = words.length === 12 && !safeBusy;
  btnSafeUpload.hidden = !safeAllowUpload;
  btnSafeUpload.disabled = !ready;
  btnSafeRestore.disabled = !ready;
}

function openSafeModal(allowUpload: boolean): void {
  safeAllowUpload = allowUpload;
  safeDialogTitle.textContent = allowUpload ? 'Safe Backup cifrado' : 'Restaurar cuenta (Safe Backup)';
  safeMnemonic.value = '';
  safeStatus.textContent = '';
  refreshSafeButtons();
  safeDialog.showModal();
}

safeMnemonic.addEventListener('input', refreshSafeButtons);
safeDialog.addEventListener('close', () => { safeMnemonic.value = ''; });

btnSafeUpload.addEventListener('click', async () => {
  if (!vault) return;
  const phrase = safeMnemonic.value;
  safeMnemonic.value = '';
  safeBusy = true;
  refreshSafeButtons();
  try {
    /* PIN_SAFE_UPLOAD_ALIASES */ await mergeLocalAliasesIntoVaultContacts(vault);
    const out = await api.uploadSafeBackup(vault, phrase, (m) => { safeStatus.textContent = m; });
    await saveVault(vault);
    const msg = `Safe Backup rev #${out.revision} guardado (${out.contactsCount} contactos).`;
    safeStatus.textContent = msg;
    setGlobalStatus(msg);
  } catch (err) {
    safeStatus.textContent = `Error: ${(err as Error).message}`;
  } finally {
    safeBusy = false;
    refreshSafeButtons();
  }
});

btnSafeRestore.addEventListener('click', async () => {
  const phrase = safeMnemonic.value;
  safeMnemonic.value = '';
  safeBusy = true;
  refreshSafeButtons();
  try {
    const summary = await api.downloadAndRestoreSafeBackup(phrase, vault, (m) => {
      safeStatus.textContent = m;
    });

    if (!vault) {
      const reg = await worker.deriveIdentityRegistration(phrase);
      vault = await api.enrollDeviceWithMnemonic(
        phrase,
        summary.restoredPin,
        reg.pkRootHex,
        reg.skInviteHex,
        reg.pkInviteHex,
        (m) => { safeStatus.textContent = m; },
      );
      vault.contacts = summary.mergedContacts;
      /* PIN_SAFE_RESTORE_ALIASES */ await hydrateLocalAliasesFromVaultContacts(vault);
      vault.safeBackupRevision = summary.restoredRevision;
      try {
        safeStatus.textContent = 'Descargando historial, carpetas y tema desde la Nube Cifrada...';
        await downloadAndRestoreCloudVault(vault, api);
      } catch (cloudErr) {
        console.warn('Aviso restaurando Cloud Vault:', cloudErr);
      }
      await saveVault(vault);
      safeDialog.close();
      showChatView();
      setGlobalStatus(`Cuenta ${formatPin(vault.pin)} restaurada (rev #${summary.restoredRevision}). Para traer tus chats e historial, abre tu dispositivo anterior → Dispositivos → «Sincronizar chats».`);
      void connectWebSocket();
      void syncNow();
    } else {
      vault.contacts = summary.mergedContacts;
      /* PIN_SAFE_RESTORE_ALIASES */ await hydrateLocalAliasesFromVaultContacts(vault);
      vault.safeBackupRevision = Math.max(vault.safeBackupRevision, summary.restoredRevision);
      await saveVault(vault);
      const msg = `Fusionado rev #${summary.restoredRevision}: ${summary.contactsImported} nuevos, ${summary.contactsUpdated} actualizados.`;
      safeStatus.textContent = msg;
      setGlobalStatus(msg);
    }
  } catch (err) {
    safeStatus.textContent = `Error: ${(err as Error).message}`;
  } finally {
    safeBusy = false;
    refreshSafeButtons();
  }
});

// ============================================================================
// EVENTOS PRINCIPALES Y ARRANQUE (CON MIGRACIÓN AUTOMÁTICA v1 -> v2 OPENMLS)
// ============================================================================

btnCreatePin.addEventListener('click', () => { void createNewIdentity(); });
btnOnboardingLink.addEventListener('click', () => { void openSecondaryLinkModal(); });
btnOnboardingRestore.addEventListener('click', () => openSafeModal(false));
btnOpenDevices.addEventListener('click', () => { void openDevicesModal(); });
btnOpenSafe.addEventListener('click', () => openSafeModal(true));
btnSyncNow.addEventListener('click', () => { void fullSyncAllDevices(); });
btnDismissMnemonic.addEventListener('click', () => {
  mnemonicWordsText.textContent = '';
  mnemonicBanner.classList.add('hidden');
});

btnCopyPin.addEventListener('click', async () => {
  if (!vault) return;
  await navigator.clipboard.writeText(vault.pin).catch(() => {});
  setGlobalStatus(`PIN ${formatPin(vault.pin)} copiado al portapapeles.`);
});

btnWipeVault.addEventListener('click', async () => {
  if (!window.confirm('¿Seguro que deseas borrar la bóveda local de este navegador?')) return;
  ws?.close();
  ws = null;
  api.clearSession();
  await wipeVault();
  vault = null;
  activeGroupIdB64 = null;
  showOnboardingView();
  localStorage.removeItem(PIN_MANUAL_LOGOUT_KEY);
  if (btnResumeSession) btnResumeSession.hidden = true;
  onboardingStatus.textContent = 'Bóveda local borrada.';
});

/* === PIN_LOGOUT_AND_DELETE_CONTACT_START === */
btnLogoutSession?.addEventListener('click', () => {
  const ok = window.confirm('¿Salir de la sesión actual? Tu bóveda local y tus chats seguirán guardados en este dispositivo.');
  if (!ok) return;
  localStorage.setItem(PIN_MANUAL_LOGOUT_KEY, '1');
  ws?.close();
  ws = null;
  api.clearSession();
  vault = null;
  activeGroupIdB64 = null;
  if (btnResumeSession) btnResumeSession.hidden = false;
  showOnboardingView();
  onboardingStatus.textContent = 'Sesión cerrada. Tu bóveda local sigue intacta; pulsa "Reanudar sesión guardada" para volver a entrar.';
});

btnResumeSession?.addEventListener('click', () => {
  localStorage.removeItem(PIN_MANUAL_LOGOUT_KEY);
  window.location.reload();
});

function groupMatchesPin(grp: unknown, compactPin: string): boolean {
  if (!compactPin || !grp || typeof grp !== 'object') return false;
  const rec = grp as Record<string, unknown>;
  const safeCopy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === 'messages') continue;
    safeCopy[k] = v;
  }
  return JSON.stringify(safeCopy).toUpperCase().replace(/[^A-Z0-9]/g, '').includes(compactPin);
}

window.addEventListener('pin:delete-contact', (ev: Event) => {
  const detail = (ev as CustomEvent<{ pin?: string; groupIdB64?: string }>).detail ?? {};
  const rawPin = (detail.pin ?? '').trim().toUpperCase();
  const compactPin = rawPin.replace(/[^A-Z0-9]/g, '');
  const groupIdB64 = (detail.groupIdB64 ?? '').trim();

  void (async () => {
    const removedIds: string[] = [];
    const pinsToPurge = new Set<string>();
    if (rawPin) pinsToPurge.add(rawPin);
    if (vault) {
    for (const [gid, grp] of Object.entries(vault.groups)) {
      const matchId = Boolean(groupIdB64 && gid === groupIdB64);
      const matchPin = Boolean(compactPin && groupMatchesPin(grp, compactPin));
      if (matchId || matchPin) {
        const pinToArchive = rawPin || (typeof grp.peerPin === 'string' ? grp.peerPin : '');
        if (pinToArchive) pinsToPurge.add(pinToArchive.trim().toUpperCase());
        if (pinToArchive && Array.isArray(grp.messages)) {
          archiveMessagesForPin(pinToArchive, grp.messages);
        }
        delete vault.groups[gid];
        removedIds.push(gid);
      }
    }
      if (removedIds.length > 0) {
        if (activeGroupIdB64 && removedIds.includes(activeGroupIdB64)) {
          activeGroupIdB64 = null;
          chatActive.hidden = true;
          messagesList.innerHTML = '';
        }
        await saveVault(vault);
      }
    }

    // Purgar también todos los alias asociados (con/sin guion) y propagar la baja
    if (pinsToPurge.size > 0) {
      const w = window as unknown as { pinSetAlias?: (pin: string, alias: string) => Promise<void> };
      for (const p of pinsToPurge) {
        try {
          await w.pinSetAlias?.(p, '');
        } catch {
          // Ignorado si el contacto no tenía alias guardado
        }
      }
      const vAny = vault as unknown as { pinAliases?: Record<string, string> } | null;
      if (vAny?.pinAliases) {
        const canonical = rawPin.includes('-')
          ? rawPin
          : compactPin.length === 8
            ? `${compactPin.slice(0, 4)}-${compactPin.slice(4)}`
            : rawPin;
        delete vAny.pinAliases[rawPin];
        delete vAny.pinAliases[canonical];
        delete vAny.pinAliases[compactPin];
      }
    }

    renderAll();
    window.dispatchEvent(new CustomEvent('pin:contacts-updated'));
    setGlobalStatus(
      rawPin
        ? `Contacto ${rawPin} eliminado.`
        : 'Contacto eliminado.',
    );
  })();
});
/* === PIN_LOGOUT_AND_DELETE_CONTACT_END === */

formInvite.addEventListener('submit', (e) => {
  e.preventDefault();
  void sendInvite(inputInvitePin.value, inputInviteNote.value);
});

const btnToggleSilentMsg = document.getElementById('btn-toggle-silent-msg') as HTMLButtonElement | null;
const btnSendMsgEl = document.getElementById('btn-send-msg') as HTMLButtonElement | null;
let nextMessageSilent = false;

function syncSilentComposerUi(): void {
  if (btnToggleSilentMsg) {
    btnToggleSilentMsg.classList.toggle('is-active', nextMessageSilent);
    btnToggleSilentMsg.setAttribute('aria-pressed', nextMessageSilent ? 'true' : 'false');
    btnToggleSilentMsg.title = nextMessageSilent
      ? 'Modo silencioso ACTIVO: este mensaje llegará sin sonido ni vibración (toca para desactivar)'
      : 'Enviar este mensaje en silencio (sin sonido ni vibración)';
  }
  if (btnSendMsgEl) {
    btnSendMsgEl.textContent = nextMessageSilent ? 'Enviar 🔕' : 'Enviar';
  }
  inputMsg.placeholder = nextMessageSilent
    ? 'Escribe un mensaje silencioso (sin sonido)...'
    : 'Escribe un mensaje cifrado...';
}

document.getElementById('btn-schedule-msg')?.addEventListener('click', () => {
  if (!vault || !activeGroupIdB64) {
    setGlobalStatus('Abre una conversación activa para programar un mensaje.');
    return;
  }
  const grp = vault.groups[activeGroupIdB64];
  if (!grp || !grp.active) {
    setGlobalStatus('Este chat no está activo para programar mensajes.');
    return;
  }

  openScheduleMessageModal({
    chatLabel: formatPin(grp.peerPin),
    initialText: inputMsg.value.trim(),
    initialSilent: nextMessageSilent,
    onSchedule: async (cleanText, deliverAtMs, silent) => {
      if (!vault) throw new Error('Sin bóveda activa');
      const currentGrp = vault.groups[grp.groupIdB64];
      if (!currentGrp || !currentGrp.active) throw new Error('Chat inactivo');

      const clientMsgId = crypto.randomUUID();
      const enc = await worker.mlsEncryptMessage(
        currentGrp.groupIdB64,
        JSON.stringify({
          text: cleanText,
          sentAtMs: deliverAtMs,
          ...(silent ? { silent: true } : {}),
        }),
      );
      vault.mlsStorageJson = enc.storageJson;
      await saveVault(vault);

      const res = await api.authedFetch(vault, '/v1/scheduled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groupIdB64: currentGrp.groupIdB64,
          epoch: enc.epoch,
          clientMsgId,
          ciphertext: enc.ciphertextB64,
          deliverAtMs,
          silent,
        }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
      }
      const data = (await res.json()) as { id: string };
      rememberScheduledPreview(data.id, cleanText, deliverAtMs, silent);
      inputMsg.value = '';
      if (nextMessageSilent) {
        nextMessageSilent = false;
        syncSilentComposerUi();
      }
      setGlobalStatus('Mensaje programado y cifrado en el servidor.');
    },
    onLoadList: async () => {
      if (!vault) return [];
      const res = await api.authedFetch(
        vault,
        `/v1/scheduled?groupIdB64=${encodeURIComponent(grp.groupIdB64)}`,
        { method: 'GET' },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { items?: ServerScheduledItem[] };
      return Array.isArray(data.items) ? data.items : [];
    },
    onCancelItem: async (id) => {
      if (!vault) return;
      const res = await api.authedFetch(vault, `/v1/scheduled/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setGlobalStatus('Mensaje programado cancelado.');
    },
  });
});

btnToggleSilentMsg?.addEventListener('click', () => {
  nextMessageSilent = !nextMessageSilent;
  syncSilentComposerUi();
  inputMsg.focus();
});

formSendMsg.addEventListener('submit', async (e) => {
  e.preventDefault();
  const txt = inputMsg.value;
  const sendAsSilent = nextMessageSilent;
  inputMsg.value = '';
  if (nextMessageSilent) {
    nextMessageSilent = false;
    syncSilentComposerUi();
  }
  try {
    const payload = waAlerts.consumeReplyAndWrapText(txt);
    await sendMessage(payload, { silent: sendAsSilent });
  } catch (err) {
    setGlobalStatus(`Error enviando mensaje: ${(err as Error).message}`);
  }
});

async function bootstrap(): Promise<void> {
  const loaded = await loadVault();
  if (loaded && localStorage.getItem(PIN_MANUAL_LOGOUT_KEY) === '1') {
    if (btnResumeSession) btnResumeSession.hidden = false;
    showOnboardingView();
    onboardingStatus.textContent = 'Sesión cerrada manualmente. Tu bóveda local sigue guardada; pulsa "Reanudar sesión guardada" para volver a entrar.';
    return;
  }
  if (!loaded) {
    showOnboardingView();
    return;
  }

  vault = loaded;
  await hydrateOutboxState();
  try {
    const urlObj = new URL(window.location.href);
    const openGroupParam = urlObj.searchParams.get('openGroup');
    if (openGroupParam && vault.groups[openGroupParam]) {
      activeGroupIdB64 = openGroupParam;
      urlObj.searchParams.delete('openGroup');
      window.history.replaceState({}, '', urlObj.pathname + urlObj.search + urlObj.hash);
    }
  } catch {
    // Ignorado
  }
  showChatView();

  // Migración limpia si existía una bóveda del Bloque 2A sin estado OpenMLS
  if (vault.vaultSchemaVersion !== 2 || !vault.mlsSigPkB64) {
    try {
      setGlobalStatus('Actualizando bóveda local al motor OpenMLS RFC 9420 (TreeKEM)...');
      const rtInit = await worker.mlsInitRuntime({
        storageJson: '',
        pin: vault.pin,
        deviceId: vault.deviceId,
        sigPkB64: '',
      });
      vault.vaultSchemaVersion = 2;
      vault.mlsSigPkB64 = rtInit.sigPkB64;
      vault.mlsStorageJson = rtInit.storageJson;
      vault.groups = {};
      await api.replenishKeyPackages(vault, 20, true);
      await saveVault(vault);
      renderAll();
      setGlobalStatus(
        `Motor OpenMLS RFC 9420 activado para PIN ${formatPin(vault.pin)}. Inicia nuevos chats TreeKEM.`,
      );
    } catch (err) {
      setGlobalStatus(`Error migrando a OpenMLS: ${(err as Error).message}`);
      return;
    }
  } else {
    try {
      const rtInit = await worker.mlsInitRuntime({
        storageJson: vault.mlsStorageJson,
        pin: vault.pin,
        deviceId: vault.deviceId,
        sigPkB64: vault.mlsSigPkB64,
      });
      vault.mlsStorageJson = rtInit.storageJson;
      setGlobalStatus('');
    } catch (err) {
      setGlobalStatus(`Error cargando estado OpenMLS local: ${(err as Error).message}`);
      return;
    }
  }

  void connectWebSocket();
  void syncNow();
}

void bootstrap().catch((err) => {
  console.error("[PIN-MLS] Error crítico en bootstrap:", err);
  document.documentElement.classList.remove("pin-boot-hide-onboarding");
  const msg = err instanceof Error ? err.message : String(err);
  showOnboardingView();
  onboardingStatus.textContent = `Error al iniciar la bóveda local (tus datos no fueron borrados): ${msg}`;
});

// PIN-MLS STEP 1 HOOK
let __pinStep1Ctrl: Step1Controller | null = null;
void initStep1Enhancements({
  onAliasChanged: () => {
    __pinStep1Ctrl?.refreshSidebarBadges();
  },
}).then((ctrl) => {
  __pinStep1Ctrl = ctrl;
  (window as unknown as { __pinStep1?: Step1Controller }).__pinStep1 = ctrl;
  ctrl.refreshSidebarBadges();
});

// PIN-MLS STEP 2 HOOK
let __pinStep2Ctrl: Step2Controller | null = null;
void initStep2Enhancements().then((ctrl) => {
  __pinStep2Ctrl = ctrl;
  (window as unknown as { __pinStep2?: Step2Controller }).__pinStep2 = ctrl;
});

// PIN-MLS STEP 4 HOOK
let __pinStep4Ctrl: Step4Controller | null = null;
void initStep4GroupsAndPresence({
  onInvitePin: async (pin, note) => {
    if (typeof sendInvite === "function") {
      await sendInvite(pin, note);
    }
  },
}).then((ctrl) => {
  __pinStep4Ctrl = ctrl;
  (window as unknown as { __pinStep4?: Step4Controller }).__pinStep4 = ctrl;
});

(() => {
  const bootWa = () => {
    applyWhatsAppLayoutClasses();
    waAlerts.installIncomingDomWatcher();
    void waAlerts.requestNotificationPermissionIfNeeded();
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootWa, { once: true });
  } else {
    bootWa();
  }
})();

let pinConsolidationRenderQueued = false;
window.addEventListener('pin:groups-consolidated', (ev: Event) => {
  const redirects = (ev as CustomEvent<{ redirects?: Record<string, string> }>).detail?.redirects;
  if (redirects && activeGroupIdB64 && redirects[activeGroupIdB64]) {
    activeGroupIdB64 = redirects[activeGroupIdB64] ?? activeGroupIdB64;
  }
  if (!pinConsolidationRenderQueued && vault) {
    pinConsolidationRenderQueued = true;
    queueMicrotask(() => {
      pinConsolidationRenderQueued = false;
      if (vault) renderAll();
    });
  }
});

/* === PIN_E2EE_ALIAS_SYNC_START === */
const PIN_ALIAS_SYNC_HASH_KEY = 'pin_mls_last_alias_sync_hash_v1';
let pinAliasSyncInFlight = false;

function normalizePinCompactSync(pin: string): string {
  return pin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isSelfSyncGroup(grp: VaultGroup | undefined, ownPin: string): boolean {
  if (!grp) return false;
  const peer = normalizePinCompactSync(grp.peerPin || '');
  const own = normalizePinCompactSync(ownPin || '');
  if (!peer) return true;
  return Boolean(own && peer === own);
}

function computeAliasSyncHash(aliases: Record<string, string>, siblingIds: string[]): string {
  const sortedAliases = Object.entries(aliases)
    .map(([k, v]) => [normalizePinCompactSync(k), v.trim()] as const)
    .filter(([k, v]) => k.length === 8 && v.length > 0)
    .sort((a, b) => a[0].localeCompare(b[0]));
  const sortedSiblings = [...siblingIds].sort();
  return JSON.stringify({ a: sortedAliases, s: sortedSiblings });
}

async function mergeLocalAliasesIntoVaultContacts(targetVault: VaultState): Promise<Record<string, string>> {
  const localAliases = await loadPinAliases();
  const now = Date.now();
  let changed = false;

  for (const [rawPin, rawAlias] of Object.entries(localAliases)) {
    const compactPin = normalizePinCompactSync(rawPin);
    const cleanAlias = rawAlias.trim();
    if (compactPin.length !== 8 || !cleanAlias) continue;

    const existing = targetVault.contacts.find(
      (c) => normalizePinCompactSync(c.pin) === compactPin,
    );
    if (existing) {
      if ((existing.alias_local ?? '').trim() !== cleanAlias) {
        existing.alias_local = cleanAlias;
        existing.updated_at = Math.max(existing.updated_at || 0, now);
        changed = true;
      }
    } else {
      targetVault.contacts.push({
        pin: compactPin,
        pk_root_b64: '',
        trust_state: 'tofu',
        alias_local: cleanAlias,
        updated_at: now,
      });
      changed = true;
    }
  }

  if (changed && vault && targetVault === vault) {
    await saveVault(targetVault);
  }
  return localAliases;
}

async function hydrateLocalAliasesFromVaultContacts(targetVault: VaultState): Promise<void> {
  const localAliases = await loadPinAliases();
  const toApply: Record<string, string> = {};
  let hasUpdates = false;

  for (const contact of targetVault.contacts) {
    const compactPin = normalizePinCompactSync(contact.pin);
    const contactAlias = (contact.alias_local ?? '').trim();
    if (compactPin.length !== 8 || !contactAlias) continue;

    const currentLocal = Object.entries(localAliases).find(
      ([k]) => normalizePinCompactSync(k) === compactPin,
    )?.[1];

    if (!currentLocal || currentLocal.trim() !== contactAlias) {
      toApply[compactPin] = contactAlias;
      hasUpdates = true;
    }
  }

  if (hasUpdates) {
    await applySyncedPinAliases(toApply, []);
  }
}

async function ensureSelfSyncGroup(
  activeSiblingIds: string[],
): Promise<VaultGroup | null> {
  if (!vault || activeSiblingIds.length === 0) return null;

  const existingSelfGroups = Object.values(vault.groups)
    .filter((g) => g.active && isSelfSyncGroup(g, vault!.pin))
    .sort((a, b) => (b.epoch - a.epoch) || (b.lastSeq - a.lastSeq));

  if (existingSelfGroups.length > 0 && existingSelfGroups[0]) {
    return existingSelfGroups[0];
  }

  const ownKps: Array<{ deviceId: string; kpRef: string; kpRaw: string }> = [];
  for (const siblingId of activeSiblingIds) {
    try {
      const kp = await api.selfClaimKeyPackage(vault, siblingId);
      ownKps.push({
        deviceId: siblingId,
        kpRef: kp.kpRef,
        kpRaw: kp.kpRaw,
      });
    } catch {
      // El dispositivo hermano aún no ha subido KeyPackages
    }
  }

  if (ownKps.length === 0) return null;

  const created = await worker.mlsCreateGroupAndAddMembers(
    JSON.stringify(ownKps.map((k) => k.kpRaw)),
  );
  vault.mlsStorageJson = created.storageJson;

  await api.authedJson(vault, '/v1/groups', 'POST', {
    groupId: created.groupIdB64,
    cipherSuite: created.cipherSuite,
  });

  const commitRes = await api.authedJson<{ confirmedCommitSeq: number; newEpoch: number }>(
    vault,
    `/v1/groups/${created.groupIdB64Url}/commits`,
    'POST',
    {
      expectedBaseEpoch: created.baseEpoch,
      clientMsgId: crypto.randomUUID(),
      commitRaw: created.commitRawB64,
      welcomeRaw: created.welcomeRawB64,
      addedDevices: ownKps.map((k) => k.deviceId),
      addedKpRefs: ownKps.map((k) => k.kpRef),
      removedDevices: [],
    },
  );

  const confirmed = await worker.mlsConfirmPendingCommit(created.groupIdB64);
  vault.mlsStorageJson = confirmed.storageJson;

  const selfGrp: VaultGroup = {
    groupIdB64: created.groupIdB64,
    groupIdB64Url: created.groupIdB64Url,
    peerPin: vault.pin,
    cipherSuite: created.cipherSuite,
    epoch: confirmed.epoch,
    active: true,
    lastSeq: commitRes.confirmedCommitSeq,
    messages: [],
  };

  vault.groups[selfGrp.groupIdB64] = selfGrp;
  await saveVault(vault);
  return selfGrp;
}

async function sendAliasSyncEnvelope(grp: VaultGroup, payloadJson: string): Promise<boolean> {
  if (!vault || !grp.active) return false;

  for (let retry = 0; retry < 2; retry += 1) {
    const sentAtMs = Date.now();
    const enc = await worker.mlsEncryptMessage(
      grp.groupIdB64,
      JSON.stringify({ text: payloadJson, sentAtMs }),
    );
    vault.mlsStorageJson = enc.storageJson;
    await saveVault(vault);

    const res = await api.authedFetch(vault, `/v1/groups/${grp.groupIdB64Url}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgType: 'application',
        epoch: enc.epoch,
        clientMsgId: crypto.randomUUID(),
        ciphertext: enc.ciphertextB64,
      }),
    });

    if (res.status === 409 && retry === 0) {
      await syncNow();
      continue;
    }
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { groupSeq?: number } | null;
      if (body && typeof body.groupSeq === 'number') {
        grp.lastSeq = Math.max(grp.lastSeq, body.groupSeq);
        await saveVault(vault);
      }
      return true;
    }
    return false;
  }
  return false;
}

async function syncAliasesWithOwnDevicesIfNeeded(
  forceSend = false,
  removedPins: string[] = [],
): Promise<void> {
  if (!vault || pinAliasSyncInFlight) return;
  pinAliasSyncInFlight = true;

  try {
    await hydrateLocalAliasesFromVaultContacts(vault);
    const localAliases = await mergeLocalAliasesIntoVaultContacts(vault);

    const devList = await api.listDevices(vault);
    const activeSiblingIds = devList.devices
      .filter((d) => !d.isCurrent && d.status === 'active')
      .map((d) => d.deviceId);

    if (activeSiblingIds.length === 0) return;

    const cleanAliases: Record<string, string> = {};
    for (const [k, v] of Object.entries(localAliases)) {
      const compact = normalizePinCompactSync(k);
      const val = v.trim();
      if (compact.length === 8 && val) {
        cleanAliases[compact] = val;
      }
    }

    // Si este dispositivo no tiene alias todavía y no hubo edición manual, no crear grupo vacío
    if (!forceSend && Object.keys(cleanAliases).length === 0 && removedPins.length === 0) {
      return;
    }

    const nextHash = computeAliasSyncHash(cleanAliases, activeSiblingIds);
    const prevHash = localStorage.getItem(PIN_ALIAS_SYNC_HASH_KEY) ?? '';
    if (!forceSend && nextHash === prevHash) {
      return;
    }

    const selfGrp = await ensureSelfSyncGroup(activeSiblingIds);
    if (!selfGrp) return;

    const payload = JSON.stringify({
      __pin_alias_sync: 1,
      updatedAt: Date.now(),
      aliases: cleanAliases,
      ...(removedPins.length > 0 ? { removed: removedPins } : {}),
    });

    const sent = await sendAliasSyncEnvelope(selfGrp, payload);
    if (sent) {
      try {
        localStorage.setItem(PIN_ALIAS_SYNC_HASH_KEY, nextHash);
      } catch {
        // Ignorado
      }
    }
  } catch (err) {
    console.warn('Aviso sincronizando alias E2EE:', err);
  } finally {
    pinAliasSyncInFlight = false;
  }
}

async function tryHandleIncomingAliasSync(grp: VaultGroup, rawText: string): Promise<boolean> {
  if (!vault || !rawText || !rawText.includes('"__pin_alias_sync"')) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const rec = parsed as Record<string, unknown>;
  if (rec['__pin_alias_sync'] !== 1) return false;

  // Etiquetar definitivamente este grupo como canal oculto entre dispositivos propios
  grp.peerPin = vault.pin;
  if (activeGroupIdB64 === grp.groupIdB64) {
    activeGroupIdB64 = null;
  }

  const incomingUpdatedAt =
    typeof rec['updatedAt'] === 'number' && Number.isFinite(rec['updatedAt'])
      ? rec['updatedAt']
      : Date.now();

  const rawAliases =
    rec['aliases'] && typeof rec['aliases'] === 'object' && !Array.isArray(rec['aliases'])
      ? (rec['aliases'] as Record<string, unknown>)
      : {};
  const rawRemoved = Array.isArray(rec['removed'])
    ? rec['removed'].filter((x): x is string => typeof x === 'string')
    : [];

  const updatesToApply: Record<string, string> = {};
  const removalsToApply: string[] = [];

  for (const [rawPin, rawVal] of Object.entries(rawAliases)) {
    if (typeof rawVal !== 'string') continue;
    const compactPin = normalizePinCompactSync(rawPin);
    const cleanAlias = rawVal.trim();
    if (compactPin.length !== 8 || !cleanAlias) continue;

    const existing = vault.contacts.find((c) => normalizePinCompactSync(c.pin) === compactPin);
    if (existing) {
      if (!existing.alias_local || incomingUpdatedAt >= (existing.updated_at || 0)) {
        existing.alias_local = cleanAlias;
        existing.updated_at = incomingUpdatedAt;
        updatesToApply[compactPin] = cleanAlias;
      }
    } else {
      vault.contacts.push({
        pin: compactPin,
        pk_root_b64: '',
        trust_state: 'tofu',
        alias_local: cleanAlias,
        updated_at: incomingUpdatedAt,
      });
      updatesToApply[compactPin] = cleanAlias;
    }
  }

  for (const rawPin of rawRemoved) {
    const compactPin = normalizePinCompactSync(rawPin);
    if (compactPin.length !== 8) continue;
    const existing = vault.contacts.find((c) => normalizePinCompactSync(c.pin) === compactPin);
    if (!existing || incomingUpdatedAt >= (existing.updated_at || 0)) {
      if (existing) {
        existing.alias_local = null;
        existing.updated_at = incomingUpdatedAt;
      }
      removalsToApply.push(compactPin);
    }
  }

  const mergedAliases = await applySyncedPinAliases(updatesToApply, removalsToApply);

  try {
    const devList = await api.listDevices(vault);
    const activeSiblingIds = devList.devices
      .filter((d) => !d.isCurrent && d.status === 'active')
      .map((d) => d.deviceId);
    localStorage.setItem(
      PIN_ALIAS_SYNC_HASH_KEY,
      computeAliasSyncHash(mergedAliases, activeSiblingIds),
    );
  } catch {
    // Ignorado
  }

  return true;
}

window.addEventListener('pin:aliases-updated', (ev: Event) => {
  const detail = (
    ev as CustomEvent<{
      aliases?: Record<string, string>;
      source?: string;
      changedPin?: string;
      changedAlias?: string;
    }>
  ).detail;

  if (!vault || !detail || detail.source !== 'local') return;

  const changedPin = detail.changedPin ? normalizePinCompactSync(detail.changedPin) : '';
  const changedAlias = (detail.changedAlias ?? '').trim();
  const removedPins: string[] = [];

  if (changedPin.length === 8) {
    const existing = vault.contacts.find((c) => normalizePinCompactSync(c.pin) === changedPin);
    const now = Date.now();
    if (!changedAlias) {
      removedPins.push(changedPin);
      if (existing) {
        existing.alias_local = null;
        existing.updated_at = now;
      }
    } else if (existing) {
      existing.alias_local = changedAlias;
      existing.updated_at = now;
    } else {
      vault.contacts.push({
        pin: changedPin,
        pk_root_b64: '',
        trust_state: 'tofu',
        alias_local: changedAlias,
        updated_at: now,
      });
    }
    void saveVault(vault);
  }

  void syncAliasesWithOwnDevicesIfNeeded(true, removedPins);
});
/* === PIN_E2EE_ALIAS_SYNC_END === */

/* === PIN_E2EE_HISTORY_SYNC_START === */
const PIN_PENDING_HISTORY_KEY = 'pin_mls_pending_history_v1';
const PIN_HISTORY_MAX_MSGS_PER_GROUP = 150;
const PIN_HISTORY_MAX_CHUNK_CHARS = 15500;
const PIN_HISTORY_MAX_SINGLE_MSG_CHARS = 14000;

interface SyncedHistoryItem {
  groupSeq: number;
  senderPin: string;
  senderDeviceId: string;
  text: string;
  sentAtMs: number;
}

interface SyncedHistoryBatch {
  groupIdB64: string;
  peerPin: string;
  messages: SyncedHistoryItem[];
}

function isInternalControlTextForHistory(rawText: string): boolean {
  if (!rawText) return true;
  if (isVoiceCallSignalText(rawText)) return true;
  if (
    rawText.includes('"__pin_alias_sync"') ||
    rawText.includes('"__pin_history_sync"') ||
    rawText.includes('"__pin_prefs_sync"') ||
    rawText.includes('"__pin_msg_delete"') ||
    rawText.includes('"__pin_delete"')
  ) {
    return true;
  }
  return false;
}

function loadPendingHistoryBatches(): SyncedHistoryBatch[] {
  try {
    const raw = window.localStorage.getItem(PIN_PENDING_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SyncedHistoryBatch[]) : [];
  } catch {
    return [];
  }
}

function savePendingHistoryBatches(batches: SyncedHistoryBatch[]): void {
  try {
    if (batches.length === 0) {
      window.localStorage.removeItem(PIN_PENDING_HISTORY_KEY);
    } else {
      window.localStorage.setItem(PIN_PENDING_HISTORY_KEY, JSON.stringify(batches.slice(-40)));
    }
  } catch {
    // Ignorado si cuota llena
  }
}

function mergeHistoryItemsIntoGroup(
  targetGrp: VaultGroup,
  batchGroupIdB64: string,
  items: SyncedHistoryItem[],
  ownPin: string,
): number {
  const ownCompact = normalizePinCompactSync(ownPin);
  const sameGroupId = targetGrp.groupIdB64 === batchGroupIdB64;
  let added = 0;

  for (const item of items) {
    const senderCompact = normalizePinCompactSync(item.senderPin || '');
    const duplicate = targetGrp.messages.some((existing) => {
      if (sameGroupId && item.groupSeq > 0 && existing.groupSeq === item.groupSeq) {
        return true;
      }
      return (
        existing.sentAtMs === item.sentAtMs &&
        normalizePinCompactSync(existing.senderPin || '') === senderCompact &&
        existing.text === item.text
      );
    });
    if (duplicate) continue;

    targetGrp.messages.push({
      groupSeq: sameGroupId ? item.groupSeq : 0,
      senderPin: item.senderPin,
      senderDeviceId: item.senderDeviceId,
      text: item.text,
      sentAtMs: item.sentAtMs,
      mine: Boolean(ownCompact && senderCompact === ownCompact),
    });
    added += 1;
  }

  if (added > 0) {
    targetGrp.messages.sort((a, b) => (a.sentAtMs - b.sentAtMs) || (a.groupSeq - b.groupSeq));
  }
  return added;
}

function findTargetGroupForHistoryBatch(batch: SyncedHistoryBatch): VaultGroup | null {
  if (!vault) return null;
  if (batch.groupIdB64 && vault.groups[batch.groupIdB64]) {
    return vault.groups[batch.groupIdB64] ?? null;
  }
  const peerCompact = normalizePinCompactSync(batch.peerPin || '');
  if (!peerCompact) return null;

  const candidates = Object.values(vault.groups)
    .filter((g) => !isSelfSyncGroup(g, vault!.pin) && normalizePinCompactSync(g.peerPin) === peerCompact)
    .sort((a, b) => Number(b.active) - Number(a.active) || b.epoch - a.epoch || b.lastSeq - a.lastSeq);
  return candidates[0] ?? null;
}

function flushPendingHistoryIntoVault(): boolean {
  if (!vault) return false;
  const pending = loadPendingHistoryBatches();
  if (pending.length === 0) return false;

  const remaining: SyncedHistoryBatch[] = [];
  let changed = false;

  for (const batch of pending) {
    const target = findTargetGroupForHistoryBatch(batch);
    if (target) {
      if (mergeHistoryItemsIntoGroup(target, batch.groupIdB64, batch.messages, vault.pin) > 0) {
        changed = true;
      }
    } else {
      remaining.push(batch);
    }
  }

  if (remaining.length !== pending.length) {
    savePendingHistoryBatches(remaining);
  }
  return changed;
}

function tryHandleIncomingHistorySync(grp: VaultGroup, rawText: string): boolean {
  if (!vault || !rawText || !rawText.includes('"__pin_history_sync"')) return false;

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;

  const rec = parsed as Record<string, unknown>;
  if (rec['__pin_history_sync'] !== 1) return false;

  // Marcar grupo definitivamente como canal oculto entre dispositivos propios
  grp.peerPin = vault.pin;
  if (activeGroupIdB64 === grp.groupIdB64) {
    activeGroupIdB64 = null;
  }

  const groupIdB64 = typeof rec['groupIdB64'] === 'string' ? rec['groupIdB64'] : '';
  const peerPin = typeof rec['peerPin'] === 'string' ? rec['peerPin'] : '';
  const rawMsgs = Array.isArray(rec['messages']) ? rec['messages'] : [];

  const cleanItems: SyncedHistoryItem[] = [];
  for (const entry of rawMsgs) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const m = entry as Record<string, unknown>;
    const text = typeof m['t'] === 'string' ? m['t'] : typeof m['text'] === 'string' ? m['text'] : '';
    const senderPin =
      typeof m['p'] === 'string' ? m['p'] : typeof m['senderPin'] === 'string' ? m['senderPin'] : '';
    const senderDeviceId =
      typeof m['d'] === 'string'
        ? m['d']
        : typeof m['senderDeviceId'] === 'string'
          ? m['senderDeviceId']
          : '';
    const sentAtMs =
      typeof m['ts'] === 'number' && Number.isFinite(m['ts'])
        ? m['ts']
        : typeof m['sentAtMs'] === 'number' && Number.isFinite(m['sentAtMs'])
          ? m['sentAtMs']
          : Date.now();
    const groupSeq =
      typeof m['s'] === 'number' && Number.isFinite(m['s'])
        ? m['s']
        : typeof m['groupSeq'] === 'number' && Number.isFinite(m['groupSeq'])
          ? m['groupSeq']
          : 0;

    if (!text || !senderPin || isInternalControlTextForHistory(text)) continue;
    cleanItems.push({ groupSeq, senderPin, senderDeviceId, text, sentAtMs });
  }

  if (cleanItems.length === 0) return true;

  const batch: SyncedHistoryBatch = { groupIdB64, peerPin, messages: cleanItems };
  const target = findTargetGroupForHistoryBatch(batch);

  if (target) {
    mergeHistoryItemsIntoGroup(target, batch.groupIdB64, batch.messages, vault.pin);
  } else {
    const pending = loadPendingHistoryBatches();
    pending.push(batch);
    savePendingHistoryBatches(pending);
  }

  return true;
}

async function syncChatHistoryToOwnDevices(
  targetDeviceId: string,
  onProgress: (msg: string) => void,
): Promise<{ messagesSent: number; chunksSent: number }> {
  if (!vault) return { messagesSent: 0, chunksSent: 0 };

  const devList = await api.listDevices(vault);
  const activeSiblingIds = devList.devices
    .filter((d) => !d.isCurrent && d.status === 'active')
    .map((d) => d.deviceId);

  if (targetDeviceId && !activeSiblingIds.includes(targetDeviceId)) {
    activeSiblingIds.unshift(targetDeviceId);
  }
  if (activeSiblingIds.length === 0) return { messagesSent: 0, chunksSent: 0 };

  const selfGrp = await ensureSelfSyncGroup(activeSiblingIds);
  if (!selfGrp) return { messagesSent: 0, chunksSent: 0 };

  const chatGroups = Object.values(vault.groups).filter(
    (g) => !isSelfSyncGroup(g, vault!.pin) && Array.isArray(g.messages) && g.messages.length > 0,
  );

  let messagesSent = 0;
  let chunksSent = 0;

  for (const grp of chatGroups) {
    const filtered = grp.messages
      .filter((m) => !isInternalControlTextForHistory(m.text) && m.text.length <= PIN_HISTORY_MAX_SINGLE_MSG_CHARS)
      .slice(-PIN_HISTORY_MAX_MSGS_PER_GROUP);

    if (filtered.length === 0) continue;

    let chunk: Array<{ s: number; p: string; d: string; ts: number; t: string }> = [];
    let chunkSize = 180;

    const flushChunk = async () => {
      if (chunk.length === 0) return;
      const envelope = JSON.stringify({
        __pin_history_sync: 1,
        groupIdB64: grp.groupIdB64,
        peerPin: grp.peerPin,
        messages: chunk,
      });
      onProgress(`Enviando historial E2EE de ${formatPin(grp.peerPin)} (${messagesSent + chunk.length} msgs)...`);
      const ok = await sendAliasSyncEnvelope(selfGrp, envelope);
      if (ok) {
        messagesSent += chunk.length;
        chunksSent += 1;
      }
      chunk = [];
      chunkSize = 180;
    };

    for (const m of filtered) {
      const compactItem = {
        s: m.groupSeq,
        p: m.senderPin,
        d: m.senderDeviceId,
        ts: m.sentAtMs,
        t: m.text,
      };
      const itemSize = JSON.stringify(compactItem).length + 2;
      if (chunk.length > 0 && chunkSize + itemSize > PIN_HISTORY_MAX_CHUNK_CHARS) {
        await flushChunk();
      }
      chunk.push(compactItem);
      chunkSize += itemSize;
    }

    await flushChunk();
  }

  return { messagesSent, chunksSent };
}
/* === PIN_E2EE_HISTORY_SYNC_END === */

/* === PIN_E2EE_PREFS_SYNC_START === */
let pinPrefsSyncInFlight = false;

applyThemePrefs(loadThemePrefs());

document.getElementById('btn-open-appearance')?.addEventListener('click', () => {
  openAppearanceModal();
});

window.addEventListener('pin:folders-changed', () => {
  if (vault) renderAll();
});

async function syncPrefsWithOwnDevices(): Promise<void> {
  if (!vault || pinPrefsSyncInFlight) return;
  pinPrefsSyncInFlight = true;
  try {
    const devList = await api.listDevices(vault);
    const activeSiblingIds = devList.devices
      .filter((d) => !d.isCurrent && d.status === 'active')
      .map((d) => d.deviceId);
    if (activeSiblingIds.length === 0) return;

    const selfGrp = await ensureSelfSyncGroup(activeSiblingIds);
    if (!selfGrp) return;

    const payload = JSON.stringify({
      __pin_prefs_sync: 1,
      updatedAt: Date.now(),
      folders: loadFoldersState(),
      theme: loadThemePrefs(),
    });
    await sendAliasSyncEnvelope(selfGrp, payload);
  } catch (err) {
    console.warn('Aviso sincronizando carpetas/tema E2EE:', err);
  } finally {
    pinPrefsSyncInFlight = false;
  }
}

function tryHandleIncomingPrefsSync(grp: VaultGroup, rawText: string): boolean {
  if (!vault || !rawText || !rawText.includes('"__pin_prefs_sync"')) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const rec = parsed as Record<string, unknown>;
  if (rec['__pin_prefs_sync'] !== 1) return false;

  grp.peerPin = vault.pin;
  if (activeGroupIdB64 === grp.groupIdB64) {
    activeGroupIdB64 = null;
  }

  if (rec['folders']) applySyncedFoldersState(rec['folders']);
  if (rec['theme']) applySyncedThemePrefs(rec['theme']);
  renderAll();
  return true;
}

window.addEventListener('pin:prefs-updated', () => {
  void syncPrefsWithOwnDevices();
});
/* === PIN_E2EE_PREFS_SYNC_END === */

/* === PIN_ZK_CLOUD_VAULT_START === */
let cloudAutoSyncTimer: number | null = null;
let cloudSyncInFlight = false;

function scheduleCloudVaultAutoSync(delayMs = 8000): void {
  if (!vault || !isCloudAutoSyncEnabled()) return;
  if (cloudAutoSyncTimer !== null) window.clearTimeout(cloudAutoSyncTimer);
  cloudAutoSyncTimer = window.setTimeout(() => {
    cloudAutoSyncTimer = null;
    if (!vault || !isCloudAutoSyncEnabled() || cloudSyncInFlight) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    cloudSyncInFlight = true;
    void uploadCloudVaultSnapshot(vault, api)
      .catch((err) => {
        console.warn('Aviso auto-sync Nube Cifrada:', err);
      })
      .finally(() => {
        cloudSyncInFlight = false;
      });
  }, delayMs);
}

window.addEventListener('pin:prefs-updated', () => {
  scheduleCloudVaultAutoSync(4000);
});

window.addEventListener('pin:folders-changed', () => {
  scheduleCloudVaultAutoSync(5000);
});

document.getElementById('btn-open-cloud-vault')?.addEventListener('click', () => {
  if (!vault) {
    setGlobalStatus('Inicia sesión primero para administrar tu Nube Cifrada.');
    return;
  }
  openCloudVaultModal({
    onUploadNow: async () => {
      if (!vault) throw new Error('Sin bóveda activa');
      const out = await uploadCloudVaultSnapshot(vault, api);
      setGlobalStatus('Nube cifrada actualizada.');
      return out;
    },
    onRestoreNow: async () => {
      if (!vault) throw new Error('Sin bóveda activa');
      const out = await downloadAndRestoreCloudVault(vault, api);
      if (out.found) {
        await saveVault(vault);
        renderAll();
        setGlobalStatus(`Nube restaurada: ${out.chatsRestored} chats y ${out.messagesRestored} mensajes.`);
      }
      return out;
    },
    onDeleteRemote: async () => {
      if (!vault) throw new Error('Sin bóveda activa');
      await deleteCloudVaultRemote(vault, api);
      setGlobalStatus('Copia cifrada eliminada de la nube.');
    },
  });
});

// Respaldo periódico silencioso cada 3 minutos si hay sesión activa
window.setInterval(() => {
  if (vault && isCloudAutoSyncEnabled() && !cloudSyncInFlight && navigator.onLine) {
    scheduleCloudVaultAutoSync(1000);
  }
}, 180_000);
/* === PIN_ZK_CLOUD_VAULT_END === */

/* === PIN_WEBPUSH_CLIENT_START === */
const PIN_NOTIF_PREF_KEY = 'pin_mls_notif_enabled_v1';
let pinWebPushSyncedThisSession = false;
let pinNotifToggleBusy = false;
let pinNotifBlockedModalOpened = false;

function isUserNotifOptedOut(): boolean {
  try {
    return window.localStorage.getItem(PIN_NOTIF_PREF_KEY) === '0';
  } catch {
    return false;
  }
}

function saveUserNotifPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(PIN_NOTIF_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignorado
  }
}

function emitNotifUiState(enabled: boolean, busy = false): void {
  window.dispatchEvent(
    new CustomEvent('pin:notif-state', {
      detail: { enabled, busy },
    }),
  );
}

void registerAppServiceWorker();

// Sincronizar estado inicial del controlador local con la preferencia guardada
if (isUserNotifOptedOut()) {
  waAlerts.setPreferences({ desktopNotifEnabled: false });
}

async function ensureWebPushAutoSync(): Promise<void> {
  if (!vault || pinWebPushSyncedThisSession) return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (isUserNotifOptedOut()) {
    waAlerts.setPreferences({ desktopNotifEnabled: false });
    emitNotifUiState(false, false);
    return;
  }
  if (Notification.permission !== 'granted') {
    emitNotifUiState(false, false);
    return;
  }
  pinWebPushSyncedThisSession = true;
  const res = await ensureWebPushSubscribed(api, vault, false);
  if (res.subscribed) {
    saveUserNotifPref(true);
    waAlerts.setPreferences({ desktopNotifEnabled: true });
    emitNotifUiState(true, false);
  } else {
    pinWebPushSyncedThisSession = false;
    emitNotifUiState(Notification.permission === 'granted' && !isUserNotifOptedOut(), false);
  }
}

function showNotifBlockedHelpModal(): void {
  document.getElementById('pin-notif-blocked-modal')?.remove();
  pinNotifBlockedModalOpened = true;

  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPad|iPhone|iPod/i.test(ua);

  const overlay = document.createElement('div');
  overlay.id = 'pin-notif-blocked-modal';
  overlay.className = 'pin-msg-action-overlay';

  const closeModal = () => {
    overlay.remove();
    window.removeEventListener('keydown', onEsc);
  };
  const onEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeModal();
  };
  window.addEventListener('keydown', onEsc);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) closeModal();
  });

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card';
  card.setAttribute('role', 'dialog');

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = 'Notificaciones bloqueadas';

  const body = document.createElement('div');
  body.className = 'pin-install-help-body';

  if (isAndroid) {
    body.innerHTML =
      '<p>Android o tu navegador tienen bloqueadas las notificaciones de <strong>PIN-MLS</strong>. Actívalas así:</p>' +
      '<ol>' +
      '<li>Mantén presionado el ícono de <strong>PIN-MLS</strong> → <strong>Información de la app (ⓘ)</strong> → <strong>Notificaciones</strong> → Activar.</li>' +
      '<li>Si usas el navegador, toca el ícono de ajustes a la izquierda de la dirección web → <strong>Permisos</strong> → <strong>Notificaciones</strong> → <strong>Permitir</strong>.</li>' +
      '</ol>' +
      '<p class="pin-install-help-note">Cuando vuelvas aquí tras permitirlas, se activarán solas.</p>';
  } else if (isIOS) {
    body.innerHTML =
      '<p>Las notificaciones están bloqueadas en iOS:</p>' +
      '<ol>' +
      '<li>Abre <strong>Configuración</strong> → <strong>Notificaciones</strong> → <strong>PIN-MLS</strong>.</li>' +
      '<li>Activa <strong>Permitir notificaciones</strong> y vuelve a la app.</li>' +
      '</ol>';
  } else {
    body.innerHTML =
      '<p>El navegador tiene bloqueado el permiso de notificaciones para este sitio:</p>' +
      '<ol>' +
      '<li>Haz clic en el ícono de ajustes a la izquierda de la barra de dirección.</li>' +
      '<li>Cambia <strong>Notificaciones</strong> a <strong>Permitir</strong> y recarga la página.</li>' +
      '</ol>';
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pin-msg-action-btn is-primary';
  closeBtn.style.textAlign = 'center';
  closeBtn.textContent = 'Entendido';
  closeBtn.addEventListener('click', closeModal);

  card.append(title, body, closeBtn);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !pinNotifBlockedModalOpened) return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  pinNotifBlockedModalOpened = false;
  document.getElementById('pin-notif-blocked-modal')?.remove();
  saveUserNotifPref(true);
  waAlerts.setPreferences({ desktopNotifEnabled: true });

  if (!vault) {
    emitNotifUiState(true, false);
    return;
  }

  emitNotifUiState(true, true);
  void ensureWebPushSubscribed(api, vault, false).then((res) => {
    if (res.subscribed) {
      pinWebPushSyncedThisSession = true;
      emitNotifUiState(true, false);
      setGlobalStatus('Permiso habilitado: notificaciones Push activadas en este dispositivo.');
    } else {
      emitNotifUiState(true, false);
      if (res.reason) setGlobalStatus(res.reason);
    }
  });
});

window.addEventListener('pin:notif-toggle', (ev: Event) => {
  if (pinNotifToggleBusy) return;
  const desiredEnabled = Boolean((ev as CustomEvent<{ enabled?: boolean }>).detail?.enabled);

  if (typeof window === 'undefined' || !('Notification' in window)) {
    saveUserNotifPref(false);
    waAlerts.setPreferences({ desktopNotifEnabled: false });
    emitNotifUiState(false, false);
    setGlobalStatus('Este navegador no soporta notificaciones.');
    return;
  }

  // Si el usuario intenta ACTIVAR pero el SO/navegador tiene el permiso bloqueado
  if (desiredEnabled && Notification.permission === 'denied') {
    saveUserNotifPref(false);
    waAlerts.setPreferences({ desktopNotifEnabled: false });
    pinWebPushSyncedThisSession = false;
    emitNotifUiState(false, false);
    if (vault) {
      void unsubscribeWebPush(api, vault);
    }
    setGlobalStatus('Notificaciones bloqueadas en este dispositivo. Habilítalas en Ajustes.');
    showNotifBlockedHelpModal();
    return;
  }

  pinNotifToggleBusy = true;

  if (desiredEnabled) {
    void (async () => {
      try {
        if (!vault) {
          let perm: NotificationPermission = Notification.permission;
          if (perm === 'default') {
            perm = await Notification.requestPermission().catch(() => 'denied' as NotificationPermission);
          }
          const ok = perm === 'granted';
          saveUserNotifPref(ok);
          waAlerts.setPreferences({ desktopNotifEnabled: ok });
          emitNotifUiState(ok, false);
          if (perm === 'denied') {
            setGlobalStatus('Bloqueaste el permiso de notificaciones. Habilítalo en Ajustes.');
            showNotifBlockedHelpModal();
          } else if (ok) {
            setGlobalStatus('Notificaciones activadas.');
          }
          return;
        }

        const res = await ensureWebPushSubscribed(api, vault, true);
        if (res.subscribed) {
          saveUserNotifPref(true);
          waAlerts.setPreferences({ desktopNotifEnabled: true });
          pinWebPushSyncedThisSession = true;
          emitNotifUiState(true, false);
          setGlobalStatus('Notificaciones Push activadas en este dispositivo (incluso con app cerrada).');
        } else if (Notification.permission === 'denied') {
          saveUserNotifPref(false);
          waAlerts.setPreferences({ desktopNotifEnabled: false });
          pinWebPushSyncedThisSession = false;
          emitNotifUiState(false, false);
          setGlobalStatus('Bloqueaste el permiso de notificaciones. Habilítalo en Ajustes para recibir avisos.');
          showNotifBlockedHelpModal();
        } else if (Notification.permission !== 'granted') {
          saveUserNotifPref(false);
          waAlerts.setPreferences({ desktopNotifEnabled: false });
          pinWebPushSyncedThisSession = false;
          emitNotifUiState(false, false);
          if (res.reason) setGlobalStatus(res.reason);
        } else {
          // Permiso concedido pero Push falló (ej. sin red o navegador sin PushManager): dejar notificaciones locales activas
          saveUserNotifPref(true);
          waAlerts.setPreferences({ desktopNotifEnabled: true });
          pinWebPushSyncedThisSession = false;
          emitNotifUiState(true, false);
          setGlobalStatus(res.reason || 'Notificaciones activadas en este dispositivo.');
        }
      } finally {
        pinNotifToggleBusy = false;
      }
    })();
  } else {
    void (async () => {
      try {
        saveUserNotifPref(false);
        waAlerts.setPreferences({ desktopNotifEnabled: false });
        pinWebPushSyncedThisSession = false;
        if (vault) {
          await unsubscribeWebPush(api, vault);
        }
        emitNotifUiState(false, false);
        setGlobalStatus('Notificaciones desactivadas en este dispositivo.');
      } finally {
        pinNotifToggleBusy = false;
      }
    })();
  }
});

window.addEventListener('pin:sw-wake-sync', () => {
  if (vault) {
    void syncNow();
  }
});

window.addEventListener('pin:sw-open-group', (ev: Event) => {
  const gid = (ev as CustomEvent<{ groupIdB64?: string }>).detail?.groupIdB64 ?? '';
  if (vault && gid && vault.groups[gid]) {
    activeGroupIdB64 = gid;
    renderAll();
  }
  if (vault) {
    void syncNow();
  }
});

document.addEventListener(
  'click',
  (ev) => {
    const target = ev.target instanceof HTMLElement ? ev.target : null;
    if (vault && target?.closest('#btn-logout-session, #btn-wipe-vault')) {
      pinWebPushSyncedThisSession = false;
      void unsubscribeWebPush(api, vault, true);
    }
  },
  true,
);
/* === PIN_WEBPUSH_CLIENT_END === */

/* === PIN_VOICE_CALL_CLIENT_START === */
const voiceCallController = new VoiceCallController({
  getActiveChat: () => {
    if (!vault || !activeGroupIdB64) return null;
    const grp = vault.groups[activeGroupIdB64];
    if (!grp || isSelfSyncGroup(grp, vault.pin)) return null;
    const formatted = formatPin(grp.peerPin);
    const alias = waAlerts.getAliasForPin(formatted);
    return {
      groupIdB64: grp.groupIdB64,
      peerPin: grp.peerPin,
      displayName: alias ? `${alias} (${formatted})` : formatted,
      active: grp.active,
    };
  },
  getDisplayNameForPin: (peerPin: string) => {
    const formatted = formatPin(peerPin);
    const alias = waAlerts.getAliasForPin(formatted);
    return alias ? `${alias} (${formatted})` : formatted;
  },
  sendEncryptedSignal: async (groupIdB64: string, signalJson: string) => {
    if (!vault) return false;
    const grp = vault.groups[groupIdB64];
    if (!grp || !grp.active) return false;
    return sendAliasSyncEnvelope(grp, signalJson);
  },
  onStatus: (msg: string) => {
    setGlobalStatus(msg);
  },
});
/* === PIN_VOICE_CALL_CLIENT_END === */

/* === PIN_VOICE_SEND_LISTENER_START === */
window.addEventListener('pin:send-raw-payload', (ev: Event) => {
  const payload = (ev as CustomEvent<{ payload?: string }>).detail?.payload;
  if (typeof payload !== 'string' || !payload.trim()) return;
  if (!vault || !activeGroupIdB64) {
    setGlobalStatus('Abre una conversación activa para enviar la nota de voz.');
    return;
  }
  if (payload.length > 480_000) {
    setGlobalStatus('El archivo o nota de voz supera el límite de 512 KB cifrados.');
    return;
  }
  void (async () => {
    try {
      setGlobalStatus('Enviando archivo/audio cifrado…');
      await sendMessage(payload);
    } catch (err) {
      setGlobalStatus(`Error enviando archivo/audio: ${(err as Error).message}`);
    }
  })();
});
/* === PIN_VOICE_SEND_LISTENER_END === */

/* === PIN_MEDIA_BRIDGE_START === */
setMediaAuthProvider(() => {
  if (!vault) return null;
  return {
    authedFetch: (v, path, init) => api.authedFetch(v, path, init),
    vault,
    activeGroupIdB64,
  };
});
/* === PIN_MEDIA_BRIDGE_END === */

/* === PIN_DELETE_MESSAGE_START === */
const PIN_UUID_MEDIA_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractMediaIdsFromMessageText(rawText: string): string[] {
  const found = new Set<string>();
  const trimmed = rawText.trim();
  if (!trimmed || !trimmed.includes('mediaId')) return [];

  const visit = (node: unknown, depth: number): void => {
    if (depth > 6 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'mediaId' && typeof v === 'string' && PIN_UUID_MEDIA_RE.test(v.trim())) {
        found.add(v.trim().toLowerCase());
      } else if (typeof v === 'string' && v.trim().startsWith('{') && v.includes('mediaId')) {
        try {
          visit(JSON.parse(v), depth + 1);
        } catch {
          // Ignorado
        }
      } else if (v && typeof v === 'object') {
        visit(v, depth + 1);
      }
    }
  };

  try {
    visit(JSON.parse(trimmed), 0);
  } catch {
    // No es JSON
  }
  return Array.from(found);
}

function tryHandleIncomingMessageDelete(grp: VaultGroup, senderPin: string, rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('__pin_msg_delete')) return false;
  try {
    const obj = JSON.parse(trimmed) as {
      __pin_msg_delete?: unknown;
      targetSeq?: unknown;
      targetSentAtMs?: unknown;
      bidirectional?: unknown;
    };
    if (obj.__pin_msg_delete !== 1) return false;

    const targetSeq =
      typeof obj.targetSeq === 'number' && Number.isInteger(obj.targetSeq) && obj.targetSeq >= 0
        ? obj.targetSeq
        : -1;
    const targetSentAtMs =
      typeof obj.targetSentAtMs === 'number' && Number.isFinite(obj.targetSentAtMs) && obj.targetSentAtMs > 0
        ? obj.targetSentAtMs
        : null;
    if (targetSeq <= 0 && targetSentAtMs === null) return false;

    const bidirectional = obj.bidirectional === true;
    const normSender = senderPin.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const isOwnSender = Boolean(vault && vault.pin.replace(/[^A-Z0-9]/gi, '').toUpperCase() === normSender);

    const matchesTarget = (m: VaultGroup['messages'][number]): boolean => {
      const seqMatch = targetSeq > 0 && m.groupSeq === targetSeq;
      const tsMatch = targetSentAtMs !== null && m.sentAtMs === targetSentAtMs;
      if (!seqMatch && !tsMatch) return false;
      if (bidirectional) return true;
      const msgSender = m.senderPin.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      return msgSender === normSender;
    };

    const toRemove = grp.messages.filter(matchesTarget);
    for (const removedMsg of toRemove) {
      markMessageDeletedForPin(
        grp.peerPin,
        removedMsg as unknown as Record<string, unknown>,
        true,
      );
    }

    markSeqDeletedForPin(
      grp.peerPin,
      senderPin,
      Math.max(0, targetSeq),
      isOwnSender,
      bidirectional,
      targetSentAtMs,
    );

    grp.messages = grp.messages.filter((m) => !matchesTarget(m));
    return true;
  } catch {
    return false;
  }
}

async function sendMessageDeleteControl(
  grp: VaultGroup,
  targetSeq: number,
  targetSentAtMs?: number | null,
): Promise<void> {
  if (!vault || !grp.active) return;
  const controlText = JSON.stringify({
    __pin_msg_delete: 1,
    targetSeq: Math.max(0, targetSeq),
    ...(typeof targetSentAtMs === 'number' && targetSentAtMs > 0 ? { targetSentAtMs } : {}),
    bidirectional: true,
  });

  for (let retry = 0; retry < 2; retry += 1) {
    const sentAtMs = Date.now();
    const enc = await worker.mlsEncryptMessage(
      grp.groupIdB64,
      JSON.stringify({
        text: controlText,
        sentAtMs,
      }),
    );
    vault.mlsStorageJson = enc.storageJson;
    await saveVault(vault);

    const res = await api.authedFetch(vault, `/v1/groups/${grp.groupIdB64Url}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgType: 'application',
        epoch: enc.epoch,
        clientMsgId: crypto.randomUUID(),
        ciphertext: enc.ciphertextB64,
        suppressPush: true,
      }),
    });

    if (res.status === 409 && retry === 0) {
      await syncNow();
      continue;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
    }

    const resp = (await res.json()) as { groupSeq: number };
    grp.lastSeq = Math.max(grp.lastSeq, resp.groupSeq);
    await saveVault(vault);
    return;
  }
}

window.addEventListener('pin:delete-message', (ev: Event) => {
  const detail = (
    ev as CustomEvent<{
      groupIdB64?: string;
      groupSeq?: number;
      sentAtMs?: number;
      scope?: 'me' | 'everyone';
    }>
  ).detail;
  if (!detail || !vault) return;

  const targetSeq =
    typeof detail.groupSeq === 'number' && Number.isInteger(detail.groupSeq) && detail.groupSeq >= 0
      ? detail.groupSeq
      : 0;
  const targetTs =
    typeof detail.sentAtMs === 'number' && Number.isFinite(detail.sentAtMs) && detail.sentAtMs > 0
      ? detail.sentAtMs
      : null;
  if (targetSeq <= 0 && targetTs === null) return;

  const gid = detail.groupIdB64 || activeGroupIdB64;
  if (!gid) return;
  const grp = vault.groups[gid];
  if (!grp) return;

  const scope = detail.scope === 'everyone' ? 'everyone' : 'me';

  void (async () => {
    try {
      const targetMsg =
        (targetTs !== null && targetSeq > 0
          ? grp.messages.find((m) => m.groupSeq === targetSeq && m.sentAtMs === targetTs)
          : undefined) ??
        (targetSeq > 0 ? grp.messages.find((m) => m.groupSeq === targetSeq) : undefined) ??
        (targetTs !== null ? grp.messages.find((m) => m.sentAtMs === targetTs) : undefined);

      if (!targetMsg) {
        setGlobalStatus('No se encontró ese mensaje en el historial local.');
        return;
      }

      if (scope === 'everyone') {
        if (!grp.active) {
          setGlobalStatus('El chat no está activo para eliminar el mensaje en el otro dispositivo.');
          return;
        }
        setGlobalStatus('Eliminando mensaje para todos…');
        await sendMessageDeleteControl(grp, targetMsg.groupSeq, targetMsg.sentAtMs);

        // Purgar adjuntos cifrados en Supabase si el mensaje contenía media
        const mediaIds = extractMediaIdsFromMessageText(targetMsg.text);
        for (const mediaId of mediaIds) {
          void api
            .authedFetch(vault!, `/v1/media/${encodeURIComponent(mediaId)}`, { method: 'DELETE' })
            .catch(() => undefined);
        }
      }

      markMessageDeletedForPin(
        grp.peerPin,
        targetMsg as unknown as Record<string, unknown>,
        scope === 'everyone',
      );
      if (scope === 'everyone') {
        markSeqDeletedForPin(
          grp.peerPin,
          targetMsg.senderPin,
          targetMsg.groupSeq,
          targetMsg.mine,
          true,
          targetMsg.sentAtMs,
        );
      }

      grp.messages = grp.messages.filter((m) => {
        if (m === targetMsg) return false;
        if (targetTs !== null && m.sentAtMs === targetTs && m.groupSeq === targetMsg.groupSeq) return false;
        if (scope === 'everyone' && targetMsg.groupSeq > 0 && m.groupSeq === targetMsg.groupSeq) return false;
        return true;
      });

      waAlerts.suppressAlertsTemporarily(2400);
      await saveVault(vault);
      renderAll();
      setGlobalStatus(
        scope === 'everyone'
          ? 'Mensaje eliminado para todos sin dejar rastro.'
          : 'Mensaje eliminado de este dispositivo.',
      );
    } catch (err) {
      setGlobalStatus(`Error eliminando mensaje: ${(err as Error).message}`);
    }
  })();
});
/* === PIN_DELETE_MESSAGE_END === */

installAndroidNativeBridge();

installPwaInstallButton();

/* === PIN_OFFLINE_OUTBOX_AND_LITE_START === */
let pendingOutbox: OutboxItem[] = [];
let outboxFlushInFlight = false;
let outboxRetryTimer: number | null = null;

function normPinForOutbox(pin: string): string {
  return pin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function getPendingItemsForGroup(grp: VaultGroup): OutboxItem[] {
  const peerCompact = normPinForOutbox(grp.peerPin);
  return pendingOutbox.filter(
    (item) =>
      item.groupIdB64 === grp.groupIdB64 ||
      (peerCompact.length === 8 && normPinForOutbox(item.peerPin) === peerCompact),
  );
}

function formatPendingPreviewText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as { text?: unknown; kind?: unknown; attachment?: { name?: unknown } };
      if (typeof obj.text === 'string' && obj.text.trim()) return obj.text.trim();
      if (obj.kind === 'voice') return 'Nota de voz';
      if (obj.attachment && typeof obj.attachment.name === 'string') return obj.attachment.name;
    } catch {
      // Texto normal
    }
  }
  return trimmed.slice(0, 64);
}

async function hydrateOutboxState(): Promise<void> {
  pendingOutbox = await loadOutboxItems();
  if (pendingOutbox.length > 0) {
    renderAll();
    if (typeof navigator === 'undefined' || navigator.onLine) {
      window.setTimeout(() => {
        void flushOutbox(false);
      }, 900);
    } else {
      scheduleOutboxRetry();
    }
  }
}

async function cancelPendingOutboxItem(clientMsgId: string): Promise<void> {
  pendingOutbox = pendingOutbox.filter((item) => item.clientMsgId !== clientMsgId);
  await deleteOutboxItem(clientMsgId);
  renderAll();
  setGlobalStatus('Mensaje pendiente cancelado.');
}

function scheduleOutboxRetry(): void {
  if (outboxRetryTimer !== null) return;
  if (pendingOutbox.length === 0) return;
  const delayMs = isUltraLiteModeEnabled() ? 18000 : 12000;
  outboxRetryTimer = window.setTimeout(() => {
    outboxRetryTimer = null;
    if (pendingOutbox.length === 0) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      scheduleOutboxRetry();
      return;
    }
    void flushOutbox(false);
  }, delayMs);
}

function resolveGroupForOutbox(item: OutboxItem): VaultGroup | undefined {
  if (!vault) return undefined;
  const direct = vault.groups[item.groupIdB64];
  if (direct && direct.active) return direct;
  const targetPin = normPinForOutbox(item.peerPin);
  if (targetPin.length === 8) {
    const byPin = Object.values(vault.groups).find(
      (g) => g.active && normPinForOutbox(g.peerPin) === targetPin,
    );
    if (byPin) return byPin;
  }
  return direct;
}

async function fetchWithTimeout(
  fn: (signal: AbortSignal) => Promise<Response>,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: number | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      controller.abort();
      reject(new Error('NETWORK_TIMEOUT'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

async function sendSingleOutboxItem(
  grp: VaultGroup,
  item: OutboxItem,
): Promise<'sent' | 'retry_later' | 'failed_permanent'> {
  if (!vault) return 'retry_later';
  if (!grp.active) {
    item.lastError = 'Chat inactivo';
    await putOutboxItem(item);
    return 'failed_permanent';
  }

  const timeoutMs = isUltraLiteModeEnabled() ? 8500 : 12000;

  for (let retry = 0; retry < 2; retry += 1) {
    try {
      let epochToSend: number;
      let ciphertextToSend: string;
      let sentAtMsToSend: number;

      if (
        item.cachedCiphertextB64 &&
        typeof item.cachedEpoch === 'number' &&
        item.cachedEpoch === grp.epoch &&
        typeof item.cachedSentAtMs === 'number'
      ) {
        epochToSend = item.cachedEpoch;
        ciphertextToSend = item.cachedCiphertextB64;
        sentAtMsToSend = item.cachedSentAtMs;
      } else {
        sentAtMsToSend = Date.now();
        const enc = await worker.mlsEncryptMessage(
          grp.groupIdB64,
          JSON.stringify({
            text: item.wireText,
            sentAtMs: sentAtMsToSend,
            ...(item.attachment ? { attachment: item.attachment } : {}),
            ...(item.silent ? { silent: true } : {}),
          }),
        );
        vault.mlsStorageJson = enc.storageJson;
        await saveVault(vault);

        epochToSend = enc.epoch;
        ciphertextToSend = enc.ciphertextB64;
        item.cachedEpoch = epochToSend;
        item.cachedCiphertextB64 = ciphertextToSend;
        item.cachedSentAtMs = sentAtMsToSend;
        await putOutboxItem(item);
      }

      const res = await fetchWithTimeout(
        (signal) =>
          api.authedFetch(vault!, `/v1/groups/${grp.groupIdB64Url}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({
              msgType: 'application',
              epoch: epochToSend,
              clientMsgId: item.clientMsgId,
              ciphertext: ciphertextToSend,
              ...(item.silent ? { silent: true } : {}),
            }),
          }),
        timeoutMs,
      );

      if (res.status === 409 && retry === 0) {
        delete item.cachedEpoch;
        delete item.cachedCiphertextB64;
        delete item.cachedSentAtMs;
        await putOutboxItem(item);
        await syncNow();
        const refreshed = resolveGroupForOutbox(item);
        if (refreshed) grp = refreshed;
        continue;
      }

      if (res.status >= 500 || res.status === 408 || res.status === 429) {
        item.attempts += 1;
        item.lastError = `Servidor ocupado (${res.status}) · reintentando…`;
        await putOutboxItem(item);
        return 'retry_later';
      }

      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        item.attempts += 1;
        item.lastError = `Error HTTP ${res.status}: ${txt.slice(0, 60)}`;
        await putOutboxItem(item);
        return 'failed_permanent';
      }

      const resp = (await res.json()) as { groupSeq: number };
      const latestGrp = vault.groups[grp.groupIdB64] ?? grp;
      const effectiveSeq = typeof resp.groupSeq === 'number' && Number.isFinite(resp.groupSeq)
        ? resp.groupSeq
        : Math.max(latestGrp.lastSeq ?? 0, 0) + 1;
      if (!latestGrp.messages.some((m) => m.groupSeq === effectiveSeq)) {
        latestGrp.messages.push({
          groupSeq: effectiveSeq,
          senderPin: vault.pin,
          senderDeviceId: vault.deviceId,
          text: item.displayText,
          sentAtMs: sentAtMsToSend,
          mine: true,
        });
        latestGrp.messages.sort((a, b) => a.groupSeq - b.groupSeq);
      }
      latestGrp.lastSeq = Math.max(latestGrp.lastSeq ?? 0, effectiveSeq);
      recordOwnSentGroupSeq(latestGrp, effectiveSeq);
      await saveVault(vault);
      await deleteOutboxItem(item.clientMsgId);
      pendingOutbox = pendingOutbox.filter((x) => x.clientMsgId !== item.clientMsgId);
      renderAll();
      return 'sent';
    } catch {
      item.attempts += 1;
      item.lastError =
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'Sin señal · en cola'
          : 'Señal débil · reintentando…';
      await putOutboxItem(item);
      return 'retry_later';
    }
  }

  return 'retry_later';
}

async function flushOutbox(manualTrigger = false): Promise<void> {
  if (!vault || outboxFlushInFlight) return;
  if (pendingOutbox.length === 0) return;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    if (manualTrigger) {
      setGlobalStatus('Sin conexión. Tus mensajes pendientes se enviarán al volver la señal.');
    }
    scheduleOutboxRetry();
    return;
  }

  outboxFlushInFlight = true;
  let sentCount = 0;
  let hadQueuedPreviously = false;
  let needsRetry = false;

  try {
    const snapshot = [...pendingOutbox].sort((a, b) => a.createdAtMs - b.createdAtMs);
    for (const item of snapshot) {
      if (item.attempts > 0 || Boolean(item.lastError)) {
        hadQueuedPreviously = true;
      }
      const grp = resolveGroupForOutbox(item);
      if (!grp) {
        item.attempts += 1;
        item.lastError = 'Esperando sala activa para entregar...';
        await putOutboxItem(item);
        needsRetry = true;
        continue;
      }
      const outcome = await sendSingleOutboxItem(grp, item);
      if (outcome === 'sent') {
        sentCount += 1;
        renderAll();
      } else if (outcome === 'retry_later') {
        needsRetry = true;
        renderAll();
        break;
      } else {
        renderAll();
      }
    }
  } finally {
    outboxFlushInFlight = false;
  }

  if (sentCount > 0 && (hadQueuedPreviously || manualTrigger)) {
    setGlobalStatus(
      sentCount === 1
        ? 'Mensaje pendiente enviado.'
        : `${sentCount} mensajes pendientes enviados.`,
    );
  } else if (needsRetry) {
    scheduleOutboxRetry();
    if (manualTrigger) {
      setGlobalStatus('Señal inestable: el mensaje sigue en cola y se reintentará automáticamente.');
    }
  }
}

function syncUltraLiteUi(): void {
  const enabled = isUltraLiteModeEnabled();
  document.documentElement.classList.toggle('pin-ultra-lite-mode', enabled);
  const btn = document.getElementById('btn-toggle-lite-mode');
  if (btn) {
    btn.textContent = enabled ? '⚡ Ultra-ligero: ON' : '⚡ Ultra-ligero: OFF';
    btn.classList.toggle('is-active', enabled);
  }
  const badge = document.getElementById('lite-mode-badge');
  if (badge) {
    badge.hidden = !enabled;
  }
}

function installOfflineAndLiteModeHooks(): void {
  syncUltraLiteUi();

  const liteBtn = document.getElementById('btn-toggle-lite-mode');
  if (liteBtn) {
    liteBtn.addEventListener('click', () => {
      const next = toggleUltraLiteMode();
      syncUltraLiteUi();
      setGlobalStatus(
        next
          ? 'Modo texto ultra-ligero activado: sin autodescarga de fotos/archivos para ahorrar señal.'
          : 'Modo texto ultra-ligero desactivado.',
      );
    });
  }

  document.getElementById('btn-sync-now')?.addEventListener('click', () => {
    void flushOutbox(true);
  });

  window.addEventListener('online', () => {
    setGlobalStatus('Señal recuperada: sincronizando y enviando mensajes pendientes…');
    void connectWebSocket();
    void syncNow().finally(() => {
      void flushOutbox(false);
    });
  });

  window.addEventListener('offline', () => {
    setGlobalStatus('Sin señal: puedes escribir y tus mensajes quedarán en cola offline.');
    renderAll();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && pendingOutbox.length > 0 && navigator.onLine) {
      void flushOutbox(false);
    }
  });

  window.addEventListener('focus', () => {
    if (pendingOutbox.length > 0 && navigator.onLine) {
      void flushOutbox(false);
    }
  });

  if (isSlowNetworkDetected() && !window.localStorage.getItem('pin_mls_ultra_lite_mode_v1')) {
    setGlobalStatus('Señal débil detectada: Modo texto ultra-ligero activo automáticamente.');
  }
}

installOfflineAndLiteModeHooks();
/* === PIN_OFFLINE_OUTBOX_AND_LITE_END === */
/* === PIN_SETTINGS_MENU_START === */
function openPinInfoModal(): void {
  const existing = document.getElementById('pin-info-modal-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'pin-info-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-folder-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = 'ℹ️ Info. PIN';

  const infoBox = document.createElement('div');
  infoBox.className = 'pin-msg-action-preview';
  infoBox.style.textAlign = 'center';
  infoBox.style.fontWeight = '700';
  infoBox.textContent = 'CREADO POR GILBER RODRIGUEZ / PIN: TPP1MET5';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'pin-msg-action-btn is-primary';
  copyBtn.textContent = '📋 Copiar PIN (TPP1MET5)';
  copyBtn.addEventListener('click', () => {
    void navigator.clipboard?.writeText('TPP1MET5').then(() => {
      copyBtn.textContent = '✅ PIN copiado';
    });
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pin-msg-action-btn is-cancel';
  closeBtn.textContent = 'Cerrar';
  closeBtn.addEventListener('click', () => overlay.remove());

  card.append(title, infoBox, copyBtn, closeBtn);
  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
}

function openSettingsMenuModal(): void {
  const existing = document.getElementById('pin-settings-modal-overlay');
  if (existing) existing.remove();

  document.body.classList.remove('pin-mobile-menu-open');

  const overlay = document.createElement('div');
  overlay.id = 'pin-settings-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-folder-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = '⚙️ Configuración';

  const makeAction = (label: string, targetId: string, extraClass = '') => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pin-msg-action-btn ${extraClass}`.trim();
    btn.textContent = label;
    btn.addEventListener('click', () => {
      overlay.remove();
      document.getElementById(targetId)?.click();
    });
    return btn;
  };

  const btnCloud = makeAction('☁️ Nube cifrada', 'btn-open-cloud-vault');
  const btnDevices = makeAction('📱 Dispositivos', 'btn-open-devices');
  const btnSafe = makeAction('🔐 Safe Backup', 'btn-open-safe');

  const btnInfoPin = document.createElement('button');
  btnInfoPin.type = 'button';
  btnInfoPin.className = 'pin-msg-action-btn';
  btnInfoPin.textContent = 'ℹ️ Info. PIN';
  btnInfoPin.addEventListener('click', () => {
    overlay.remove();
    openPinInfoModal();
  });

  const btnLogout = makeAction('🚪 Salir de la sesión', 'btn-logout-session');
  const btnWipe = makeAction('🗑️ Borrar bóveda', 'btn-wipe-vault', 'is-danger');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pin-msg-action-btn is-cancel';
  closeBtn.textContent = 'Cerrar';
  closeBtn.addEventListener('click', () => overlay.remove());

  card.append(title, btnCloud, btnDevices, btnSafe, btnInfoPin, btnLogout, btnWipe, closeBtn);
  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
}

document.getElementById('btn-open-settings')?.addEventListener('click', () => {
  openSettingsMenuModal();
});
/* === PIN_SETTINGS_MENU_END === */
/* === PIN_GROUP_INVITE_MODAL_START === */
async function collectContactsForGroupModal(): Promise<Array<{ pin: string; alias: string }>> {
  const byCompact = new Map<string, { pin: string; alias: string }>();
  const pinRe = /\b[0-9A-HJKMNP-TV-Z]{4}-?[0-9A-HJKMNP-TV-Z]{4}\b/i;

  const toCompact = (p: string): string => p.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const toCanonical = (p: string): string => {
    const c = toCompact(p);
    return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
  };

  const ownHeaderText = document.querySelector('.topbar-left')?.textContent ?? '';
  const ownCompact = toCompact(ownHeaderText.match(pinRe)?.[0] ?? '');

  try {
    const rawAliases: unknown = await Promise.resolve(loadPinAliases());
    const entries: Array<[string, string]> =
      rawAliases instanceof Map
        ? Array.from(rawAliases.entries()).map(([k, v]) => [String(k ?? ''), String(v ?? '')])
        : rawAliases && typeof rawAliases === 'object'
          ? Object.entries(rawAliases as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])
          : [];

    for (const [pinKey, aliasVal] of entries) {
      const compact = toCompact(pinKey);
      const cleanAlias = aliasVal.trim();
      if (!compact || compact === ownCompact || !cleanAlias) continue;
      byCompact.set(compact, { pin: toCanonical(compact), alias: cleanAlias });
    }
  } catch {
    // Continuar con lectura del DOM si falla la carga de alias
  }

  document.querySelectorAll<HTMLElement>('#list-chats .list-card').forEach((card) => {
    const rawText = card.textContent ?? '';
    const foundRaw = card.dataset.pin ?? rawText.match(pinRe)?.[0] ?? '';
    const compact = toCompact(foundRaw);
    if (!compact || compact === ownCompact) return;
    if (!byCompact.has(compact)) {
      const aliasEl = card.querySelector<HTMLElement>('.pin-alias-name, strong');
      const aliasText = aliasEl?.textContent?.trim() ?? '';
      const canonical = toCanonical(compact);
      const cleanAlias = aliasText && toCompact(aliasText) !== compact ? aliasText : '';
      byCompact.set(compact, { pin: canonical, alias: cleanAlias });
    }
  });

  return Array.from(byCompact.values()).sort((a, b) =>
    (a.alias || a.pin).localeCompare(b.alias || b.pin, 'es', { sensitivity: 'base' }),
  );
}

async function openGroupInviteModal(): Promise<void> {
  const existing = document.getElementById('pin-group-invite-modal-overlay');
  if (existing) existing.remove();

  document.body.classList.remove('pin-mobile-menu-open');

  const overlay = document.createElement('div');
  overlay.id = 'pin-group-invite-modal-overlay';
  overlay.className = 'pin-msg-action-overlay';

  const card = document.createElement('div');
  card.className = 'pin-msg-action-card pin-folder-modal-card';

  const title = document.createElement('div');
  title.className = 'pin-msg-action-title';
  title.textContent = '👥 + Invitar grupo';

  const groupNameInput = document.createElement('input');
  groupNameInput.type = 'text';
  groupNameInput.className = 'pin-group-modal-input';
  groupNameInput.placeholder = 'Nombre del grupo (ej. Familia, Trabajo...)';
  groupNameInput.maxLength = 60;
  groupNameInput.autocomplete = 'off';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'pin-group-modal-input';
  searchInput.placeholder = 'Buscar contacto por alias o PIN...';
  searchInput.autocomplete = 'off';

  const counterEl = document.createElement('div');
  counterEl.className = 'muted-small';
  counterEl.textContent = 'Seleccionados: 0';

  const listWrap = document.createElement('div');
  listWrap.className = 'pin-group-contact-list';

  const statusEl = document.createElement('div');
  statusEl.className = 'muted-small';
  statusEl.style.minHeight = '18px';

  const contacts = await collectContactsForGroupModal();
  const selectedPins = new Set<string>();

  const updateCounter = () => {
    counterEl.textContent = `Seleccionados: ${selectedPins.size}`;
  };

  const renderContacts = (query: string) => {
    listWrap.innerHTML = '';
    const q = query.trim().toLowerCase();
    const filtered = contacts.filter(
      (c) => !q || c.pin.toLowerCase().includes(q) || c.alias.toLowerCase().includes(q),
    );

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted-small';
      empty.style.padding = '10px 4px';
      empty.textContent = contacts.length === 0
        ? 'Aún no tienes contactos guardados. Invita un PIN primero para que aparezca aquí.'
        : 'No se encontraron contactos con ese filtro.';
      listWrap.appendChild(empty);
      return;
    }

    for (const c of filtered) {
      const row = document.createElement('label');
      row.className = 'pin-group-contact-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = c.pin;
      cb.checked = selectedPins.has(c.pin);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedPins.add(c.pin);
        else selectedPins.delete(c.pin);
        updateCounter();
      });

      const info = document.createElement('div');
      info.className = 'pin-group-contact-info';

      const primary = document.createElement('span');
      primary.className = 'pin-group-contact-name';
      primary.textContent = c.alias || c.pin;

      info.appendChild(primary);
      if (c.alias) {
        const sub = document.createElement('span');
        sub.className = 'pin-group-contact-pin';
        sub.textContent = c.pin;
        info.appendChild(sub);
      }

      row.append(cb, info);
      listWrap.appendChild(row);
    }
  };

  searchInput.addEventListener('input', () => renderContacts(searchInput.value));
  renderContacts('');

  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.className = 'pin-msg-action-btn is-primary';
  createBtn.textContent = 'Crear grupo e invitar';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pin-msg-action-btn is-cancel';
  closeBtn.textContent = 'Cerrar';
  closeBtn.addEventListener('click', () => overlay.remove());

  createBtn.addEventListener('click', async () => {
    const groupName = groupNameInput.value.trim();
    const pins = Array.from(selectedPins);

    if (!groupName) {
      statusEl.textContent = 'Escribe un nombre para el grupo.';
      groupNameInput.focus();
      return;
    }
    if (pins.length === 0) {
      statusEl.textContent = 'Selecciona al menos un contacto de la lista.';
      return;
    }

    createBtn.disabled = true;
    closeBtn.disabled = true;
    try {
      for (let i = 0; i < pins.length; i++) {
        const pin = pins[i];
        statusEl.textContent = `Enviando invitación (${i + 1}/${pins.length}) a ${pin}...`;
        if (typeof sendInvite === 'function') {
          await sendInvite(pin, `Grupo: ${groupName}`);
        }
      }
      statusEl.textContent = `✅ Grupo "${groupName}" enviado a ${pins.length} contacto(s).`;
      window.setTimeout(() => overlay.remove(), 900);
    } catch (err) {
      statusEl.textContent = `Error al invitar: ${(err as Error).message}`;
      createBtn.disabled = false;
      closeBtn.disabled = false;
    }
  });

  card.append(title, groupNameInput, searchInput, counterEl, listWrap, statusEl, createBtn, closeBtn);
  overlay.appendChild(card);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay && !createBtn.disabled) overlay.remove();
  });
  document.body.appendChild(overlay);
  groupNameInput.focus();
}

document.getElementById('btn-open-group-invite')?.addEventListener('click', () => {
  void openGroupInviteModal();
});
/* === PIN_GROUP_INVITE_MODAL_END === */
/* === PIN_FULL_SYNC_ALL_START === */
let fullSyncInFlight = false;
let lastFocusSyncAt = 0;

async function fullSyncAllDevices(): Promise<void> {
  if (!vault) {
    setGlobalStatus("Inicia sesión primero para sincronizar.");
    return;
  }
  if (fullSyncInFlight) return;
  fullSyncInFlight = true;

  const prevLabel = btnSyncNow.textContent || "Sincronizar";
  btnSyncNow.disabled = true;
  btnSyncNow.textContent = "⏳ Sincronizando…";
  setGlobalStatus("Descargando y fusionando historial, contactos y configuraciones…");

  const warnings: string[] = [];
  let restoredSummary = "";

  try {
    // 1. Descargar y fusionar PRIMERO desde la Nube Cifrada (trae historial/contactos/carpetas/tema del móvil o web)
    if (typeof navigator === "undefined" || navigator.onLine) {
      try {
        const pull = await downloadAndRestoreCloudVault(vault, api);
        if (pull.found) {
          await saveVault(vault);
          renderAll();
          if (pull.chatsRestored > 0 || pull.messagesRestored > 0) {
            restoredSummary = ` (+${pull.chatsRestored} chats, +${pull.messagesRestored} mensajes)`;
          }
        }
      } catch (err) {
        warnings.push(`descarga nube: ${(err as Error).message}`);
      }
    }

    // 2. Descargar mensajes, invitaciones y preferencias en tiempo real desde el servidor
    await syncNow();

    // 3. Vincular dispositivos hermanos activos (móvil <-> web del mismo PIN) en todos los chats activos
    try {
      const devList = await api.listDevices(vault);
      const activeSiblingIds = devList.devices
        .filter((d) => !d.isCurrent && d.status === "active")
        .map((d) => d.deviceId);

      for (const siblingId of activeSiblingIds) {
        await syncSiblingDeviceIntoAllGroups(siblingId, () => {}, 1);
      }
    } catch (err) {
      warnings.push(`grupos: ${(err as Error).message}`);
    }

    // 4. Enviar configuraciones actuales (carpetas, tema, tipografía) a móvil/web vinculados
    try {
      await syncPrefsWithOwnDevices();
    } catch (err) {
      warnings.push(`prefs: ${(err as Error).message}`);
    }

    // 5. Subir copia cifrada actualizada si este dispositivo tiene cambios nuevos tras la fusión
    if (typeof navigator === "undefined" || navigator.onLine) {
      try {
        await uploadCloudVaultSnapshot(vault, api);
      } catch (err) {
        warnings.push(`subida nube: ${(err as Error).message}`);
      }
    }

    // 6. Pulso final para reflejar cualquier respuesta inmediata y refrescar UI
    await syncNow();
    renderAll();

    btnSyncNow.textContent = "✅ Sincronizado";
    setGlobalStatus(
      warnings.length === 0
        ? `✅ Móvil y Web sincronizados${restoredSummary}.`
        : `✅ Sincronizado${restoredSummary} con avisos (${warnings.join(" | ")}).`,
    );
  } catch (err) {
    btnSyncNow.textContent = "⚠️ Error";
    setGlobalStatus(`Error al sincronizar: ${(err as Error).message}`);
  } finally {
    fullSyncInFlight = false;
    window.setTimeout(() => {
      btnSyncNow.disabled = false;
      btnSyncNow.textContent = prevLabel;
    }, 1800);
  }
}

// Sincronización automática ligera al volver a la pestaña (Móvil <-> Web en tiempo real)
function triggerRealtimeFocusSync(): void {
  if (!vault || syncInFlight || fullSyncInFlight) return;
  const now = Date.now();
  if (now - lastFocusSyncAt < 4000) return;
  lastFocusSyncAt = now;
  void syncNow().then(() => {
    if (vault) renderAll();
  });
}

window.addEventListener("focus", () => triggerRealtimeFocusSync());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") triggerRealtimeFocusSync();
});
/* === PIN_FULL_SYNC_ALL_END === */
/* === PIN_AUTO_UPDATER_START === */
const PIN_APP_VERSION_KEY = "pin_mls_deployed_version_v1";
let pinUpdateCheckInFlight = false;
let pinReloadingForUpdate = false;

async function clearStaticCachesOnly(): Promise<void> {
  try {
    if ("caches" in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // Ignorar si el navegador restringe CacheStorage
  }

  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    }
  } catch {
    // Ignorar si no hay Service Worker activo
  }
}

async function checkForRemoteAppUpdate(): Promise<void> {
  if (pinUpdateCheckInFlight || pinReloadingForUpdate) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  pinUpdateCheckInFlight = true;

  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: "no-store",
      headers: { "Cache-Control": "no-cache" },
    });
    if (!res.ok) return;
    const data = (await res.json()) as { version?: number | string };
    const remoteVersion = data?.version ? String(data.version) : "";
    if (!remoteVersion) return;

    const localVersion = localStorage.getItem(PIN_APP_VERSION_KEY);
    if (!localVersion) {
      localStorage.setItem(PIN_APP_VERSION_KEY, remoteVersion);
      return;
    }

    if (localVersion !== remoteVersion) {
      pinReloadingForUpdate = true;
      localStorage.setItem(PIN_APP_VERSION_KEY, remoteVersion);
      setGlobalStatus("🔄 Nueva actualización disponible. Actualizando dispositivo…");
      await clearStaticCachesOnly();
      window.location.reload();
    }
  } catch {
    // Silencioso si hay caída temporal de red
  } finally {
    pinUpdateCheckInFlight = false;
  }
}

if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (pinReloadingForUpdate) return;
    try {
      const lastMs = Number(sessionStorage.getItem("pin_mls_last_sw_reload_ms") || 0);
      if (Date.now() - lastMs < 15000) return;
      sessionStorage.setItem("pin_mls_last_sw_reload_ms", String(Date.now()));
    } catch {}
    pinReloadingForUpdate = true;
    window.location.reload();
  });
}

// Verificar al arrancar, al volver a la app y cada 2 minutos
window.setTimeout(() => { void checkForRemoteAppUpdate(); }, 2500);
window.setInterval(() => { void checkForRemoteAppUpdate(); }, 120000);
window.addEventListener("focus", () => { void checkForRemoteAppUpdate(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void checkForRemoteAppUpdate();
  }
});
/* === PIN_AUTO_UPDATER_END === */
/* === PIN_RECEIPTS_AND_EDIT_START === */
const PIN_EDIT_WINDOW_MS = 120_000;
const pinReceiptSentTracker = new Map<string, { delivered: number; read: number }>();
const pinReceiptInFlight = new Set<string>();
const PIN_OWN_SENT_SEQS_KEY = "pin_mls_own_sent_seqs_v1";
function loadPersistedOwnSentSeqs(): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  try {
    const raw = localStorage.getItem(PIN_OWN_SENT_SEQS_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as Record<string, number[]>;
    if (parsed && typeof parsed === "object") {
      for (const [gid, arr] of Object.entries(parsed)) {
        if (Array.isArray(arr) && arr.length > 0) {
          map.set(gid, new Set(arr.filter((n) => typeof n === "number" && Number.isInteger(n) && n > 0)));
        }
      }
    }
  } catch {}
  return map;
}
function persistOwnSentSeqs(): void {
  try {
    const out: Record<string, number[]> = {};
    for (const [gid, set] of pinOwnSentSeqsByGroup.entries()) {
      if (set.size > 0) out[gid] = Array.from(set).slice(-40);
    }
    localStorage.setItem(PIN_OWN_SENT_SEQS_KEY, JSON.stringify(out));
  } catch {}
}
const pinOwnSentSeqsByGroup = loadPersistedOwnSentSeqs();
let pinControlSendChain: Promise<void> = Promise.resolve();

function normPinForControl(pin: string): string {
  return String(pin || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
}

function recordOwnSentGroupSeq(grp: VaultGroup, seq: number): void {
  if (seq <= grp.lastSeq) return;
  if (seq === grp.lastSeq + 1) {
    grp.lastSeq = seq;
    const set = pinOwnSentSeqsByGroup.get(grp.groupIdB64);
    while (set && set.has(grp.lastSeq + 1)) {
      set.delete(grp.lastSeq + 1);
      grp.lastSeq += 1;
    }
    persistOwnSentSeqs();
    return;
  }
  let set = pinOwnSentSeqsByGroup.get(grp.groupIdB64);
  if (!set) {
    set = new Set<number>();
    pinOwnSentSeqsByGroup.set(grp.groupIdB64, set);
  }
  set.add(seq);
  persistOwnSentSeqs();
  window.setTimeout(() => void syncNow(), 180);
}

function isGroupCurrentlyVisibleOnScreen(groupIdB64: string): boolean {
  if (!vault || activeGroupIdB64 !== groupIdB64) return false;
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return false;
  if (!chatActive || chatActive.classList.contains('hidden')) return false;
  const rect = chatActive.getBoundingClientRect();
  if (rect.width < 120 || rect.height < 120) return false;
  if (rect.right <= 0 || rect.left >= window.innerWidth) return false;
  return true;
}

function tryHandleIncomingMessageReceipt(grp: VaultGroup, senderPin: string, rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('__pin_msg_receipt')) return false;
  if (!vault) return true;
  if (normPinForControl(senderPin) === normPinForControl(vault.pin)) return true;

  try {
    const data = JSON.parse(trimmed) as {
      __pin_msg_receipt?: number;
      status?: 'delivered' | 'read';
      upToSeq?: number;
      upToSentAtMs?: number;
    };
    if (data.__pin_msg_receipt !== 1) return false;
    waAlerts.suppressAlertsTemporarily(1800);

    const status = data.status === 'read' ? 'read' : data.status === 'delivered' ? 'delivered' : null;
    const upToSeq = Number(data.upToSeq || 0);
    const upToSentAtMs = Number(data.upToSentAtMs || 0);
    if (!status || (upToSeq <= 0 && upToSentAtMs <= 0)) return true;

    const rank = (s?: 'sent' | 'delivered' | 'read') => (s === 'read' ? 2 : s === 'delivered' ? 1 : 0);
    const nextRank = rank(status);
    for (const m of grp.messages) {
      if (!m.mine) continue;
      const matchSeq = upToSeq > 0 && m.groupSeq <= upToSeq;
      const matchTs = upToSentAtMs > 0 && m.sentAtMs <= upToSentAtMs;
      if ((matchSeq || matchTs) && rank(m.deliveryStatus) < nextRank) {
        m.deliveryStatus = status;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function tryHandleIncomingMessageEdit(grp: VaultGroup, senderPin: string, rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('__pin_msg_edit')) return false;

  try {
    const data = JSON.parse(trimmed) as {
      __pin_msg_edit?: number;
      targetSeq?: number;
      targetSentAtMs?: number;
      newText?: string;
      editedAtMs?: number;
    };
    if (data.__pin_msg_edit !== 1) return false;
    waAlerts.suppressAlertsTemporarily(1800);

    const targetSeq = Number(data.targetSeq || 0);
    const targetSentAtMs = Number(data.targetSentAtMs || 0);
    const newText = typeof data.newText === 'string' ? data.newText.trim() : '';
    if ((!targetSeq && !targetSentAtMs) || !newText) return true;

    const normSender = normPinForControl(senderPin);
    const msg = grp.messages.find((m) => {
      const sameSender = normPinForControl(m.senderPin) === normSender;
      if (!sameSender) return false;
      const seqMatch = targetSeq > 0 && m.groupSeq === targetSeq;
      const tsMatch = targetSentAtMs > 0 && m.sentAtMs === targetSentAtMs;
      return seqMatch || tsMatch;
    });
    if (!msg) return true;

    const editTs = Number(data.editedAtMs || Date.now());
    if (editTs - msg.sentAtMs > PIN_EDIT_WINDOW_MS + 30_000) {
      return true;
    }

    msg.text = newText;
    msg.editedAtMs = editTs;
    return true;
  } catch {
    return false;
  }
}

async function sendGroupControlPayload(grp: VaultGroup, controlObj: Record<string, unknown>): Promise<void> {
  const run = async (): Promise<void> => {
    if (!vault || !grp.active) return;
    const controlText = JSON.stringify(controlObj);

    for (let retry = 0; retry < 3; retry += 1) {
      const sentAtMs = Date.now();
      const enc = await worker.mlsEncryptMessage(
        grp.groupIdB64,
        JSON.stringify({ text: controlText, sentAtMs }),
      );
      vault.mlsStorageJson = enc.storageJson;
      await saveVault(vault);

      const res = await api.authedFetch(vault, `/v1/groups/${grp.groupIdB64Url}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          msgType: 'application',
          epoch: enc.epoch,
          clientMsgId: crypto.randomUUID(),
          ciphertext: enc.ciphertextB64,
          suppressPush: true,
        }),
      });

      if (res.status === 409 && retry < 2) {
        await syncNow();
        continue;
      }
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
      }

      const resp = (await res.json()) as { groupSeq: number };
      recordOwnSentGroupSeq(grp, resp.groupSeq);
      await saveVault(vault);
      return;
    }
  };

  const next = pinControlSendChain.then(run, run);
  pinControlSendChain = next.catch(() => undefined);
  return next;
}

function scheduleGroupReceiptAck(grp: VaultGroup, status: 'delivered' | 'read', upToSeq: number): void {
  if (!vault || !grp.active || upToSeq <= 0) return;
  const state = pinReceiptSentTracker.get(grp.groupIdB64) ?? { delivered: 0, read: 0 };
  if (status === 'delivered' && upToSeq <= state.delivered) return;
  if (status === 'read' && upToSeq <= state.read) return;

  const flightKey = `${grp.groupIdB64}:${status}:${upToSeq}`;
  if (pinReceiptInFlight.has(flightKey)) return;
  pinReceiptInFlight.add(flightKey);

  let maxPeerTs = 0;
  for (const m of grp.messages) {
    if (!m.mine && m.groupSeq <= upToSeq && m.sentAtMs > maxPeerTs) {
      maxPeerTs = m.sentAtMs;
    }
  }

  window.setTimeout(() => {
    void sendGroupControlPayload(grp, {
      __pin_msg_receipt: 1,
      status,
      upToSeq,
      ...(maxPeerTs > 0 ? { upToSentAtMs: maxPeerTs } : {}),
    })
      .then(() => {
        const cur = pinReceiptSentTracker.get(grp.groupIdB64) ?? { delivered: 0, read: 0 };
        if (status === 'read') {
          cur.read = Math.max(cur.read, upToSeq);
          cur.delivered = Math.max(cur.delivered, upToSeq);
        } else {
          cur.delivered = Math.max(cur.delivered, upToSeq);
        }
        pinReceiptSentTracker.set(grp.groupIdB64, cur);
      })
      .catch((err) => {
        console.warn('[PIN-MLS] No se pudo enviar acuse de recibo:', err);
      })
      .finally(() => {
        pinReceiptInFlight.delete(flightKey);
      });
  }, 300);
}

function markActiveGroupReadIfVisible(): void {
  if (!vault || !activeGroupIdB64) return;
  if (!isGroupCurrentlyVisibleOnScreen(activeGroupIdB64)) return;
  const grp = vault.groups[activeGroupIdB64];
  if (!grp || !grp.active) return;

  let maxPeerSeq = 0;
  for (const m of grp.messages) {
    if (!m.mine && m.groupSeq > maxPeerSeq) maxPeerSeq = m.groupSeq;
  }
  if (maxPeerSeq > 0) {
    scheduleGroupReceiptAck(grp, 'read', maxPeerSeq);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') markActiveGroupReadIfVisible();
});
window.addEventListener('focus', () => markActiveGroupReadIfVisible());
window.setInterval(() => markActiveGroupReadIfVisible(), 3000);

window.addEventListener('pin:edit-message', (ev: Event) => {
  const detail = (ev as CustomEvent<{
    groupId?: string;
    groupSeq?: number;
    sentAtMs?: number;
    newText?: string;
  }>).detail;
  if (!vault || !detail?.groupId || !detail?.groupSeq || !detail?.newText) return;

  const grp = vault.groups[detail.groupId];
  if (!grp || !grp.active) return;

  const target = grp.messages.find(
    (m) => m.mine && (m.groupSeq === Number(detail.groupSeq) || (detail.sentAtMs && m.sentAtMs === Number(detail.sentAtMs))),
  );
  if (!target) return;

  const nowMs = Date.now();
  if (nowMs - target.sentAtMs > PIN_EDIT_WINDOW_MS) {
    setGlobalStatus('No se puede editar: pasaron más de 2 minutos desde el envío.');
    return;
  }

  const cleanText = detail.newText.trim();
  if (!cleanText || cleanText === target.text) return;

  const prevText = target.text;
  const prevEditedAt = target.editedAtMs;
  target.text = cleanText;
  target.editedAtMs = nowMs;
  void saveVault(vault).then(() => renderAll());
  setGlobalStatus('Enviando edición cifrada…');

  void sendGroupControlPayload(grp, {
    __pin_msg_edit: 1,
    targetSeq: target.groupSeq,
    targetSentAtMs: target.sentAtMs,
    newText: cleanText,
    editedAtMs: nowMs,
  })
    .then(() => setGlobalStatus('Mensaje editado en ambos dispositivos.'))
    .catch((err) => {
      target.text = prevText;
      target.editedAtMs = prevEditedAt;
      void saveVault(vault!).then(() => renderAll());
      setGlobalStatus(`Error enviando edición: ${(err as Error).message}`);
    });
});
/* === PIN_RECEIPTS_AND_EDIT_END === */

/* === MR GIL SAFE INIT (NO LOOPS) === */
(() => {
  const openCleanChat = () => {
    document.body.classList.add('pin-direct-chat-active');
    document.getElementById('pin-contacts-dropdown-panel')?.classList.remove('is-open');
    const chatEl = document.getElementById('chat-active');
    if (chatEl) {
      chatEl.classList.remove('hidden');
      chatEl.hidden = false;
    }
  };

  const closeCleanChat = () => {
    document.body.classList.remove('pin-direct-chat-active');
    document.querySelectorAll('.pin-chat-hidden-prev').forEach((el) => {
      el.classList.remove('pin-chat-hidden-prev');
    });
  };

  document.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('#list-chats .list-card')) {
      openCleanChat();
      return;
    }
    if (
      document.body.classList.contains('pin-direct-chat-active') &&
      target.closest('#chat-active button, [id*="back" i], [class*="back" i]')
    ) {
      closeCleanChat();
    }
  }, { passive: true });

  window.addEventListener('popstate', () => {
    if (document.body.classList.contains('pin-direct-chat-active')) {
      closeCleanChat();
    }
  }, { passive: true });
})();

/* === MR GIL CONTACTS & QR LIGHTWEIGHT HOOK === */
(() => {
  let activeStream: MediaStream | null = null;
  let scanRafId: number | null = null;

  const openContactsView = () => {
    const dropdown = document.getElementById('pin-contacts-dropdown-panel');
    if (dropdown) {
      dropdown.classList.remove('hidden');
      dropdown.hidden = false;
      dropdown.classList.toggle('is-open');
      if (dropdown.classList.contains('is-open')) return;
    }

    const sidebar = document.querySelector<HTMLElement>('aside.sidebar, .sidebar, [id*="contacts-sidebar" i], [id*="contacts-drawer" i]');
    if (sidebar) {
      sidebar.classList.remove('hidden');
      sidebar.hidden = false;
      sidebar.style.display = 'block';
    }

    const contactsSection = document.querySelector<HTMLElement>('[id*="contacts" i]:not(#btn-open-contacts-sidebar):not(#pin-contacts-anchor)');
    if (contactsSection) {
      contactsSection.classList.remove('hidden');
      contactsSection.hidden = false;
      contactsSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const buildQrMatrix = (data: string): boolean[][] => {
    const size = 29;
    const grid: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
    const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

    const drawFinder = (r0: number, c0: number) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = r0 + r;
          const cc = c0 + c;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          reserved[rr][cc] = true;
          const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[rr][cc] = inBox && (border || center);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      grid[6][i] = i % 2 === 0;
      reserved[6][i] = true;
      grid[i][6] = i % 2 === 0;
      reserved[i][6] = true;
    }

    for (let r = 13; r <= 15; r++) {
      for (let c = 13; c <= 15; c++) {
        reserved[r][c] = true;
        grid[r][c] = r === 13 || r === 15 || c === 13 || c === 15 || (r === 14 && c === 14);
      }
    }

    const bytes = new TextEncoder().encode(data.slice(0, 260));
    const bits: number[] = [];
    for (const b of bytes) {
      for (let bit = 7; bit >= 0; bit--) {
        bits.push((b >> bit) & 1);
      }
    }
    if (bits.length === 0) bits.push(1, 0, 1, 0);

    let idx = 0;
    for (let r = size - 1; r >= 0; r--) {
      for (let c = size - 1; c >= 0; c--) {
        if (reserved[r][c]) continue;
        const bitVal = bits[idx % bits.length];
        const mask = ((r + c) % 2) === 0 ? 1 : 0;
        grid[r][c] = ((bitVal ^ mask) === 1);
        idx++;
      }
    }
    return grid;
  };

  const renderQrToCanvas = (canvas: HTMLCanvasElement, payload: string) => {
    const matrix = buildQrMatrix(payload);
    const n = matrix.length;
    const scale = 8;
    const quiet = 2;
    const total = (n + quiet * 2) * scale;
    canvas.width = total;
    canvas.height = total;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, total, total);
    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
  };

  const stopCameraScanner = () => {
    if (scanRafId !== null) {
      window.cancelAnimationFrame(scanRafId);
      scanRafId = null;
    }
    if (activeStream) {
      activeStream.getTracks().forEach((t) => t.stop());
      activeStream = null;
    }
  };

  const buildLinkPayload = (): string => {
    const pin = vault?.pin || 'SIN-PIN';
    const devId = vault?.deviceId || 'web-client';
    const nonce = Math.random().toString(36).slice(2, 10).toUpperCase();
    return JSON.stringify({
      app: 'pin-mls-link',
      v: 1,
      pin,
      deviceId: devId,
      nonce,
      ts: Date.now(),
    });
  };

  const processScannedQrValue = async (rawValue: string, statusEl: HTMLElement) => {
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    stopCameraScanner();
    statusEl.textContent = 'QR detectado. Sincronizando vinculación...';

    try {
      let parsedPin = '';
      try {
        const obj = JSON.parse(trimmed) as { pin?: string };
        if (obj?.pin) parsedPin = String(obj.pin).trim().toUpperCase();
      } catch {
        const match = trimmed.match(/[A-Z0-9]{4}-?[A-Z0-9]{4}/i);
        if (match) parsedPin = match[0].toUpperCase();
      }

      if (parsedPin) {
        const inviteInput = document.getElementById('input-invite-pin') as HTMLInputElement | null;
        if (inviteInput) {
          inviteInput.value = parsedPin;
          inviteInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }

      if (typeof syncNow === 'function') {
        await syncNow();
      }
      if (typeof renderAll === 'function') {
        renderAll();
      }
      statusEl.textContent = parsedPin
        ? `Vinculación iniciada con PIN ${parsedPin}. Sincronizado.`
        : 'QR leído y sincronización ejecutada.';
    } catch (err) {
      statusEl.textContent = `Error al sincronizar QR: ${(err as Error).message}`;
    }
  };

  const ensureQrModal = (): HTMLElement => {
    let modal = document.getElementById('pin-qr-link-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'pin-qr-link-modal';
    modal.className = 'pin-qr-modal-backdrop';
    modal.innerHTML = `
      <div class="pin-qr-modal-card" role="dialog" aria-modal="true" aria-label="Vincular dispositivo por QR">
        <div class="pin-qr-modal-head">
          <h3>Vincular dispositivo por QR</h3>
          <button type="button" class="pin-qr-close-btn" id="pin-qr-close-btn">✕ Cerrar</button>
        </div>
        <div class="pin-qr-tabs">
          <button type="button" class="pin-qr-tab-btn is-active" id="pin-qr-tab-show">Mostrar QR (Web)</button>
          <button type="button" class="pin-qr-tab-btn" id="pin-qr-tab-scan">Leer QR (Móvil)</button>
        </div>
        <div id="pin-qr-view-show" class="pin-qr-box">
          <canvas id="pin-qr-canvas" class="pin-qr-canvas"></canvas>
          <div id="pin-qr-payload" class="pin-qr-payload"></div>
          <button type="button" class="pin-qr-tab-btn is-active" id="pin-qr-copy-btn">Copiar código QR</button>
        </div>
        <div id="pin-qr-view-scan" class="pin-qr-box" style="display:none;">
          <video id="pin-qr-video" class="pin-qr-video" playsinline muted></video>
          <input type="text" id="pin-qr-manual-input" class="pin-qr-payload" placeholder="Pega o escribe el código QR si tu cámara no lee QR..." />
          <button type="button" class="pin-qr-tab-btn is-active" id="pin-qr-apply-manual-btn">Confirmar código</button>
        </div>
        <div id="pin-qr-status" class="pin-qr-status"></div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeBtn = modal.querySelector('#pin-qr-close-btn') as HTMLButtonElement;
    const tabShow = modal.querySelector('#pin-qr-tab-show') as HTMLButtonElement;
    const tabScan = modal.querySelector('#pin-qr-tab-scan') as HTMLButtonElement;
    const viewShow = modal.querySelector('#pin-qr-view-show') as HTMLElement;
    const viewScan = modal.querySelector('#pin-qr-view-scan') as HTMLElement;
    const canvas = modal.querySelector('#pin-qr-canvas') as HTMLCanvasElement;
    const payloadBox = modal.querySelector('#pin-qr-payload') as HTMLElement;
    const copyBtn = modal.querySelector('#pin-qr-copy-btn') as HTMLButtonElement;
    const video = modal.querySelector('#pin-qr-video') as HTMLVideoElement;
    const manualInput = modal.querySelector('#pin-qr-manual-input') as HTMLInputElement;
    const applyManualBtn = modal.querySelector('#pin-qr-apply-manual-btn') as HTMLButtonElement;
    const statusEl = modal.querySelector('#pin-qr-status') as HTMLElement;

    const closeModal = () => {
      stopCameraScanner();
      modal!.classList.remove('is-open');
    };

    const showQrMode = () => {
      stopCameraScanner();
      tabShow.classList.add('is-active');
      tabScan.classList.remove('is-active');
      viewShow.style.display = 'flex';
      viewScan.style.display = 'none';
      const payload = buildLinkPayload();
      payloadBox.textContent = payload;
      renderQrToCanvas(canvas, payload);
      statusEl.textContent = 'Escanea este QR desde el lector de tu dispositivo móvil.';
    };

    const startScanMode = async () => {
      tabScan.classList.add('is-active');
      tabShow.classList.remove('is-active');
      viewScan.style.display = 'flex';
      viewShow.style.display = 'none';
      statusEl.textContent = 'Abriendo cámara del móvil...';

      if (!navigator.mediaDevices?.getUserMedia) {
        statusEl.textContent = 'Cámara no disponible en este navegador. Puedes pegar el código abajo.';
        return;
      }

      try {
        activeStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        video.srcObject = activeStream;
        await video.play();

        const DetectorCtor = (window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => {
            detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
          };
        }).BarcodeDetector;

        if (!DetectorCtor) {
          statusEl.textContent = 'Cámara activa. Si no lee QR automáticamente, pega el código aquí abajo.';
          return;
        }

        const detector = new DetectorCtor({ formats: ['qr_code'] });
        statusEl.textContent = 'Apunta la cámara al código QR de la web...';

        const tick = async () => {
          if (!modal!.classList.contains('is-open') || !activeStream) return;
          try {
            const codes = await detector.detect(video);
            if (codes.length > 0 && codes[0].rawValue) {
              await processScannedQrValue(codes[0].rawValue, statusEl);
              return;
            }
          } catch {}
          scanRafId = window.requestAnimationFrame(() => { void tick(); });
        };
        scanRafId = window.requestAnimationFrame(() => { void tick(); });
      } catch (err) {
        statusEl.textContent = `No se pudo abrir la cámara: ${(err as Error).message}`;
      }
    };

    closeBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    tabShow.addEventListener('click', showQrMode);
    tabScan.addEventListener('click', () => { void startScanMode(); });
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard?.writeText(payloadBox.textContent || '');
        statusEl.textContent = 'Código QR copiado al portapapeles.';
      } catch {
        statusEl.textContent = 'Copia manualmente el texto mostrado.';
      }
    });
    applyManualBtn.addEventListener('click', () => {
      void processScannedQrValue(manualInput.value, statusEl);
    });

    (modal as unknown as { __openQrModal?: (mode?: 'show' | 'scan') => void }).__openQrModal = (mode = 'show') => {
      modal!.classList.add('is-open');
      if (mode === 'scan') {
        void startScanMode();
      } else {
        showQrMode();
      }
    };

    return modal;
  };

  const injectLinkOptionInSettings = () => {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>('dialog, aside, nav, div, section')).filter((el) => {
      if (el.id === 'pin-qr-link-modal') return false;
      const txt = (el.textContent || '').toLowerCase();
      const idClass = `${el.id} ${el.className}`.toLowerCase();
      const visible = el.offsetParent !== null || (el instanceof HTMLDialogElement && el.open);
      return visible && (
        idClass.includes('menu') ||
        idClass.includes('config') ||
        idClass.includes('settings') ||
        idClass.includes('drawer') ||
        (txt.includes('dispositivos') && txt.includes('respaldo'))
      );
    });

    for (const container of candidates) {
      if (container.querySelector('#pin-qr-link-btn')) continue;
      const btn = document.createElement('button');
      btn.id = 'pin-qr-link-btn';
      btn.type = 'button';
      btn.className = 'pin-qr-menu-item';
      btn.textContent = '📷 Vincular dispositivo (QR)';
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const modal = ensureQrModal() as unknown as { __openQrModal?: (mode?: 'show' | 'scan') => void };
        const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent) || window.innerWidth <= 768;
        modal.__openQrModal?.(isMobile ? 'scan' : 'show');
      });
      container.appendChild(btn);
      break;
    }
  };

  document.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const btn = target.closest('button, a') as HTMLElement | null;
    if (btn) {
      const label = (btn.textContent || '').replace(/s+/g, ' ').trim().toLowerCase();
      const idClass = `${btn.id} ${btn.className}`.toLowerCase();
      if (btn.id === 'btn-open-contacts-sidebar' || label.includes('contactos') || idClass.includes('contact')) {
        openContactsView();
      }
      if (label.includes('menú') || label.includes('menu') || label.includes('config') || label.includes('ajustes') || idClass.includes('menu') || idClass.includes('config')) {
        window.setTimeout(injectLinkOptionInSettings, 80);
      }
    }
  }, { passive: true });
})();

/* === MR GIL REAL CONTACTS POPOVER HOOK === */
(() => {
  const PIN_RE = /^[A-Z0-9-]{4,20}$/;
  const DELETED_KEY = 'pin_mls_deleted_contacts_v1';
  const LONG_PRESS_MS = 480;

  let pressTimer: number | null = null;
  let suppressClickUntil = 0;

  const getDeletedSet = (): Set<string> => {
    try {
      const rawDeleted = window.localStorage.getItem(DELETED_KEY);
      if (!rawDeleted) return new Set<string>();
      const parsed = JSON.parse(rawDeleted);
      if (!Array.isArray(parsed)) return new Set<string>();
      return new Set<string>(parsed.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean));
    } catch {
      return new Set<string>();
    }
  };

  const setDeletedPin = (pin: string, deleted: boolean) => {
    const cleanPin = pin.trim().toUpperCase();
    if (!cleanPin) return;
    const set = getDeletedSet();
    if (deleted) {
      set.add(cleanPin);
    } else {
      set.delete(cleanPin);
    }
    try {
      window.localStorage.setItem(DELETED_KEY, JSON.stringify(Array.from(set)));
    } catch {}
  };

  const persistVaultAndRender = async () => {
    try {
      if (vault) {
        await saveVault(vault);
      }
    } catch {}
    try {
      renderAll();
    } catch {}
  };

  const closeLongPressMenu = () => {
    const menu = document.getElementById('pin-contact-lp-menu');
    if (!menu) return;
    menu.classList.remove('is-open');
    menu.style.display = 'none';
    menu.removeAttribute('data-pin');
    menu.removeAttribute('data-alias');
  };

  const closeContactsPopover = () => {
    closeLongPressMenu();
    const pop = document.getElementById('pin-contacts-popover');
    if (!pop) return;
    pop.classList.remove('is-open');
    pop.style.display = 'none';
  };

  const getContactsList = async (): Promise<Array<{ pin: string; alias: string; groupId?: string }>> => {
    const items: Array<{ pin: string; alias: string; groupId?: string }> = [];
    const seen = new Map<string, number>();
    const deleted = getDeletedSet();

    let dbAliases: Record<string, string> = {};
    try {
      dbAliases = (await loadPinAliases()) || {};
    } catch {}

    const addOrUpdate = (rawPin: unknown, rawAlias: unknown, groupId?: string) => {
      const pin = String(rawPin ?? '').trim().toUpperCase();
      if (!PIN_RE.test(pin) || deleted.has(pin)) return;

      const candidateAlias = String(rawAlias ?? dbAliases[pin] ?? '').trim();
      const upperAlias = candidateAlias.toUpperCase();
      const cleanAlias =
        candidateAlias && !upperAlias.startsWith('_') && !upperAlias.includes('PREFS')
          ? candidateAlias
          : pin;

      const idx = seen.get(pin);
      if (idx !== undefined) {
        if (cleanAlias !== pin && items[idx].alias === items[idx].pin) {
          items[idx].alias = cleanAlias;
        }
        if (groupId && !items[idx].groupId) {
          items[idx].groupId = groupId;
        }
        return;
      }

      seen.set(pin, items.length);
      items.push({ pin, alias: cleanAlias, groupId });
    };

    try {
      if (vault && Array.isArray(vault.contacts)) {
        for (const c of vault.contacts) {
          addOrUpdate(c?.pin, c?.alias_local ?? dbAliases[String(c?.pin ?? '').trim().toUpperCase()]);
        }
      }
    } catch {}

    try {
      if (vault && vault.groups && typeof vault.groups === 'object') {
        for (const [gid, grp] of Object.entries(vault.groups)) {
          const p = String(grp?.peerPin ?? '').trim().toUpperCase();
          addOrUpdate(p, dbAliases[p], grp?.active !== false ? gid : undefined);
        }
      }
    } catch {}

    return items;
  };

  const openContactChat = (pin: string, groupId?: string) => {
    closeContactsPopover();

    if (groupId) {
      const card = document.querySelector<HTMLElement>(`#list-chats .list-card[data-group-id="${groupId}"]`);
      if (card) {
        card.click();
        return;
      }
    }

    const inviteInput = document.getElementById('input-invite-pin') as HTMLInputElement | null;
    if (inviteInput) {
      inviteInput.value = pin;
      inviteInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  const renderContactsList = async (pop: HTMLElement) => {
    const body = pop.querySelector('#pin-contacts-popover-body') as HTMLElement | null;
    if (!body) return;

    const contacts = await getContactsList();
    if (contacts.length === 0) {
      body.innerHTML = '<div class="pin-contact-empty-msg">No hay contactos guardados todavía. Usa "Invitar por PIN" para agregar uno.</div>';
      return;
    }

    body.innerHTML = contacts
      .map((c) => {
        const safeAlias = c.alias.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const safePin = c.pin.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `
          <div class="pin-contact-item-card" data-contact-pin="${safePin}" data-contact-alias="${safeAlias}">
            <div class="pin-contact-item-meta">
              <span class="pin-contact-item-name">${safeAlias}</span>
              <span class="pin-contact-item-pin">PIN: ${safePin}</span>
            </div>
            <button type="button" class="pin-contact-item-open" data-pin="${safePin}" data-gid="${c.groupId || ''}">Abrir chat</button>
          </div>
        `;
      })
      .join('');

    body.querySelectorAll<HTMLButtonElement>('.pin-contact-item-open').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        openContactChat(btn.dataset.pin || '', btn.dataset.gid || undefined);
      });
    });
  };

  const ensureContactsPopover = (): HTMLElement => {
    let pop = document.getElementById('pin-contacts-popover');
    if (pop) return pop;

    pop = document.createElement('div');
    pop.id = 'pin-contacts-popover';
    pop.className = 'pin-contacts-popover';
    pop.style.display = 'none';
    pop.innerHTML = `
      <div class="pin-contacts-popover-head">
        <strong>Contactos</strong>
        <button type="button" class="pin-contacts-popover-close" id="pin-contacts-popover-close">✕ Cerrar</button>
      </div>
      <div id="pin-contacts-popover-body"></div>
    `;
    document.body.appendChild(pop);

    pop.addEventListener('click', (ev) => {
      ev.stopPropagation();
    });

    const closeBtn = pop.querySelector('#pin-contacts-popover-close') as HTMLButtonElement | null;
    closeBtn?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      closeContactsPopover();
    });

    return pop;
  };

  const openContactsPopover = () => {
    const pop = ensureContactsPopover();
    pop.style.display = 'flex';
    pop.classList.add('is-open');
    void renderContactsList(pop);
  };

  const applyEditedAlias = async (pin: string, nextAlias: string) => {
    const cleanPin = pin.trim().toUpperCase();
    const cleanAlias = nextAlias.trim();
    if (!cleanPin || !cleanAlias) return;

    setDeletedPin(cleanPin, false);
    await setPinAlias(cleanPin, cleanAlias);

    if (vault) {
      if (!Array.isArray(vault.contacts)) {
        vault.contacts = [];
      }
      const existing = vault.contacts.find((c) => String(c.pin || '').trim().toUpperCase() === cleanPin);
      if (existing) {
        existing.alias_local = cleanAlias;
        existing.updated_at = Math.floor(Date.now() / 1000);
      } else {
        vault.contacts.push({
          pin: cleanPin,
          pk_root_b64: '',
          trust_state: 'tofu',
          alias_local: cleanAlias,
          updated_at: Math.floor(Date.now() / 1000),
        });
      }
    }

    await persistVaultAndRender();

    const pop = ensureContactsPopover();
    pop.style.display = 'flex';
    pop.classList.add('is-open');
    await renderContactsList(pop);
  };

  const applyDeleteContact = async (pin: string) => {
    const cleanPin = pin.trim().toUpperCase();
    if (!cleanPin) return;

    setDeletedPin(cleanPin, true);
    await applySyncedPinAliases({}, [cleanPin]);

    if (vault && Array.isArray(vault.contacts)) {
      vault.contacts = vault.contacts.filter((c) => String(c.pin || '').trim().toUpperCase() !== cleanPin);
    }

    await persistVaultAndRender();

    const pop = ensureContactsPopover();
    pop.style.display = 'flex';
    pop.classList.add('is-open');
    await renderContactsList(pop);
  };

  const ensureLongPressMenu = (): HTMLElement => {
    let menu = document.getElementById('pin-contact-lp-menu');
    if (menu) return menu;

    menu = document.createElement('div');
    menu.id = 'pin-contact-lp-menu';
    menu.className = 'pin-contact-lp-menu';
    menu.style.display = 'none';
    menu.innerHTML = `
      <button type="button" class="pin-contact-lp-btn" id="pin-contact-lp-edit">✏️ Editar Alias</button>
      <button type="button" class="pin-contact-lp-btn is-danger" id="pin-contact-lp-delete">🗑️ Eliminar contacto</button>
    `;
    document.body.appendChild(menu);

    menu.addEventListener('click', (ev) => {
      ev.stopPropagation();
    });

    menu.querySelector('#pin-contact-lp-edit')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      suppressClickUntil = Date.now() + 600;
      const pin = menu!.getAttribute('data-pin') || '';
      const alias = menu!.getAttribute('data-alias') || '';
      closeLongPressMenu();
      const entered = window.prompt(`Nuevo alias para ${pin}:`, alias || pin);
      if (entered !== null && entered.trim()) {
        void applyEditedAlias(pin, entered.trim());
      }
    });

    menu.querySelector('#pin-contact-lp-delete')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      suppressClickUntil = Date.now() + 600;
      const pin = menu!.getAttribute('data-pin') || '';
      const alias = menu!.getAttribute('data-alias') || '';
      closeLongPressMenu();
      const confirmed = window.confirm(`¿Eliminar definitivamente el contacto "${alias || pin}" (${pin})?`);
      if (confirmed) {
        void applyDeleteContact(pin);
      }
    });

    return menu;
  };

  const openLongPressMenuAt = (nameEl: HTMLElement, clientX?: number, clientY?: number) => {
    const card = nameEl.closest('.pin-contact-item-card') as HTMLElement | null;
    const pin = (card?.getAttribute('data-contact-pin') || '').trim().toUpperCase();
    const alias = (card?.getAttribute('data-contact-alias') || nameEl.textContent || pin).trim();
    if (!pin) return;

    const menu = ensureLongPressMenu();
    menu.setAttribute('data-pin', pin);
    menu.setAttribute('data-alias', alias);

    const rect = nameEl.getBoundingClientRect();
    const x = typeof clientX === 'number' && clientX > 0 ? clientX : rect.left;
    const y = typeof clientY === 'number' && clientY > 0 ? clientY : rect.bottom + 6;

    menu.style.display = 'flex';
    menu.classList.add('is-open');

    const menuWidth = menu.offsetWidth || 180;
    const menuHeight = menu.offsetHeight || 86;
    const clampedX = Math.max(10, Math.min(x, window.innerWidth - menuWidth - 10));
    const clampedY = Math.max(10, Math.min(y, window.innerHeight - menuHeight - 10));

    menu.style.left = `${clampedX}px`;
    menu.style.top = `${clampedY}px`;
    suppressClickUntil = Date.now() + 550;
  };

  const clearPressTimer = () => {
    if (pressTimer !== null) {
      window.clearTimeout(pressTimer);
      pressTimer = null;
    }
  };

  document.addEventListener('pointerdown', (ev) => {
    const target = ev.target as HTMLElement | null;
    const nameEl = target?.closest('#pin-contacts-popover .pin-contact-item-name') as HTMLElement | null;
    if (!nameEl) return;

    clearPressTimer();
    const px = ev.clientX;
    const py = ev.clientY;
    pressTimer = window.setTimeout(() => {
      pressTimer = null;
      openLongPressMenuAt(nameEl, px, py);
    }, LONG_PRESS_MS);
  }, true);

  document.addEventListener('pointerup', clearPressTimer, true);
  document.addEventListener('pointercancel', clearPressTimer, true);
  document.addEventListener('pointermove', clearPressTimer, true);

  document.addEventListener('contextmenu', (ev) => {
    const target = ev.target as HTMLElement | null;
    const nameEl = target?.closest('#pin-contacts-popover .pin-contact-item-name') as HTMLElement | null;
    if (!nameEl) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    clearPressTimer();
    openLongPressMenuAt(nameEl, ev.clientX, ev.clientY);
  }, true);

  document.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    if (Date.now() < suppressClickUntil) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      return;
    }

    const menu = document.getElementById('pin-contact-lp-menu');
    if (menu && menu.classList.contains('is-open')) {
      if (menu.contains(target)) {
        return;
      }
      closeLongPressMenu();
      ev.stopPropagation();
      return;
    }

    const pop = document.getElementById('pin-contacts-popover');
    if (pop && pop.classList.contains('is-open') && pop.contains(target)) {
      return;
    }

    const btn = target.closest('button, a, [role="button"]') as HTMLElement | null;
    if (btn) {
      const inviteInput = document.getElementById('input-invite-pin') as HTMLInputElement | null;
      if (/invitar/i.test((btn.textContent || '').trim()) && inviteInput?.value) {
        setDeletedPin(inviteInput.value.trim().toUpperCase(), false);
      }

      const idLower = (btn.id || '').toLowerCase();
      const textLower = (btn.textContent || '').replace(/s+/g, ' ').trim().toLowerCase();
      if (
        btn.id === 'btn-open-contacts-sidebar' ||
        idLower.includes('contact') ||
        textLower === 'contactos' ||
        textLower.endsWith(' contactos')
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        if (pop && pop.classList.contains('is-open')) {
          closeContactsPopover();
        } else {
          openContactsPopover();
        }
        return;
      }
    }

    if (pop && pop.classList.contains('is-open')) {
      closeContactsPopover();
    }
  }, true);
})();

/* === MR GIL AUTH TOKEN 429 COOLDOWN GUARD === */
(() => {
  const COOLDOWN_MS = 15000;
  let rateLimitedUntil = 0;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input?.url || '';

    const isAuthTokenReq = urlStr.includes('/v1/auth/token');
    const now = Date.now();

    if (isAuthTokenReq && now < rateLimitedUntil) {
      const waitSec = Math.max(1, Math.ceil((rateLimitedUntil - now) / 1000));
      return new Response(
        JSON.stringify({ error: 'AUTH_TOKEN_RATE_LIMITED', retryAfterSec: waitSec }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const res = await originalFetch(input, init);
    if (isAuthTokenReq && res.status === 429) {
      rateLimitedUntil = Date.now() + COOLDOWN_MS;
    }
    return res;
  };
})();

/* === MR GIL LINKQR BUTTON PC-QR / MOBILE-SCAN HOOK === */
(() => {
  let activeQrStream: MediaStream | null = null;
  let activeScanRaf: number | null = null;
  let scanHandlingInFlight = false;
  let lastHandledCode = '';
  let lastHandledAt = 0;

  const stopQrCamera = () => {
    if (activeScanRaf !== null) {
      window.cancelAnimationFrame(activeScanRaf);
      activeScanRaf = null;
    }
    if (activeQrStream) {
      activeQrStream.getTracks().forEach((t) => t.stop());
      activeQrStream = null;
    }
  };

  const showAutoQrNotification = (title: string, message: string, isError: boolean) => {
    let toast = document.getElementById('pin-qr-auto-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'pin-qr-auto-toast';
      toast.style.cssText = [
        'position:fixed',
        'top:16px',
        'left:50%',
        'transform:translateX(-50%)',
        'z-index:999999',
        'max-width:92vw',
        'width:360px',
        'padding:12px 16px',
        'border-radius:12px',
        'color:#ffffff',
        'font-family:system-ui,-apple-system,sans-serif',
        'font-size:14px',
        'line-height:1.35',
        'box-shadow:0 10px 30px rgba(0,0,0,0.45)',
        'transition:opacity 0.25s ease',
      ].join(';');
      document.body.appendChild(toast);
    }

    toast.style.background = isError ? '#b91c1c' : '#15803d';
    toast.style.border = isError ? '1px solid #f87171' : '1px solid #4ade80';
    toast.style.opacity = '1';
    toast.style.display = 'block';
    toast.innerHTML = `<strong>${title}</strong><div style="margin-top:4px;opacity:0.95;">${message}</div>`;

    window.clearTimeout((toast as unknown as { __hideTimer?: number }).__hideTimer);
    (toast as unknown as { __hideTimer?: number }).__hideTimer = window.setTimeout(() => {
      if (toast) {
        toast.style.opacity = '0';
        window.setTimeout(() => {
          if (toast) toast.style.display = 'none';
        }, 260);
      }
    }, 4500);

    try {
      if (typeof navigator.vibrate === 'function') {
        navigator.vibrate(isError ? [120, 60, 120] : [80]);
      }
    } catch {}

    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(title, { body: message });
      }
    } catch {}
  };

  // 1. PC: Inyectar QR real del pinapp://v1/link?... dentro del modal nativo #link-wait-dialog
  let lastRenderedLinkUri = '';
  const syncNativeLinkWaitQr = () => {
    const dlg = document.getElementById('link-wait-dialog') as HTMLDialogElement | null;
    const out = document.getElementById('link-qr-output') as HTMLTextAreaElement | null;
    if (!dlg || !out || !dlg.open) return;

    let wrap = document.getElementById('pin-native-link-qr-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'pin-native-link-qr-wrap';
      wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:8px;margin:10px 0 12px;padding:12px;background:#ffffff;border-radius:12px;';
      const canvas = document.createElement('canvas');
      canvas.id = 'pin-native-link-qr-canvas';
      canvas.style.cssText = 'display:block;max-width:100%;height:auto;';
      wrap.appendChild(canvas);
      out.parentElement?.insertBefore(wrap, out);
    }

    const uri = (out.value || '').trim();
    if (!uri.startsWith('pinapp://v1/link?')) return;
    if (uri === lastRenderedLinkUri) return;
    lastRenderedLinkUri = uri;

    const canvas = document.getElementById('pin-native-link-qr-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      void QRCode.toCanvas(canvas, uri, {
        width: 240,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#ffffff' },
      });
    }
  };

  document.getElementById('btn-onboarding-link')?.addEventListener('click', () => {
    lastRenderedLinkUri = '';
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts++;
      syncNativeLinkWaitQr();
      if (lastRenderedLinkUri || attempts > 30) {
        window.clearInterval(timer);
      }
    }, 200);
  });

  // 2. MOVIL: Escanear QR real y pasarlo al flujo nativo de #devices-dialog
  const handoffScannedUriToDevicesDialog = (uri: string, modal?: HTMLElement | null) => {
    stopQrCamera();
    if (modal) {
      modal.classList.remove('is-open');
      modal.style.display = 'none';
    }

    const autoVault = (window as unknown as {
      __pinAutoLinkVault?: {
        hasSaved: () => Promise<boolean>;
        confirmAndAuthorize: (targetUri: string) => Promise<void>;
      };
    }).__pinAutoLinkVault;

    void (async () => {
      try {
        if (autoVault && (await autoVault.hasSaved())) {
          await autoVault.confirmAndAuthorize(uri);
          return;
        }
      } catch {
        // Si falla la lectura automatica, continuar con el flujo asistido de primera vez
      }

      const openDevicesBtn = document.getElementById('btn-open-devices') as HTMLButtonElement | null;
      if (openDevicesBtn) {
        openDevicesBtn.click();
      } else {
        const dlg = document.getElementById('devices-dialog') as HTMLDialogElement | null;
        if (dlg && !dlg.open) dlg.showModal();
      }

      window.setTimeout(() => {
        const uriInput = document.getElementById('input-link-qr-uri') as HTMLTextAreaElement | null;
        const mnemonicInput = document.getElementById('devices-mnemonic') as HTMLTextAreaElement | null;
        const authBtn = document.getElementById('btn-authorize-link') as HTMLButtonElement | null;

        if (uriInput) {
          uriInput.value = uri;
          uriInput.dispatchEvent(new Event('input', { bubbles: true }));
        }

        const words = (mnemonicInput?.value || '').trim().split(/\s+/).filter(Boolean);
        if (words.length === 12 && authBtn && !authBtn.disabled) {
          showAutoQrNotification('Autorizando PC...', 'QR v\u00e1lido detectado. Iniciando vinculaci\u00f3n E2EE...', false);
          authBtn.click();
        } else {
          mnemonicInput?.focus();
          showAutoQrNotification(
            'Activar vinculaci\u00f3n autom\u00e1tica',
            'Primera y \u00faltima vez: ingresa tus 12 palabras y pulsa "Autorizar y vincular". Quedar\u00e1n selladas en este equipo para futuros QR.',
            false
          );
        }
      }, 150);
    })();
  };

  const onQrReadSuccess = (rawCode: string, statusEl: HTMLElement | null, modal?: HTMLElement | null) => {
    const clean = rawCode.trim();
    if (!clean || scanHandlingInFlight) return;
    const now = Date.now();
    if (clean === lastHandledCode && now - lastHandledAt < 3000) return;

    lastHandledCode = clean;
    lastHandledAt = now;

    if (!clean.startsWith('pinapp://v1/link?')) {
      const preview = clean.length > 48 ? clean.slice(0, 48) + '...' : clean;
      const errMsg = `El QR escaneado no es compatible con PIN-MLS (leído: "${preview}").`;
      if (statusEl) statusEl.textContent = errMsg;
      showAutoQrNotification('QR no compatible', errMsg, true);
      return;
    }

    scanHandlingInFlight = true;
    try {
      if (statusEl) statusEl.textContent = 'QR LinkQr válido detectado. Abriendo autorización...';
      handoffScannedUriToDevicesDialog(clean, modal);
    } finally {
      scanHandlingInFlight = false;
    }
  };

  const startCameraAndDecodeLoop = async (modal: HTMLElement, statusEl: HTMLElement | null) => {
    const video = modal.querySelector('#pin-qr-video') as HTMLVideoElement | null;
    if (!video || !navigator.mediaDevices?.getUserMedia) {
      if (statusEl) statusEl.textContent = 'Cámara no disponible. Pega el código pinapp://v1/link?... abajo.';
      return;
    }

    if (statusEl) statusEl.textContent = 'Abriendo cámara...';

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      activeQrStream = stream;
      video.srcObject = stream;
      await video.play();

      const workCanvas = document.createElement('canvas');
      const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

      const DetectorCtor = (window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: HTMLCanvasElement | HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      }).BarcodeDetector;
      const nativeDetector = DetectorCtor ? new DetectorCtor({ formats: ['qr_code'] }) : null;

      if (statusEl) {
        statusEl.textContent = 'Lector QR activo: apunta al código QR que muestra tu PC.';
      }

      const tick = async () => {
        if (!modal.classList.contains('is-open') || !activeQrStream || scanHandlingInFlight) return;

        try {
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0 && workCtx) {
            const w = Math.min(640, video.videoWidth);
            const h = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * w));
            workCanvas.width = w;
            workCanvas.height = h;
            workCtx.drawImage(video, 0, 0, w, h);

            const imgData = workCtx.getImageData(0, 0, w, h);
            const qrResult = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (qrResult && qrResult.data) {
              onQrReadSuccess(qrResult.data, statusEl, modal);
              if (!activeQrStream) return;
            }

            if (nativeDetector && activeQrStream) {
              const codes = await nativeDetector.detect(workCanvas);
              const found = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.trim().length > 0);
              if (found?.rawValue) {
                onQrReadSuccess(found.rawValue, statusEl, modal);
                if (!activeQrStream) return;
              }
            }
          }
        } catch {}

        activeScanRaf = window.requestAnimationFrame(() => {
          void tick();
        });
      };

      activeScanRaf = window.requestAnimationFrame(() => {
        void tick();
      });
    } catch {
      if (statusEl) {
        statusEl.textContent = 'Permite el acceso a la cámara o pega el código pinapp://v1/link?... abajo.';
      }
    }
  };

  const getOrCreateQrScannerModal = (): HTMLElement => {
    let modal = document.getElementById('pin-qr-link-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'pin-qr-link-modal';
      modal.className = 'pin-qr-modal-backdrop';
      modal.innerHTML = `
        <div class="pin-qr-modal-card" role="dialog" aria-modal="true" aria-label="Vincular PC por QR">
          <div class="pin-qr-modal-head">
            <h3 id="pin-qr-modal-title">Vincular PC (Escanear QR)</h3>
            <button type="button" class="pin-qr-close-btn" id="pin-qr-close-btn">✕ Cerrar</button>
          </div>
          <div id="pin-qr-view-scan" class="pin-qr-box" style="display:flex;">
            <video id="pin-qr-video" class="pin-qr-video" playsinline muted></video>
            <input type="text" id="pin-qr-manual-input" class="pin-qr-payload" placeholder="O pega aquí pinapp://v1/link?..." />
            <button type="button" class="pin-qr-tab-btn is-active" id="pin-qr-apply-manual-btn">Autorizar código</button>
          </div>
          <div id="pin-qr-status" class="pin-qr-status"></div>
        </div>
      `;
      document.body.appendChild(modal);

      const closeModal = () => {
        stopQrCamera();
        modal!.classList.remove('is-open');
        modal!.style.display = 'none';
      };

      modal.querySelector('#pin-qr-close-btn')?.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        closeModal();
      });

      modal.addEventListener('click', (ev) => {
        if (ev.target === modal) {
          closeModal();
        }
      });

      const manualInput = modal.querySelector('#pin-qr-manual-input') as HTMLInputElement | null;
      modal.querySelector('#pin-qr-apply-manual-btn')?.addEventListener('click', () => {
        const st = modal!.querySelector('#pin-qr-status') as HTMLElement | null;
        onQrReadSuccess(manualInput?.value || '', st, modal);
      });
    }
    return modal;
  };

  (window as unknown as { __pinOpenQrScanner?: () => void }).__pinOpenQrScanner = () => {
    stopQrCamera();
    scanHandlingInFlight = false;
    const modal = getOrCreateQrScannerModal();
    const statusEl = modal.querySelector('#pin-qr-status') as HTMLElement | null;
    modal.style.display = 'flex';
    modal.classList.add('is-open');
    void startCameraAndDecodeLoop(modal, statusEl);
  };
})();

/* === MR GIL PERSISTENT VINCULAR PC MENU BUTTON === */
(() => {
  const triggerScanner = () => {
    const openScanner = (window as unknown as { __pinOpenQrScanner?: () => void }).__pinOpenQrScanner;
    if (typeof openScanner === 'function') {
      openScanner();
      return;
    }
    const m = document.getElementById('pin-qr-link-modal');
    if (m) {
      m.style.display = 'flex';
      m.classList.add('is-open');
    }
    (document.getElementById('pin-qr-tab-scan') as HTMLButtonElement | null)?.click();
  };

  const buildMenuLinkButton = (className?: string): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.id = 'pin-menu-link-pc-btn';
    btn.type = 'button';
    btn.className = className || 'btn-secondary';
        btn.textContent = '📷 Vincular PC';
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      triggerScanner();
    });
    return btn;
  };

  const ensureVincularPcButtonVisible = () => {
    ['btn-sync-now', 'btn-open-devices', 'btn-open-cloud-vault', 'btn-open-safe', 'btn-logout-session', 'btn-wipe-vault'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && !el.closest('#pin-settings-modal-overlay')) {
        el.style.setProperty('display', 'none', 'important');
      }
    });
    // Asegurar que NO aparezca dentro del modal de configuracion
    const settingsOverlay = document.getElementById('pin-settings-modal-overlay');
    if (settingsOverlay) {
      settingsOverlay.querySelectorAll('#pin-menu-link-pc-btn').forEach((el) => el.remove());
    }

    // Mantener unicamente en el menu exterior (cajon / barra)
    const visibleContainers = Array.from(document.querySelectorAll<HTMLElement>('aside, nav, dialog[open], div')).filter((el) => {
      if (
        el.id === 'pin-qr-link-modal' ||
        el.id === 'pin-contacts-popover' ||
        el.id === 'pin-contact-lp-menu' ||
        el.id === 'pin-settings-modal-overlay' ||
        el.closest('#pin-settings-modal-overlay')
      ) {
        return false;
      }
      if (el.hidden || el.classList.contains('hidden')) return false;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 60 || r.height < 60) return false;
      const txt = (el.textContent || '').toLowerCase();
      return (
        txt.includes('dispositivos') &&
        (txt.includes('apariencia') || txt.includes('nube') || txt.includes('respaldo') || txt.includes('cerrar'))
      );
    });

    visibleContainers.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });

    const targetMenu = visibleContainers[0];
    if (targetMenu && !targetMenu.querySelector('#pin-menu-link-pc-btn')) {
      const devBtn = targetMenu.querySelector('#btn-open-devices') as HTMLElement | null;
      const host = devBtn?.parentElement || targetMenu;
      const btn = buildMenuLinkButton(devBtn?.className);
      if (devBtn && devBtn.parentElement === host) {
        host.insertBefore(btn, devBtn.nextSibling);
      } else {
        host.appendChild(btn);
      }
    }
  };

  document.addEventListener('click', (ev) => {
    const el = (ev.target as HTMLElement | null)?.closest('button, a, [role="button"]') as HTMLElement | null;
    if (!el) return;
    const label = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const idCls = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`.toLowerCase();
    if (
      el.id === 'btn-open-settings' ||
      label.includes('menú') ||
      label.includes('menu') ||
      label.includes('ajustes') ||
      label.includes('config') ||
      idCls.includes('menu') ||
      idCls.includes('settings')
    ) {
      ensureVincularPcButtonVisible();
      window.setTimeout(ensureVincularPcButtonVisible, 60);
      window.setTimeout(ensureVincularPcButtonVisible, 220);
    }
  }, true);
})();

/* === MR GIL MNEMONIC 6-DIGIT PIN VAULT (AES-GCM + INDEXEDDB) === */
(() => {
  const DB_NAME = 'pin_mls_mnemonic_lock_db';
  const STORE_NAME = 'secrets';
  const RECORD_KEY = 'mnemonic_v1';
  const PBKDF2_ITERATIONS = 210000;

  interface EncryptedMnemonicRecord {
    v: 1;
    saltB64: string;
    ivB64: string;
    ctB64: string;
    updatedAt: number;
  }

  const toB64 = (bytes: Uint8Array): string => {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };

  const fromB64 = (b64: string): Uint8Array => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  const openLockDb = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB'));
    });

  const idbGet = async (): Promise<EncryptedMnemonicRecord | null> => {
    const db = await openLockDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => resolve((req.result as EncryptedMnemonicRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Error leyendo IndexedDB'));
      tx.oncomplete = () => db.close();
    });
  };

  const idbPut = async (record: EncryptedMnemonicRecord): Promise<void> => {
    const db = await openLockDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Error guardando en IndexedDB'));
      };
    });
  };

  const idbDelete = async (): Promise<void> => {
    const db = await openLockDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Error eliminando de IndexedDB'));
      };
    });
  };

  const deriveAesKey = async (pin6: string, salt: Uint8Array): Promise<CryptoKey> => {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(pin6),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt as BufferSource,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  };

  const encryptAndSaveMnemonic = async (phrase: string, pin6: string): Promise<void> => {
    const cleanPhrase = phrase.trim().replace(/s+/g, ' ');
    if (cleanPhrase.split(' ').length !== 12) {
      throw new Error('Debes ingresar exactamente 12 palabras.');
    }
    if (!/^d{6}$/.test(pin6)) {
      throw new Error('El PIN debe tener exactamente 6 dígitos numéricos.');
    }

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(pin6, salt);
    const ctBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      new TextEncoder().encode(cleanPhrase)
    );

    await idbPut({
      v: 1,
      saltB64: toB64(salt),
      ivB64: toB64(iv),
      ctB64: toB64(new Uint8Array(ctBuf)),
      updatedAt: Date.now(),
    });
  };

  const decryptSavedMnemonic = async (pin6: string): Promise<string> => {
    if (!/^d{6}$/.test(pin6)) {
      throw new Error('Ingresa un PIN de 6 dígitos.');
    }
    const rec = await idbGet();
    if (!rec) {
      throw new Error('No hay una frase protegida guardada.');
    }
    const salt = fromB64(rec.saltB64);
    const iv = fromB64(rec.ivB64);
    const ct = fromB64(rec.ctB64);
    const key = await deriveAesKey(pin6, salt);

    try {
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        key,
        ct as BufferSource
      );
      return new TextDecoder().decode(plainBuf);
    } catch {
      throw new Error('PIN incorrecto.');
    }
  };

  const openPinPromptModal = (opts: {
    title: string;
    subtitle: string;
    confirmPin?: boolean;
    onSubmit: (pin6: string) => Promise<void>;
  }): void => {
    document.getElementById('pin-6digit-modal')?.remove();

    const dlg = document.createElement('dialog');
    dlg.id = 'pin-6digit-modal';
    dlg.style.cssText =
      'padding:0;border:0;background:transparent;max-width:340px;width:calc(100% - 32px);overflow:visible;';

    dlg.innerHTML = `
      <div style="width:100%;box-sizing:border-box;background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:16px;padding:18px;box-shadow:0 18px 40px rgba(0,0,0,0.65);font-family:system-ui,-apple-system,sans-serif;">
        <h3 style="margin:0 0 6px;font-size:16px;">${opts.title}</h3>
        <p style="margin:0 0 12px;font-size:13px;color:#94a3b8;line-height:1.4;">${opts.subtitle}</p>
        <input id="pin-6d-input-1" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="PIN de 6 dígitos"
          style="width:100%;box-sizing:border-box;padding:11px 12px;border-radius:10px;border:1px solid #475569;background:#1e293b;color:#fff;font-size:18px;letter-spacing:6px;text-align:center;" />
        ${
          opts.confirmPin
            ? `<input id="pin-6d-input-2" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Confirmar PIN"
                style="width:100%;box-sizing:border-box;margin-top:8px;padding:11px 12px;border-radius:10px;border:1px solid #475569;background:#1e293b;color:#fff;font-size:18px;letter-spacing:6px;text-align:center;" />`
            : ''
        }
        <p id="pin-6d-error" style="min-height:18px;margin:8px 0 0;font-size:12px;color:#f87171;"></p>
        <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end;">
          <button id="pin-6d-cancel" type="button" style="padding:9px 14px;border-radius:10px;border:1px solid #475569;background:transparent;color:#cbd5e1;cursor:pointer;">Cancelar</button>
          <button id="pin-6d-ok" type="button" style="padding:9px 16px;border-radius:10px;border:0;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;">Confirmar</button>
        </div>
      </div>
    `;

    document.body.appendChild(dlg);
    if (typeof dlg.showModal === 'function') {
      dlg.showModal();
    } else {
      dlg.setAttribute('open', 'true');
    }

    const inp1 = dlg.querySelector('#pin-6d-input-1') as HTMLInputElement;
    const inp2 = dlg.querySelector('#pin-6d-input-2') as HTMLInputElement | null;
    const errEl = dlg.querySelector('#pin-6d-error') as HTMLParagraphElement;
    const okBtn = dlg.querySelector('#pin-6d-ok') as HTMLButtonElement;
    const cancelBtn = dlg.querySelector('#pin-6d-cancel') as HTMLButtonElement;

    const sanitizeDigits = (el: HTMLInputElement) => {
      el.value = el.value.replace(/\D/g, '').slice(0, 6);
    };
    inp1.addEventListener('input', () => sanitizeDigits(inp1));
    inp2?.addEventListener('input', () => sanitizeDigits(inp2));

    const close = () => {
      if (dlg.open) dlg.close();
      dlg.remove();
    };
    cancelBtn.addEventListener('click', close);
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      close();
    });

    const submit = async () => {
      const p1 = inp1.value.trim();
      if (!/^\d{6}$/.test(p1)) {
        errEl.textContent = 'El PIN debe tener 6 dígitos.';
        inp1.focus();
        return;
      }
      if (opts.confirmPin && inp2 && p1 !== inp2.value.trim()) {
        errEl.textContent = 'Los PIN no coinciden.';
        inp2.focus();
        return;
      }

      okBtn.disabled = true;
      errEl.textContent = 'Cifrando y guardando...';
      try {
        await opts.onSubmit(p1);
        close();
      } catch (e) {
        errEl.textContent = (e as Error).message || 'Error verificando PIN.';
        okBtn.disabled = false;
        inp1.select();
      }
    };

    okBtn.addEventListener('click', () => { void submit(); });
    inp1.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (inp2) inp2.focus();
        else void submit();
      }
    });
    inp2?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void submit();
      }
    });

    window.setTimeout(() => inp1.focus(), 40);
  };

  const renderDevicesPinBar = async () => {
    const mnemonicEl = document.getElementById('devices-mnemonic') as HTMLTextAreaElement | null;
    if (!mnemonicEl || !mnemonicEl.parentElement) return;

    let bar = document.getElementById('pin-mnemonic-lock-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'pin-mnemonic-lock-bar';
      bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 12px;';
      mnemonicEl.parentElement.insertBefore(bar, mnemonicEl.nextSibling);
    }

    const hasSaved = Boolean(await idbGet());
    bar.innerHTML = '';

    if (!hasSaved) {
      const btnSave = document.createElement('button');
      btnSave.type = 'button';
      btnSave.className = 'btn-secondary btn-sm';
      btnSave.textContent = '🔒 Guardar 12 palabras con PIN de 6 dígitos';
      btnSave.addEventListener('click', () => {
        const phrase = (mnemonicEl.value || '').trim().replace(/s+/g, ' ');
        if (phrase.split(' ').length !== 12) {
          const st = document.getElementById('devices-status');
          if (st) st.textContent = 'Escribe primero tus 12 palabras arriba para cifrarlas con PIN.';
          window.alert('Escribe primero tus 12 palabras en el campo superior antes de crear el PIN de 6 dígitos.');
          mnemonicEl.focus();
          return;
        }
        openPinPromptModal({
          title: 'Crear PIN de 6 dígitos',
          subtitle: 'Tus 12 palabras se cifrarán con AES-GCM en este navegador.',
          confirmPin: true,
          onSubmit: async (pin6) => {
            await encryptAndSaveMnemonic(phrase, pin6);
            const st = document.getElementById('devices-status');
            if (st) st.textContent = '12 palabras cifradas y guardadas con PIN de 6 dígitos.';
            await renderDevicesPinBar();
          },
        });
      });
      bar.appendChild(btnSave);
    } else {
      const btnUnlock = document.createElement('button');
      btnUnlock.type = 'button';
      btnUnlock.className = 'btn-secondary btn-sm';
      btnUnlock.textContent = '🔓 Desbloquear 12 palabras con PIN';
      btnUnlock.addEventListener('click', () => {
        openPinPromptModal({
          title: 'Desbloquear con PIN',
          subtitle: 'Ingresa tu PIN de 6 dígitos para cargar las 12 palabras.',
          onSubmit: async (pin6) => {
            const phrase = await decryptSavedMnemonic(pin6);
            mnemonicEl.value = phrase;
            mnemonicEl.dispatchEvent(new Event('input', { bubbles: true }));
          },
        });
      });

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'btn-ghost btn-sm';
      btnDelete.textContent = '🗑️ Borrar PIN';
      btnDelete.addEventListener('click', async () => {
        await idbDelete();
        const st = document.getElementById('devices-status');
        if (st) st.textContent = 'PIN eliminado de IndexedDB.';
        await renderDevicesPinBar();
      });

      bar.appendChild(btnUnlock);
      bar.appendChild(btnDelete);
    }
  };

  // Refrescar la barra cada vez que se abra el modal de dispositivos
  document.getElementById('btn-open-devices')?.addEventListener('click', () => {
    window.setTimeout(() => { void renderDevicesPinBar(); }, 60);
  });

  const promptUnlockAndAuthorize = async (uri: string): Promise<void> => {
    await renderDevicesPinBar();
    openPinPromptModal({
      title: 'Autorizar PC con PIN',
      subtitle: 'QR LinkQr reconocido. Ingresa tu PIN de 6 dígitos para firmar y vincular.',
      onSubmit: async (pin6) => {
        const phrase = await decryptSavedMnemonic(pin6);
        const mnemonicEl = document.getElementById('devices-mnemonic') as HTMLTextAreaElement | null;
        const uriEl = document.getElementById('input-link-qr-uri') as HTMLTextAreaElement | null;
        const authBtn = document.getElementById('btn-authorize-link') as HTMLButtonElement | null;

        if (uriEl) {
          uriEl.value = uri;
          uriEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (mnemonicEl) {
          mnemonicEl.value = phrase;
          mnemonicEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (authBtn && !authBtn.disabled) {
          authBtn.click();
        }
      },
    });
  };

  (window as unknown as {
    __pinMnemonicLock?: {
      hasSaved: () => Promise<boolean>;
      promptUnlockAndAuthorize: (uri: string) => Promise<void>;
    };
  }).__pinMnemonicLock = {
    hasSaved: async () => Boolean(await idbGet()),
    promptUnlockAndAuthorize,
  };
})();

/* === PIN_AUTO_LINK_VAULT_START === */
(() => {
  const DB_NAME = 'pin_mls_autolink_key_db';
  const DB_VERSION = 1;
  const KEY_STORE = 'keys';
  const BLOB_STORE = 'blobs';

  const normalize12Words = (rawText: string): string | null => {
    const words = rawText.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 12 ? words.join(' ') : null;
  };

  const openDb = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KEY_STORE)) db.createObjectStore(KEY_STORE);
        if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('No se pudo abrir IndexedDB'));
    });

  const idbRead = async <T>(storeName: string, key: string): Promise<T | null> => {
    const db = await openDb();
    try {
      return await new Promise<T | null>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  };

  const idbWrite = async (storeName: string, key: string, value: unknown): Promise<void> => {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  };

  const clearAutoLinkVault = async (): Promise<void> => {
    try {
      const db = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([KEY_STORE, BLOB_STORE], 'readwrite');
          tx.objectStore(KEY_STORE).clear();
          tx.objectStore(BLOB_STORE).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    } catch {
      // Ignorar si la base no existia
    }
  };

  const getOrCreateMasterKey = async (): Promise<CryptoKey> => {
    const existing = await idbRead<CryptoKey>(KEY_STORE, 'master');
    if (existing) return existing;
    const key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    await idbWrite(KEY_STORE, 'master', key);
    return key;
  };

  const savePhrase = async (rawPhrase: string): Promise<boolean> => {
    const clean = normalize12Words(rawPhrase);
    if (!clean || !crypto?.subtle) return false;
    const key = await getOrCreateMasterKey();
    const iv = new Uint8Array(new ArrayBuffer(12));
    crypto.getRandomValues(iv);
    const plainBytes = new Uint8Array(new TextEncoder().encode(clean));
    const ctBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
    await idbWrite(BLOB_STORE, 'mnemonic', {
      iv: Array.from(iv),
      ct: Array.from(new Uint8Array(ctBuffer)),
      updatedAt: Date.now(),
    });
    return true;
  };

  const loadPhrase = async (): Promise<string | null> => {
    if (!crypto?.subtle) return null;
    const key = await idbRead<CryptoKey>(KEY_STORE, 'master');
    const blob = await idbRead<{ iv: number[]; ct: number[] }>(BLOB_STORE, 'mnemonic');
    if (!key || !blob || !Array.isArray(blob.iv) || !Array.isArray(blob.ct)) return null;
    try {
      const iv = new Uint8Array(new ArrayBuffer(blob.iv.length));
      iv.set(blob.iv);
      const ct = new Uint8Array(new ArrayBuffer(blob.ct.length));
      ct.set(blob.ct);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return normalize12Words(new TextDecoder().decode(plainBuf));
    } catch {
      return null;
    }
  };

  const hasSaved = async (): Promise<boolean> => {
    const phrase = await loadPhrase();
    return Boolean(phrase);
  };

  const openOneTapConfirmModal = (onConfirm: () => Promise<void>): void => {
    document.getElementById('pin-autolink-confirm-dialog')?.remove();
    const dlg = document.createElement('dialog');
    dlg.id = 'pin-autolink-confirm-dialog';
    dlg.style.cssText =
      'padding:0;border:0;background:transparent;max-width:360px;width:calc(100% - 32px);overflow:visible;';

    dlg.innerHTML = `
      <div style="width:100%;box-sizing:border-box;background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:16px;padding:18px;box-shadow:0 18px 40px rgba(0,0,0,0.65);font-family:system-ui,-apple-system,sans-serif;">
        <h3 style="margin:0 0 8px;font-size:16px;">\u00bfVincular esta PC?</h3>
        <p style="margin:0 0 14px;font-size:13px;color:#cbd5e1;line-height:1.45;">
          C\u00f3digo QR LinkQr v\u00e1lido detectado. Pulsa confirmar para autorizar este dispositivo sin escribir tus 12 palabras.
        </p>
        <p id="pin-autolink-err" style="min-height:16px;margin:0 0 10px;font-size:12px;color:#f87171;"></p>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button id="pin-autolink-cancel" type="button" style="padding:9px 14px;border-radius:10px;border:1px solid #475569;background:transparent;color:#cbd5e1;cursor:pointer;">Cancelar</button>
          <button id="pin-autolink-ok" type="button" style="padding:9px 16px;border-radius:10px;border:0;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;">Autorizar PC ahora</button>
        </div>
      </div>
    `;

    document.body.appendChild(dlg);
    if (typeof dlg.showModal === 'function') {
      dlg.showModal();
    } else {
      dlg.setAttribute('open', 'true');
    }

    const closeModal = () => {
      try {
        if (dlg.open) dlg.close();
      } catch {
        // noop
      }
      dlg.remove();
    };

    const btnCancel = dlg.querySelector('#pin-autolink-cancel') as HTMLButtonElement | null;
    const btnOk = dlg.querySelector('#pin-autolink-ok') as HTMLButtonElement | null;
    const errEl = dlg.querySelector('#pin-autolink-err') as HTMLParagraphElement | null;

    btnCancel?.addEventListener('click', closeModal);
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      closeModal();
    });

    btnOk?.addEventListener('click', () => {
      if (!btnOk || btnOk.disabled) return;
      btnOk.disabled = true;
      btnOk.textContent = 'Autorizando...';
      if (errEl) errEl.textContent = '';
      void (async () => {
        try {
          closeModal();
          await onConfirm();
        } catch (err) {
          if (errEl) errEl.textContent = (err as Error).message || 'No se pudo autorizar.';
          btnOk.disabled = false;
          btnOk.textContent = 'Autorizar PC ahora';
        }
      })();
    });
  };

  const confirmAndAuthorize = async (uri: string): Promise<void> => {
    openOneTapConfirmModal(async () => {
      const phrase = await loadPhrase();
      if (!phrase) {
        throw new Error('No hay clave sellada disponible.');
      }

      const openDevicesBtn = document.getElementById('btn-open-devices') as HTMLButtonElement | null;
      if (openDevicesBtn) {
        openDevicesBtn.click();
      } else {
        const dlg = document.getElementById('devices-dialog') as HTMLDialogElement | null;
        if (dlg && !dlg.open) dlg.showModal();
      }

      window.setTimeout(() => {
        const uriEl = document.getElementById('input-link-qr-uri') as HTMLTextAreaElement | null;
        const mnemonicEl = document.getElementById('devices-mnemonic') as HTMLTextAreaElement | null;
        const authBtn = document.getElementById('btn-authorize-link') as HTMLButtonElement | null;

        if (uriEl) {
          uriEl.value = uri;
          uriEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (mnemonicEl) {
          mnemonicEl.value = phrase;
          mnemonicEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (authBtn && !authBtn.disabled) {
          authBtn.click();
        }

        // Limpiar el campo del DOM tras iniciar la firma para no dejar las 12 palabras visibles
        window.setTimeout(() => {
          if (mnemonicEl && mnemonicEl.value === phrase) {
            mnemonicEl.value = '';
            mnemonicEl.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }, 250);
      }, 150);
    });
  };

  // Auto-sellado al crear cuenta nueva (banner #mnemonic-words-text)
  const tryCaptureBannerMnemonic = () => {
    const el = document.getElementById('mnemonic-words-text');
    const txt = el?.textContent || '';
    if (normalize12Words(txt)) {
      void savePhrase(txt);
    }
  };

  const bannerTarget = document.getElementById('mnemonic-words-text');
  if (bannerTarget) {
    tryCaptureBannerMnemonic();
    const obs = new MutationObserver(() => tryCaptureBannerMnemonic());
    obs.observe(bannerTarget, { childList: true, characterData: true, subtree: true });
  }

  // Auto-sellado al autorizar manualmente por primera vez o restaurar cuenta; limpieza al salir/borrar
  document.addEventListener(
    'click',
    (ev) => {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      if (!target) return;

      if (target.closest('#btn-logout-session, #btn-wipe-vault')) {
        void clearAutoLinkVault();
        return;
      }

      if (target.closest('#btn-authorize-link')) {
        const mnemonicEl = document.getElementById('devices-mnemonic') as HTMLTextAreaElement | null;
        if (mnemonicEl && normalize12Words(mnemonicEl.value)) {
          void savePhrase(mnemonicEl.value);
        }
      }
    },
    true
  );

  document.addEventListener(
    'submit',
    (ev) => {
      const form = ev.target instanceof HTMLFormElement ? ev.target : null;
      if (!form) return;
      const fields = form.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type="text"]');
      for (const f of fields) {
        if (normalize12Words(f.value)) {
          void savePhrase(f.value);
          break;
        }
      }
    },
    true
  );

  (window as unknown as {
    __pinAutoLinkVault?: {
      hasSaved: () => Promise<boolean>;
      savePhrase: (raw: string) => Promise<boolean>;
      loadPhrase: () => Promise<string | null>;
      clear: () => Promise<void>;
      confirmAndAuthorize: (uri: string) => Promise<void>;
    };
  }).__pinAutoLinkVault = {
    hasSaved,
    savePhrase,
    loadPhrase,
    clear: clearAutoLinkVault,
    confirmAndAuthorize,
  };
})();
/* === PIN_AUTO_LINK_VAULT_END === */
