// CHORD-AWARE PITCH CHECK (score-informed; used whenever more than one note sounds at once)
//
// The pitch detector in pitch.js hears one note at a time. With chords, or a melody over an
// accompaniment, we do not try to transcribe the music; for every written note struck at an
// attack we only answer "was this note played, or a neighbour of it instead?":
//
//   SpectrumStream  turns the audio into lists of spectral peaks (frequency, amplitude) every
//                   hop, from a short window (about 85 ms) and a long one (twice that).
//                   Peaks, not band energies: the skirt of a loud F does not look like an F♯,
//                   only a real F♯ string makes a peak there.
//   checkChord      compares the peaks just after an attack with those just before it, so
//                   notes that were already sounding cancel out. For each written note it
//                   measures the new energy at that note's own partials (the ones it does not
//                   share with the other written notes), and does the same for the notes a
//                   semitone and a tone either side and an octave away. A neighbour that was
//                   clearly struck where the written note was not is reported as heard.
//
// Partials are expected where a real piano string puts them: slightly sharp of the harmonic
// series, more so in the treble (inharmonicity). The overall tuning of the piano is
// estimated from the sound itself (estimateTuning), so an old piano a little flat still works.

import { makeFft } from './onset.js';

const FMAX = 5200; // highest frequency analysed (Hz)
const K = 8; // partials per note considered
// harmonic h of a note lies round(12 log2 h) semitones above it
export const PARTIAL_SEMIS = [0, 12, 19, 24, 28, 31, 34, 36];

// Two analyses per hop: a short window (about 85 ms) that keeps fast notes apart, and a long
// one (twice that) that separates neighbouring semitones in the bass.
export class SpectrumStream {
  constructor(sampleRate, { hop = 512 } = {}) {
    this.fs = sampleRate;
    this.nS = sampleRate > 50000 ? 8192 : 4096;
    this.nL = this.nS * 2;
    this.hop = hop;
    this.short = analyser(this.nS, sampleRate);
    this.long = analyser(this.nL, sampleRate);
    this.buf = new Float32Array(this.nL);
    this.reset(0);
  }

  reset(origin) {
    this.buf.fill(0);
    this.fill = this.nL - this.nS; // the first frame comes after one short window of sound
    this.count = 0;
    this.origin = origin;
  }

  // Returns frames [{ end (time the windows end, seconds), s, l (short / long peak lists:
  // Float32Array [f0, a0, f1, a1, ...] sorted by frequency), ls, ll (window lengths, s) }]
  push(chunk, startSample) {
    if (this.started === undefined) {
      this.started = true;
      this.reset(startSample || 0);
    }
    if (startSample !== undefined && this.next !== undefined && Math.abs(startSample - this.next) > 64) this.reset(startSample);
    if (startSample !== undefined) this.next = startSample + chunk.length;
    const frames = [];
    for (let i = 0; i < chunk.length; i++) {
      this.buf[this.fill++] = chunk[i];
      this.count++;
      if (this.fill === this.nL) {
        frames.push({
          end: (this.origin + this.count) / this.fs,
          s: this.short(this.buf, this.nL - this.nS),
          l: this.long(this.buf, 0),
          ls: this.nS / this.fs,
          ll: this.nL / this.fs,
        });
        this.buf.copyWithin(0, this.hop);
        this.fill -= this.hop;
      }
    }
    return frames;
  }
}

