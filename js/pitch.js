// PITCH DETECTION  (independent of rhythm detection - see onset.js)
//
//   PitchDetector  one analysis window -> fundamental frequency + clarity, using the
//                  McLeod Pitch Method (normalised square-difference function, key-maximum
//                  picking, parabolic interpolation). It copes well with piano tone: strong
//                  upper partials, weak fundamentals in the bass, slight inharmonicity.
//   PitchStream    feeds a live audio stream through the detector in overlapping windows
//                  and returns timestamped pitch frames.
//   NoteSegmenter  turns pitch frames into note events (a note starts once the same pitch
//                  has been heard on several consecutive frames; a repeated note is
//                  recognised by its fresh attack).
//
// Nothing in this file looks at when notes happen relative to a beat.

import { freqToMidi } from './theory.js';

export class PitchDetector {
  constructor(sampleRate, size, { minFreq = 55, maxFreq = 2200, threshold = 0.9 } = {}) {
    this.fs = sampleRate;
    this.n = size;
    this.maxLag = Math.min((size >> 1) - 1, Math.ceil(sampleRate / minFreq));
    this.minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
    this.threshold = threshold;
    this.nsdf = new Float32Array(this.maxLag + 2);
  }

  // Returns { freq, clarity } or null when the window holds no periodic sound.
  detect(x) {
    const n = this.n;
    const maxLag = this.maxLag;
    const nsdf = this.nsdf;
    let sumSq = 0;
    for (let i = 0; i < n; i++) sumSq += x[i] * x[i];
    if (sumSq / n < 1e-9) return null;

    let m = 2 * sumSq;
    for (let tau = 0; tau <= maxLag + 1; tau++) {
      if (tau > 0) m -= x[tau - 1] * x[tau - 1] + x[n - tau] * x[n - tau];
      let r = 0;
      for (let j = 0, end = n - tau; j < end; j++) r += x[j] * x[j + tau];
      nsdf[tau] = m > 0 ? (2 * r) / m : 0;
    }

    // key maxima: the highest point of each positive lobe after the first zero crossing
    let pos = 0;
    while (pos <= maxLag && nsdf[pos] > 0) pos++;
    const peaks = [];
    let highest = 0;
    while (pos <= maxLag) {
      while (pos <= maxLag && nsdf[pos] <= 0) pos++;
      let best = -1;
      let bestVal = 0;
      while (pos <= maxLag && nsdf[pos] > 0) {
        if (nsdf[pos] > bestVal) {
          bestVal = nsdf[pos];
          best = pos;
        }
        pos++;
      }
      if (best > 0 && best <= maxLag && nsdf[best] >= nsdf[best - 1] && nsdf[best] >= nsdf[best + 1]) {
        peaks.push(best);
        if (bestVal > highest) highest = bestVal;
      }
    }
    if (!peaks.length) return null;

    const cut = this.threshold * highest;
    for (const p of peaks) {
      if (nsdf[p] < cut) continue;
      const a = nsdf[p - 1];
      const b = nsdf[p];
      const c = nsdf[p + 1];
      const denom = a - 2 * b + c;
      const shift = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
      const tau = p + shift;
      if (tau < this.minLag) continue;
      const clarity = b - 0.25 * (a - c) * shift;
      return { freq: this.fs / tau, clarity: Math.min(1, clarity) };
    }
    return null;
  }
}

export class PitchStream {
  // window/hop are in decimated samples: by default ~85 ms windows every ~21 ms.
  constructor(sampleRate, { window = 2048, hop = 512 } = {}) {
    this.inRate = sampleRate;
    this.decim = Math.max(1, Math.round(sampleRate / 24000));
    this.rate = sampleRate / this.decim;
    this.window = window;
    this.hop = hop;
    this.detector = new PitchDetector(this.rate, window);
    this.buf = new Float32Array(window);
    this.fill = 0;
    this.consumed = 0; // decimated samples dropped from the front of the buffer so far
    this.origin = null; // absolute input-sample index of the first sample pushed
    this.acc = 0;
    this.accN = 0;
    this.prev = 0;
  }

