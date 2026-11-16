// CHORD-AWARE PITCH CHECK (score-informed; used when both hands play)
//
// The pitch detector in pitch.js hears one note at a time. With an accompaniment the left
// hand's held notes and the extra partials of a chord confuse it. Here we do not try to
// transcribe the music; we only answer "was the written note struck here?":
//
//   SpectrumStream  turns the audio into compact semitone spectra (the strongest partial
//                   within each semitone, MIDI 24-120) every hop, from a short and a long window.
//   checkAttack     compares the spectrum just after an attack with the spectrum just before
//                   it, so notes that were already sounding cancel out; masks the partials of
//                   the other notes struck at the same moment; and asks whether the written
//                   note explains what is new better than its neighbours (a semitone or tone
//                   either side, or the octave above).
//
// Octave-below slips cannot be told apart from the written note this way and pass as correct.

import { makeFft } from './onset.js';

export const SPEC_LO = 24;
export const SPEC_HI = 120;
const N_SEMIS = SPEC_HI - SPEC_LO + 1;
// harmonic h of a note lies round(12 log2 h) semitones above it
const PARTIALS = [0, 12, 19, 24, 28, 31, 34, 36];
const WEIGHTS = PARTIALS.map((_, i) => 0.82 ** i);

// Two analyses per hop: a short window (about 85 ms) that keeps fast notes apart, and a long
// one (twice that) that can separate neighbouring semitones in the bass.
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
    this.sinceFrame = 0;
  }

  // Returns frames [{ end (time the windows end, seconds), s, l (short / long semitone
  // spectra), ls, ll (window lengths, seconds) }]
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
  // bins belonging to each semitone (centre +-50 cents); a semitone narrower than a bin uses
  // the nearest bin
  const binHz = fs / n;
  const ranges = [];
  for (let k = 0; k < N_SEMIS; k++) {
    const f = 440 * 2 ** ((SPEC_LO + k - 69) / 12);
    let lo = Math.ceil((f * 2 ** (-0.5 / 12)) / binHz);
    let hi = Math.floor((f * 2 ** (0.5 / 12)) / binHz);
    if (hi < lo) lo = hi = Math.round(f / binHz);
    ranges.push([lo, Math.min(hi, n / 2 - 1)]);
  }
  const scale = 2 / n;
  return (buf, offset) => {
    for (let i = 0; i < n; i++) {
      re[i] = buf[offset + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    const s = new Float32Array(N_SEMIS);
    for (let k = 0; k < N_SEMIS; k++) {
      const [lo, hi] = ranges[k];
      let best = 0;
      for (let b = lo; b <= hi; b++) {
        const m = re[b] * re[b] + im[b] * im[b];
        if (m > best) best = m;
      }
      s[k] = Math.sqrt(Math.sqrt(best) * scale); // square-root compression
    }
    return s;
  };
}

function at(spec, midi) {
  const k = midi - SPEC_LO;
  return k >= 0 && k < N_SEMIS ? spec[k] : 0;
}

// What is new at an attack: max over a few windows that start after `t` minus the mean over
// windows that end before it. `until` keeps the "after" windows clear of the next attack.
export function attackDelta(frames, t, until = Infinity, long = false) {
  if (!frames.length) return null;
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
  if (!after.length) return null;
  const d = new Float32Array(N_SEMIS);
  for (let k = 0; k < N_SEMIS; k++) {
    let a = 0;
    for (const s of after) a = Math.max(a, s[k]);
    let b = 0;
    for (const s of before) b += s[k];
    b = before.length ? b / before.length : 0;
    d[k] = Math.max(0, a - 0.9 * b);
  }
  return d;
}

// Seconds after an attack before checkAttack can judge it (the pitch step waits this long).
export function settleTime(frames, midi) {
  const len = frames.length ? (midi < LOW ? frames[0].ll : frames[0].ls) : 0.2;
  return 0.01 + len + 0.04;
}

const LOW = 52; // below E3 the long window is used when there is time for it

function salience(delta, midi, masked) {
  let sum = 0;
  PARTIALS.forEach((off, i) => {
    const p = midi + off;
    if (masked.has(p)) return;
    sum += WEIGHTS[i] * at(delta, p);
  });
  return sum;
}

// Was `midi` struck at time t, given the other notes struck with it (`others`)?
// Returns { correct, heard (best guess when wrong), clear (false if nothing new was heard) }.
export function checkAttack(frames, t, midi, others = [], until = Infinity) {
  if (!frames.length) return { correct: false, heard: null, clear: false };
  const long = midi < LOW && until - t >= 0.01 + frames[0].ll + 0.004;
  const delta = attackDelta(frames, t, until, long);
  if (!delta) return { correct: false, heard: null, clear: false };
  const own = new Set(PARTIALS.map((o) => midi + o));
  const masked = new Set();
  for (const o of others) {
    if (o === midi) continue;
    for (const off of PARTIALS) if (!own.has(o + off)) masked.add(o + off);
  }
  let total = 0;
  for (let k = 0; k < N_SEMIS; k++) if (!masked.has(SPEC_LO + k)) total = Math.max(total, delta[k]);
  if (total < 1e-4) return { correct: false, heard: null, clear: false };
  // (in the bass the analysis window cannot resolve a fundamental, so the octave above is
  // only a candidate from the tenor register up)
  const cands = [midi - 2, midi - 1, midi, midi + 1, midi + 2];
  if (midi >= 52) cands.push(midi + 12);
  let best = midi;
  let bestS = -1;
  const sMain = salience(delta, midi, masked);
  for (const c of cands) {
    if (c !== midi && others.includes(c)) continue;
    const sc = c === midi ? sMain : salience(delta, c, masked);
    if (sc > bestS * 1.0001) {
      best = c;
      bestS = sc;
    }
  }
  // the written note must win, and its own fundamental or octave must actually be new
  const fundamental = Math.max(at(delta, midi), at(delta, midi + 12));
  const correct = best === midi && fundamental >= 0.12 * total;
  return { correct, heard: correct ? midi : best === midi ? null : best, clear: true };
}