function analyser(n, fs) {
  const fft = makeFft(n);
  const win = new Float32Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const binHz = fs / n;
  const top = Math.min(n / 2 - 2, Math.ceil(FMAX / binHz));
  const mag = new Float32Array(top + 2);
  const scale = 4 / n; // a sinusoid of amplitude A gives a peak of about A
  return (buf, offset) => {
    for (let i = 0; i < n; i++) {
      re[i] = buf[offset + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let loudest = 0;
    for (let b = 1; b <= top + 1; b++) {
      mag[b] = Math.sqrt(re[b] * re[b] + im[b] * im[b]) * scale;
      if (mag[b] > loudest) loudest = mag[b];
    }
    const floor = Math.max(2e-5, loudest * 0.003);
    const found = [];
    for (let b = 2; b <= top; b++) {
      const m = mag[b];
      if (m <= floor || m <= mag[b - 1] || m < mag[b + 1]) continue;
      // parabolic interpolation on the log magnitude
      const a = Math.log(mag[b - 1] + 1e-12);
      const c = Math.log(m);
      const d = Math.log(mag[b + 1] + 1e-12);
      const den = a - 2 * c + d;
      const p = den === 0 ? 0 : (0.5 * (a - d)) / den;
      found.push({ b, f: (b + p) * binHz, a: Math.exp(c - 0.25 * (a - d) * p) });
    }
    // drop the side lobes of a strong peak (a Hann window's are 31 dB down)
    const out = [];
    for (let i = 0; i < found.length; i++) {
      const pk = found[i];
      let lobe = false;
      for (let j = i - 1; j >= 0 && pk.b - found[j].b <= 4; j--) if (found[j].a > pk.a * 16) lobe = true;
      for (let j = i + 1; j < found.length && found[j].b - pk.b <= 4; j++) if (found[j].a > pk.a * 16) lobe = true;
      if (!lobe) out.push(pk.f, pk.a);
    }
    return Float32Array.from(out);
  };
}

// ------------------------------------------------------------------ tuning

// Typical piano-string inharmonicity: partial k of f0 sits at k f0 sqrt(1 + B k^2).
function inharm(midi) {
  return Math.min(0.004, Math.max(0.00012, 0.0003 * 2 ** ((midi - 60) / 14)));
}

function partialFreq(midi, k, tuning) {
  const f0 = 440 * 2 ** ((midi - 69 + tuning / 100) / 12);
  return k * f0 * Math.sqrt(1 + inharm(midi) * k * k);
}

// The piano's overall tuning in cents from A = 440, judged from the strongest low peaks of
// the frames given (each strongest peak's distance from the nearest equal-tempered pitch).
// Returns 0 when there is too little to go on. Clamped to +-45 cents.
export function estimateTuning(frames) {
  const devs = [];
  for (const fr of frames) {
    const s = fr.l || fr.s;
    let best = -1;
    let bestA = 0;
    for (let i = 0; i < s.length; i += 2) {
      if (s[i] > 1000) break;
      if (s[i] > 90 && s[i + 1] > bestA) {
        bestA = s[i + 1];
        best = s[i];
      }
    }
    if (best < 0 || bestA < 1e-3) continue;
    const m = 69 + 12 * Math.log2(best / 440);
    devs.push((m - Math.round(m)) * 100);
  }
  if (devs.length < 20) return 0;
  // circular mean (a piano 49 cents flat and one 49 cents sharp are nearly the same thing)
  let x = 0;
  let y = 0;
  for (const d of devs) {
    x += Math.cos((d / 100) * 2 * Math.PI);
    y += Math.sin((d / 100) * 2 * Math.PI);
  }
  if (Math.hypot(x, y) < 0.3 * devs.length) return 0; // no consistent offset
  const c = (Math.atan2(y, x) / (2 * Math.PI)) * 100;
  return Math.max(-45, Math.min(45, c));
}

// ------------------------------------------------------------------ the check

function ampNear(peaks, f, tolCents) {
  const lo = f * 2 ** (-tolCents / 1200);
  const hi = f * 2 ** (tolCents / 1200);
  // binary search for the first peak >= lo
  let a = 0;
  let b = peaks.length >> 1;
  while (a < b) {
    const m = (a + b) >> 1;
    if (peaks[2 * m] < lo) a = m + 1;
    else b = m;
  }
  let best = 0;
  for (let i = 2 * a; i < peaks.length && peaks[i] <= hi; i += 2) if (peaks[i + 1] > best) best = peaks[i + 1];
  return best;
}

// The windows around an attack: `before` end just before it, `after` start just after it
// (and, when possible, end before the next attack `until`).
function windowsAround(frames, t, until, long) {
  const key = long ? 'l' : 's';
  const len = long ? frames[0].ll : frames[0].ls;
  const before = [];
  const after = [];
  for (const f of frames) {
    const start = f.end - len;
    if (f.end <= t - 0.025 && f.end > t - 0.12) before.push(f[key]);
    else if (start >= t + 0.01 && after.length < 4 && f.end <= Math.max(until, t + 0.01 + len + 0.03)) after.push(f[key]);
  }
  if (!after.length) {
    // a very short note: take the earliest windows that start after the attack anyway
    for (const f of frames) if (f.end - len >= t + 0.005 && after.length < 2) after.push(f[key]);
  }
  return after.length ? { before, after } : null;
}

// Near frequency f: the new energy (the most found after the attack less what was there
// before) and the energy that carried on through the attack (a held or re-struck string).
function energyAt(win, f, tol) {
  let a = 0;
  for (const s of win.after) a = Math.max(a, ampNear(s, f, tol));
  if (a === 0) return [0, 0];
  let b = 0;
  for (const s of win.before) b += ampNear(s, f, tol);
  b = win.before.length ? b / win.before.length : 0;
  return [Math.max(0, a - 0.9 * b), Math.min(a, b)];
}

const LOW = 52; // below E3 the long window is used when there is time for it
const TOL = 40; // cents either side of where a partial is expected
const SHARE = 60; // partials of two notes closer than this (cents) cannot be told apart

// Seconds after an attack before checkChord can judge it (the pitch step waits this long).
export function settleTime(frames, midi) {
  const len = frames.length ? (midi < LOW ? frames[0].ll : frames[0].ls) : 0.2;
  return 0.01 + len + 0.04;
}

// expected relative strength of partial k (piano tone: falling roughly as 1/k; bass strings
// have a weak fundamental)
function template(midi, k) {
  if (k === 1 && midi < 48) return 0.45;
  return 1 / k;
}

// For each written note struck at time t (`written`, MIDI numbers) decides whether it was
// played. Returns { clear (false when nothing new was heard), parts: [{ midi, status, heard }] }
// with status 'correct' | 'wrong' (`heard` holds the note heard instead) | 'unheard'.
// A note whose partials all coincide with those of the other written notes (an octave
// doubling, say) cannot be heard on its own; it counts as correct unless a neighbour is.
// `until` is the next attack (keeps the analysis clear of it), `tuning` the piano's offset in
// cents (estimateTuning). With `held` (true, or a list of the notes it applies to), a written
// note that rang on clearly through the attack also counts as played: a repeated note or
// chord need not be louder than the one before. The untimed Pitch step allows it only for
// notes repeated from the moment before, since there the last chord is often still ringing.
export function checkChord(frames, t, written, until = Infinity, tuning = 0, { held = false } = {}) {
  const W = [...new Set(written)];
  const none = { clear: false, parts: W.map((midi) => ({ midi, status: 'unheard', heard: null })) };
  if (!frames.length || !W.length) return none;
  const longOk = until - t >= 0.01 + frames[0].ll + 0.004;
  const winS = windowsAround(frames, t, until, false);
  if (!winS) return none;
  const winL = longOk ? windowsAround(frames, t, until, true) : null;
  const mayHold = (w) => held === true || (Array.isArray(held) && held.includes(w));
  // how loud everything sounding after the attack is (new or not)
  let level = 0;
  for (const sp of winS.after) for (let i = 1; i < sp.length; i += 2) level = Math.max(level, sp[i]);

  // new energy at each partial of a candidate (cached: independent of the other notes)
  const raw = new Map();
  const energies = (c) => {
    if (raw.has(c)) return raw.get(c);
    const long = c < LOW && winL;
    const win = long ? winL : winS;
    // a partial closer to the same partial of the next semitone than the window can resolve
    // (the lowest partials of bass notes) says nothing about which of the two was played
    const binHz = 1 / (long ? frames[0].ll : frames[0].ls);
    const e = [0];
    const kept = [0];
    for (let k = 1; k <= K; k++) {
      const f = partialFreq(c, k, tuning);
      if (f > FMAX * 0.97) break;
      if (f * 0.0595 < 0.75 * binHz) {
        e.push(NaN);
        kept.push(NaN);
        continue;
      }
      const [n, h] = energyAt(win, f, TOL);
      e.push(n);
      kept.push(h);
    }
    e.kept = kept;
    raw.set(c, e);
    return e;
  };

  // notes taken to be sounding: the written ones, until a neighbour is found to replace one
  const sounding = new Set(W);
  // Is frequency f also a partial of another sounding note? (a low note's upper partials lie
  // close together, so they are followed well beyond the eighth)
  const sharedAt = (f, c) => {
    for (const s of sounding) {
      if (s === c) continue;
      for (let j = 1; j <= 24; j++) {
        const g = partialFreq(s, j, tuning);
        if (g > FMAX) break;
        if (Math.abs(1200 * Math.log2(f / g)) < SHARE) return true;
      }
    }
    return false;
  };
  // evidence for c: a least-squares fit of the piano template to the new energy at the
  // partials c does not share with the other sounding notes
  const evidence = (c) => {
    const e = energies(c);
    let num = 0;
    let held = 0;
    let den = 0;
    let weight = 0;
    const own = [];
    const ownKept = [];
    for (let k = 1; k < e.length; k++) {
      if (Number.isNaN(e[k]) || sharedAt(partialFreq(c, k, tuning), c)) continue;
      const tk = template(c, k);
      num += tk * e[k];
      held += tk * e.kept[k];
      den += tk * tk;
      weight += tk;
      own.push(e[k]);
      ownKept.push(e.kept[k]);
    }
    return { gain: den ? Math.max(0, num / den) : 0, held: den ? held / den : 0, own, ownKept, weight, e };
  };
  const hits = (ev, level) => ev.own.filter((v) => v > level).length;
  // A written note counts as sounding when it was newly struck, or when it rang on clearly
  // through the attack (a repeated chord need not be louder than the one before it).
  const sounds = (ew, w) =>
    (ew.gain >= 0.1 * G && hits(ew, 0.04 * G) >= (ew.own.length >= 4 ? 2 : 1)) ||
    (mayHold(w) && ew.held >= 0.2 * Math.max(G, 0.25 * level) && ew.ownKept.filter((v) => v > 0.04 * G).length >= (ew.own.length >= 4 ? 2 : 1));
  const alts = (w) => [w - 2, w - 1, w + 1, w + 2].filter((a) => a >= 21 && !W.includes(a));

  const wrong = new Map(); // written note -> neighbour heard instead
  let G = 0;
  for (let round = 0; round <= W.length; round++) {
    G = 0;
    const evs = new Map();
    const ev = (c) => {
      if (!evs.has(c)) evs.set(c, evidence(c));
      return evs.get(c);
    };
    for (const w of W) {
      G = Math.max(G, ev(w).gain);
      for (const a of alts(w)) G = Math.max(G, ev(a).gain);
    }
    for (const a of wrong.values()) G = Math.max(G, ev(a).gain);
    if (G < 2e-4) return none;
    // the clearest neighbour struck in place of a written note
    let pick = null;
    for (const w of W) {
      if (wrong.has(w)) continue;
      const ew = ev(w);
      const checkable = ew.weight >= 0.6;
      const present = checkable && sounds(ew, w);
      for (const a of alts(w)) {
        if (sounding.has(a)) continue;
        const ea = ev(a);
        // (where the written note is clearly missing, one clear partial of its own will do -
        // under a chord many of a neighbour's partials are shared with the bass)
        // (and a neighbour must stand out against everything sounding, not only against what
        // little is new when a note is merely struck again)
        const missing = checkable && !present;
        const ref = Math.max(G, 0.25 * level);
        if (missing ? ea.own.length < 1 || hits(ea, 0.04 * ref) < 1 || ea.gain < 0.25 * ref : ea.own.length < 2 || hits(ea, 0.04 * ref) < 2 || ea.gain < 0.15 * ref) continue;
        if (present && ea.gain < 2.5 * ew.gain) continue;
        // (a neighbour of two written notes belongs to the one that is clearly missing)
        const score = ea.gain - (present ? ew.gain : 0) + (checkable && !present ? G : 0);
        if (!pick || score > pick.score) pick = { w, a, score };
      }
    }
    if (!pick) break;
    wrong.set(pick.w, pick.a);
    sounding.delete(pick.w);
    sounding.add(pick.a);
  }

  const parts = W.map((w) => {
    if (wrong.has(w)) return { midi: w, status: 'wrong', heard: wrong.get(w) };
    const ew = evidence(w);
    const e = ew.e;
    if (ew.weight < 0.6) return { midi: w, status: 'correct', heard: w }; // cannot be told apart
    const present = sounds(ew, w);
    if (present) {
      // the octave above instead: the written note's fundamental and 3rd partial are missing
      // while its 2nd and 4th (the octave's 1st and 2nd) are new
      if (w >= 52 && !sounding.has(w + 12) && e.length > 4 && !sharedAt(partialFreq(w, 1, tuning), w) && !sharedAt(partialFreq(w, 3, tuning), w)) {
        const odd = Math.max(e[1] || 0, e[3] || 0);
        const even = Math.max(e[2] || 0, e[4] || 0);
        if (even > 0.25 * G && odd < 0.12 * even) return { midi: w, status: 'wrong', heard: w + 12 };
      }
      return { midi: w, status: 'correct', heard: w };
    }
    // nothing at the written note: an octave below? (its fundamental or 3rd partial is new)
    if (w - 12 >= 36 && !sounding.has(w - 12)) {
      const eb = energies(w - 12);
      const own1 = !sharedAt(partialFreq(w - 12, 1, tuning), w);
      const own3 = eb.length > 3 && !sharedAt(partialFreq(w - 12, 3, tuning), w);
      if (Math.max(own1 ? eb[1] || 0 : 0, own3 ? eb[3] || 0 : 0) > 0.15 * G) return { midi: w, status: 'wrong', heard: w - 12 };
    }
    return { midi: w, status: 'unheard', heard: null };
  });
  return { clear: true, parts };
}