  // chunk: Float32Array of input samples; startSample: absolute index of chunk[0].
  // Returns an array of frames { t, freq, midi, note, cents, clarity, rms, level }.
  push(chunk, startSample) {
    if (this.origin === null) this.origin = startSample || 0;
    // If blocks were dropped (an audio glitch, a busy device) restart the window at the new
    // position so that frame times stay true to the audio clock.
    if (startSample !== undefined && this.next !== undefined && Math.abs(startSample - this.next) > 64) {
      this.origin = startSample;
      this.consumed = 0;
      this.fill = 0;
      this.acc = 0;
      this.accN = 0;
    }
    if (startSample !== undefined) this.next = startSample + chunk.length;
    const frames = [];
    const D = this.decim;
    for (let i = 0; i < chunk.length; i++) {
      // cheap anti-alias: average a sample with its predecessor, then keep every D-th value
      const x = chunk[i];
      this.acc += 0.5 * (x + this.prev);
      this.prev = x;
      if (++this.accN < D) continue;
      this.buf[this.fill++] = this.acc / D;
      this.acc = 0;
      this.accN = 0;
      if (this.fill === this.window) {
        frames.push(this.analyse());
        this.buf.copyWithin(0, this.hop);
        this.fill -= this.hop;
        this.consumed += this.hop;
      }
    }
    return frames;
  }

  analyse() {
    const buf = this.buf;
    const n = this.window;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += buf[i] * buf[i];
    // short-term level of the newest hop, plus a brightness measure (energy of the sample-to-
    // sample difference): a hammer strike restores the high partials that have died away,
    // so brightness jumps on every new attack even when the overall level barely changes.
    let recent = 0;
    let bright = 0;
    for (let i = n - this.hop; i < n; i++) {
      recent += buf[i] * buf[i];
      const d = buf[i] - buf[i - 1];
      bright += d * d;
    }
    const rms = Math.sqrt(sum / n);
    const level = Math.sqrt(recent / this.hop);
    const hf = Math.sqrt(bright / this.hop);
    const centre = this.origin + (this.consumed + n / 2) * this.decim;
    const end = this.origin + (this.consumed + n) * this.decim;
    const frame = { t: centre / this.inRate, tEnd: end / this.inRate, freq: 0, midi: null, note: null, cents: 0, clarity: 0, rms, level, hf };
    const hit = this.detector.detect(buf);
    if (hit) {
      const midi = freqToMidi(hit.freq);
      frame.freq = hit.freq;
      frame.midi = midi;
      frame.note = Math.round(midi);
      frame.cents = Math.round((midi - frame.note) * 100);
      frame.clarity = hit.clarity;
    }
    return frame;
  }
}

export function isVoiced(frame, clarity = 0.8, gate = 0.006) {
  return frame.note !== null && frame.clarity >= clarity && frame.rms >= gate;
}

// semitones from a fundamental up to its 2nd-8th harmonics
const SUBHARMONIC_OFFSETS = new Set([12, 19, 24, 28, 31, 34, 36]);

export class NoteSegmenter {
  constructor({ minFrames = 3, holdFrames = 6, offFrames = 5, clarity = 0.8, confirmClarity = 0.9, gate = 0.006 } = {}) {
    Object.assign(this, { minFrames, holdFrames, offFrames, clarity, confirmClarity, gate });
    this.cur = null; // sounding note
    this.cand = null; // pitch being confirmed
    this.restrike = null; // possible re-attack of the sounding pitch, awaiting confirmation
    this.silence = 0;
    this.levels = [];
    this.brights = [];
    this.lastAttack = -Infinity;
    this.lastSoft = -Infinity;
  }

  // A fresh attack: the newest hop is clearly louder than the recent minimum, or somewhat
  // louder and much brighter (see PitchStream.analyse). A smaller rise is noted as a "soft"
  // attack: too weak to trust on its own, but enough to accept a quickly repeated note when
  // the score asks for one.
  detectAttack(frame) {
    if (frame.level > this.gate * 1.5 && frame.t - this.lastAttack > 0.1) {
      let strong = !this.levels.length;
      let soft = false;
      if (this.levels.length) {
        const floor = Math.min(...this.levels);
        const dull = Math.min(...this.brights);
        const hf = frame.hf === undefined ? 0 : frame.hf;
        strong = frame.level > floor * 1.8 || (frame.level > floor * 1.25 && hf > dull * 1.7);
        // (a hammer strike adds brightness even when a softer repeat barely raises the level)
        soft = !strong && (frame.level > floor * 1.2 || hf > dull * 1.35) && frame.t - this.lastSoft > 0.1;
      }
      if (strong) this.lastAttack = frame.t;
      else if (soft) this.lastSoft = frame.t;
    }
    this.levels.push(frame.level);
    this.brights.push(frame.hf === undefined ? 0 : frame.hf);
    if (this.levels.length > 3) {
      this.levels.shift();
      this.brights.shift();
    }
  }

