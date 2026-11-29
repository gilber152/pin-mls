type PatchedAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!sharedCtx) {
    const w = window as PatchedAudioWindow;
    const Ctx = window.AudioContext || w.webkitAudioContext;
    if (!Ctx) return null;
    sharedCtx = new Ctx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => undefined);
  }
  return sharedCtx;
}

function createMasterOutput(ctx: AudioContext, now: number): AudioNode {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.setValueAtTime(-14, now);
  comp.knee.setValueAtTime(10, now);
  comp.ratio.setValueAtTime(12, now);
  comp.attack.setValueAtTime(0.002, now);
  comp.release.setValueAtTime(0.12, now);
  comp.connect(ctx.destination);
  return comp;
}

/** 1. Notificación de mensaje ("Software interface back") */
export function playMessageSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const out = createMasterOutput(ctx, now);

    const notes = [
      { freq: 987.77, start: 0.0, dur: 0.085, vol: 0.82 },
      { freq: 659.25, start: 0.075, dur: 0.14, vol: 0.86 },
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      osc.frequency.exponentialRampToValueAtTime(n.freq * 0.96, now + n.start + n.dur);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.vol, now + n.start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([160, 70, 160]);
    }
  } catch {
    // Ignorar si el navegador bloquea audio sin gesto previo
  }
}

/** 2. Notificación de invitación entrante ("Software interface remove") */
export function playInviteSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const out = createMasterOutput(ctx, now);

    const notes = [
      { freqStart: 783.99, freqEnd: 587.33, start: 0.0, dur: 0.09, vol: 0.84 },
      { freqStart: 523.25, freqEnd: 392.0, start: 0.095, dur: 0.15, vol: 0.88 },
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freqStart, now + n.start);
      osc.frequency.exponentialRampToValueAtTime(n.freqEnd, now + n.start + n.dur);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.vol, now + n.start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([220, 80, 140]);
    }
  } catch {
    // Ignorar si el navegador bloquea audio sin gesto previo
  }
}

/** 3. Timbre de llamada entrante ("Waiting ringtone") — bucle continuo cada ~1600ms */
export function playWaitingRingtoneBurst(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const out = createMasterOutput(ctx, now);

    const seq = [
      { f: 1046.5, t: 0.0, d: 0.11 },
      { f: 1318.51, t: 0.12, d: 0.11 },
      { f: 1567.98, t: 0.24, d: 0.14 },
      { f: 1318.51, t: 0.40, d: 0.11 },
      { f: 1046.5, t: 0.52, d: 0.16 },
      { f: 1046.5, t: 0.78, d: 0.11 },
      { f: 1318.51, t: 0.90, d: 0.11 },
      { f: 1567.98, t: 1.02, d: 0.14 },
      { f: 1318.51, t: 1.18, d: 0.11 },
      { f: 1567.98, t: 1.30, d: 0.20 },
    ];

    for (const s of seq) {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const sub2 = ctx.createGain();
      const gain = ctx.createGain();

      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(s.f, now + s.t);
      osc2.frequency.setValueAtTime(s.f * 2, now + s.t);
      sub2.gain.setValueAtTime(0.28, now + s.t);

      gain.gain.setValueAtTime(0.0001, now + s.t);
      gain.gain.exponentialRampToValueAtTime(0.86, now + s.t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + s.t + s.d);

      osc1.connect(gain);
      osc2.connect(sub2);
      sub2.connect(gain);
      gain.connect(out);

      osc1.start(now + s.t);
      osc2.start(now + s.t);
      osc1.stop(now + s.t + s.d + 0.02);
      osc2.stop(now + s.t + s.d + 0.02);
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([380, 120, 380, 120, 380]);
    }
  } catch {
    // Ignorar si el navegador bloquea audio sin gesto previo
  }
}

/** Tono de espera para llamada saliente */
export function playOutgoingCallTone(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const out = createMasterOutput(ctx, now);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(440, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.35, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.68);
  } catch {
    // Ignorar
  }
}
