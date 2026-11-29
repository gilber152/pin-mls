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
  comp.knee.setValueAtTime(12, now);
  comp.ratio.setValueAtTime(12, now);
  comp.attack.setValueAtTime(0.003, now);
  comp.release.setValueAtTime(0.15, now);
  comp.connect(ctx.destination);
  return comp;
}

/** 1. Notificación de mensaje ("Software interface back" — alerta triple larga, ganancia 0.82) */
export function playMessageSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const out = createMasterOutput(ctx, now);

    const notes = [
      { freq: 987.77, harm: 1479.98, start: 0.0, dur: 0.18 },
      { freq: 880.0, harm: 1318.51, start: 0.21, dur: 0.18 },
      { freq: 659.25, harm: 987.77, start: 0.42, dur: 0.30 },
    ];

    for (const n of notes) {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const sub2 = ctx.createGain();
      const gain = ctx.createGain();

      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(n.freq, now + n.start);
      osc1.frequency.exponentialRampToValueAtTime(n.freq * 0.97, now + n.start + n.dur);
      osc2.frequency.setValueAtTime(n.harm, now + n.start);
      sub2.gain.setValueAtTime(0.4, now + n.start);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.82, now + n.start + 0.015);
      gain.gain.setValueAtTime(0.76, now + n.start + Math.max(0.03, n.dur - 0.05));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc1.connect(gain);
      osc2.connect(sub2);
      sub2.connect(gain);
      gain.connect(out);

      osc1.start(now + n.start);
      osc2.start(now + n.start);
      osc1.stop(now + n.start + n.dur + 0.02);
      osc2.stop(now + n.start + n.dur + 0.02);
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([220, 90, 220]);
    }
  } catch {
    // Ignorar si el navegador bloquea audio sin gesto previo
  }
}

/** 2. Notificación de invitación entrante ("Software interface remove" — alerta triple larga, ganancia 0.82) */
export function playInviteSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const out = createMasterOutput(ctx, now);

    const notes = [
      { freqStart: 783.99, freqEnd: 659.25, start: 0.0, dur: 0.18 },
      { freqStart: 659.25, freqEnd: 523.25, start: 0.21, dur: 0.18 },
      { freqStart: 523.25, freqEnd: 392.0, start: 0.42, dur: 0.30 },
    ];

    for (const n of notes) {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const sub2 = ctx.createGain();
      const gain = ctx.createGain();

      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(n.freqStart, now + n.start);
      osc1.frequency.exponentialRampToValueAtTime(n.freqEnd, now + n.start + n.dur);
      osc2.frequency.setValueAtTime(n.freqStart * 1.5, now + n.start);
      sub2.gain.setValueAtTime(0.35, now + n.start);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.82, now + n.start + 0.015);
      gain.gain.setValueAtTime(0.76, now + n.start + Math.max(0.03, n.dur - 0.05));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc1.connect(gain);
      osc2.connect(sub2);
      sub2.connect(gain);
      gain.connect(out);

      osc1.start(now + n.start);
      osc2.start(now + n.start);
      osc1.stop(now + n.start + n.dur + 0.02);
      osc2.stop(now + n.start + n.dur + 0.02);
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([220, 90, 220]);
    }
  } catch {
    // Ignorar si el navegador bloquea audio sin gesto previo
  }
}

/** 3. Timbre de llamada entrante ("Waiting ringtone" — ganancia 0.85 en bucle continuo + vibración intensa) */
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
      sub2.gain.setValueAtTime(0.3, now + s.t);

      gain.gain.setValueAtTime(0.0001, now + s.t);
      gain.gain.exponentialRampToValueAtTime(0.85, now + s.t + 0.012);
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
      navigator.vibrate([450, 150, 450, 150, 450]);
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
