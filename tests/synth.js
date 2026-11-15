// Offline piano-like synthesiser used to test the detectors without a microphone.
// Tones have decaying, slightly inharmonic partials, a hammer-noise attack and (optionally)
// a weak fundamental, which are the properties that make real piano tone hard to track.

import { midiToFreq } from '../js/theory.js';

export function makeNoise(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

export function addTone(buf, fs, start, midi, dur, { amp = 0.3, detuneCents = 0, weakFundamental = false, inharmonicity = 0.0003, noise = null } = {}) {
  const f0 = midiToFreq(midi + detuneCents / 100);
  const partials = Math.max(1, Math.min(12, Math.floor((0.45 * fs) / f0)));
  const tau0 = Math.max(0.35, 2.6 - (midi - 36) * 0.035); // bass rings longer than treble
  const i0 = Math.round(start * fs);
  const total = Math.round((dur + 0.05) * fs);
  const attack = Math.round(0.004 * fs);
  const release = Math.round(0.04 * fs);
  const sustain = Math.round(dur * fs);
  const rnd = noise || makeNoise(midi * 7919 + i0);
  for (let k = 1; k <= partials; k++) {
    const fk = k * f0 * Math.sqrt(1 + inharmonicity * k * k);
    if (fk > 0.48 * fs) break;
    let a = amp / Math.pow(k, 1.1);
    if (k === 1 && (weakFundamental || midi < 48)) a *= weakFundamental ? 0.05 : 0.35;
    const tau = tau0 / (1 + 0.3 * (k - 1));
    const w = (2 * Math.PI * fk) / fs;
    const phase = k * 0.7;
    for (let i = 0; i < total; i++) {
      const idx = i0 + i;
      if (idx < 0 || idx >= buf.length) continue;
      let env = Math.exp(-i / (tau * fs));
      if (i < attack) env *= i / attack;
      if (i > sustain) env *= Math.max(0, 1 - (i - sustain) / release);
      buf[idx] += a * env * Math.sin(w * i + phase);
    }
  }
  // hammer knock
  const knock = Math.round(0.008 * fs);
  for (let i = 0; i < knock; i++) {
    const idx = i0 + i;
    if (idx >= 0 && idx < buf.length) buf[idx] += amp * 0.25 * rnd() * (1 - i / knock);
  }
}

export function addClap(buf, fs, start, amp = 0.4, seed = 5) {
  const rnd = makeNoise(seed + Math.round(start * 1000));
  const i0 = Math.round(start * fs);
  const len = Math.round(0.03 * fs);
  for (let i = 0; i < len; i++) {
    const idx = i0 + i;
    if (idx >= 0 && idx < buf.length) buf[idx] += amp * rnd() * Math.exp(-i / (0.006 * fs));
  }
}

export function addNoise(buf, level, seed = 99) {
  const rnd = makeNoise(seed);
  for (let i = 0; i < buf.length; i++) buf[i] += level * rnd();
}

// events: [{ t, midi, dur, amp? }]   Returns a Float32Array of the whole performance.
// overlap: seconds each note keeps sounding into the next (finger legato ≈ 0.06, pedal ≈ 0.5)
export function render(fs, events, { tail = 0.6, lead = 0.3, noise = 0.001, overlap = 0, weakFundamental = false } = {}) {
  const end = events.reduce((m, e) => Math.max(m, e.t + e.dur), 0);
  const buf = new Float32Array(Math.ceil((lead + end + tail) * fs));
  for (const e of events) {
    if (e.clap) addClap(buf, fs, lead + e.t, e.amp || 0.4);
    else addTone(buf, fs, lead + e.t, e.midi, e.dur + overlap, { amp: e.amp || 0.3, weakFundamental });
  }
  if (noise) addNoise(buf, noise);
  return { samples: buf, lead };
}

// Push a buffer through a stream object in realistic 512-sample chunks.
export function feed(stream, samples, chunk = 512) {
  const out = [];
  for (let i = 0; i < samples.length; i += chunk) {
    const part = samples.subarray(i, Math.min(samples.length, i + chunk));
    const got = stream.push(part, i);
    for (const g of got) out.push(g);
  }
  return out;
}