  // Returns events: { type: 'on', midi, t, attack, soft? } | { type: 'hold', midi, t } | { type: 'off', t }
  push(frame) {
    const events = [];
    this.detectAttack(frame);

    if (!isVoiced(frame, this.clarity, this.gate)) {
      this.cand = null;
      this.silence++;
      if (this.cur && this.silence >= this.offFrames) {
        events.push({ type: 'off', t: frame.t });
        this.cur = null;
        this.restrike = null;
      }
      return events;
    }

    this.silence = 0;
    const n = frame.note;
    if (this.cand && this.cand.note === n) {
      this.cand.count++;
      this.cand.best = Math.max(this.cand.best, frame.clarity);
    } else {
      this.cand = { note: n, count: 1, t0: frame.t, best: frame.clarity };
    }

    if (this.cur && this.cur.note === n) {
      this.cur.frames++;
      // The same pitch struck again? Wait until it has kept sounding after the attack, so
      // the attack of a *different* note (heard before its pitch settles) is not mistaken.
      // (The attack itself may fall on an unclear frame, so go by the time of the last attack.)
      const strong = this.lastAttack >= this.lastSoft;
      const struck = Math.max(this.lastAttack, this.lastSoft);
      if (struck > this.cur.attackT + 0.1 && struck - this.cur.t > 0.1 && (!this.restrike || this.restrike.t !== struck)) {
        this.restrike = { t: struck, count: 0, soft: !strong };
      }
      if (this.restrike) this.restrike.count++;
      if (this.restrike && this.restrike.count >= this.minFrames) {
        const soft = this.restrike.soft;
        this.cur = { note: n, t: this.restrike.t, attackT: this.restrike.t, frames: this.restrike.count, held: soft && this.cur.held };
        events.push(soft ? { type: 'on', midi: n, t: this.restrike.t, attack: true, soft: true } : { type: 'on', midi: n, t: this.restrike.t, attack: true });
        this.restrike = null;
      } else if (!this.cur.held && this.cur.frames >= this.holdFrames) {
        this.cur.held = true;
        events.push({ type: 'hold', midi: n, t: frame.t });
      }
    } else {
      this.restrike = null;
      // While one note rings into the next, the two together are periodic at a "virtual"
      // pitch far below both (a common sub-harmonic, e.g. C2 under C4+E4). A candidate that
      // is a sub-harmonic of the sounding note therefore has to last much longer to count.
      const suspect = this.cur && SUBHARMONIC_OFFSETS.has(this.cur.note - n);
      const need = suspect ? (this.cand.best >= 0.98 ? 5 : 8) : this.minFrames;
      if (this.cand.count >= need && this.cand.best >= this.confirmClarity) {
        const attack = this.lastAttack >= this.cand.t0 - 0.2 && (!this.cur || this.lastAttack > this.cur.attackT + 0.05);
        this.cur = { note: n, t: this.cand.t0, attackT: attack ? this.lastAttack : this.cand.t0, frames: this.cand.count, held: false };
        events.push({ type: 'on', midi: n, t: this.cand.t0, attack });
      }
    }
    return events;
  }
}

// The pitch that dominates the frames between two times (used when checking a timed
// performance). Returns { midi, votes } or null when nothing clear was heard.
export function dominantPitch(frames, t0, t1, clarity = 0.8, gate = 0.006) {
  const votes = new Map();
  let total = 0;
  for (const f of frames) {
    if (f.t < t0 || f.t > t1 || !isVoiced(f, clarity, gate)) continue;
    votes.set(f.note, (votes.get(f.note) || 0) + f.clarity);
    total++;
  }
  if (!total) return null;
  let best = null;
  for (const [note, w] of votes) if (!best || w > best.w) best = { note, w };
  // prefer a real note over the virtual sub-harmonic heard while it overlapped its neighbour
  for (const [note, w] of votes) {
    if (SUBHARMONIC_OFFSETS.has(note - best.note) && w >= 0.5 * best.w) best = { note, w };
  }
  return { midi: best.note, votes: total };
}
