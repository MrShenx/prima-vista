// RHYTHM DETECTION  (independent of pitch detection - see pitch.js)
//
//   OnsetDetector  finds the moments new sounds begin in a live audio stream, using
//                  log-compressed spectral flux with adaptive peak picking. It reacts to any
//                  attack - a piano note of any pitch, a chord, a clap or a tap on the lid -
//                  and never estimates pitch.
//   assessRhythm   compares detected onset times with the times the score asks for.
//
// Nothing in this file knows which notes were played.

export function makeFft(n) {
  const levels = Math.log2(n) | 0;
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  // in-place radix-2 FFT on (re, im)
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        const tr = re[i];
        re[i] = re[j];
        re[j] = tr;
        const ti = im[i];
        im[i] = im[j];
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const xr = re[j + half] * cos[k] + im[j + half] * sin[k];
          const xi = -re[j + half] * sin[k] + im[j + half] * cos[k];
          re[j + half] = re[j] - xr;
          im[j + half] = im[j] - xi;
          re[j] += xr;
          im[j] += xi;
        }
      }
    }
  };
}

export class OnsetDetector {
  constructor(sampleRate, { fftSize = 1024, hop = 512, minGap = 0.07, gate = 0.005, sensitivity = 1 } = {}) {
    this.fs = sampleRate;
    this.n = fftSize;
    this.hop = hop;
    this.minGap = minGap;
    this.gate = gate;
    this.sensitivity = sensitivity;
    this.fft = makeFft(fftSize);
    this.win = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / fftSize);
    this.buf = new Float32Array(fftSize);
    this.fill = 0;
    this.consumed = 0;
    this.origin = null;
    this.re = new Float32Array(fftSize);
    this.im = new Float32Array(fftSize);
    this.prevMag = new Float32Array(fftSize / 2);
    this.hist = []; // recent frames: { flux, rms, t }
    this.peak = 0;
    this.lastOnset = -Infinity;
    this.frameCount = 0;
    // only 60 Hz - 8 kHz carries useful attack information for a piano
    this.loBin = Math.max(1, Math.floor((60 * fftSize) / sampleRate));
    this.hiBin = Math.min(fftSize / 2 - 1, Math.ceil((8000 * fftSize) / sampleRate));
  }

  // chunk: Float32Array of samples; startSample: absolute index of chunk[0].
  // Returns onsets found so far: [{ t (seconds), strength }]
  push(chunk, startSample) {
    if (this.origin === null) this.origin = startSample || 0;
    // Dropped blocks: restart the analysis window at the new position so onset times stay
    // true to the audio clock (the first frame afterwards has nothing valid to compare with).
    if (startSample !== undefined && this.next !== undefined && Math.abs(startSample - this.next) > 64) {
      this.origin = startSample;
      this.consumed = 0;
      this.fill = 0;
      this.frameCount = 0;
      this.hist = [];
    }
    if (startSample !== undefined) this.next = startSample + chunk.length;
    const onsets = [];
    for (let i = 0; i < chunk.length; i++) {
      this.buf[this.fill++] = chunk[i];
      if (this.fill === this.n) {
        const o = this.frame();
        if (o) onsets.push(o);
        this.buf.copyWithin(0, this.hop);
        this.fill -= this.hop;
        this.consumed += this.hop;
      }
    }
    return onsets;
  }

  frame() {
    const { n, re, im, buf, win, prevMag } = this;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      re[i] = buf[i] * win[i];
      im[i] = 0;
      energy += buf[i] * buf[i];
    }
    this.fft(re, im);
    let flux = 0;
    const scale = 2 / n;
    for (let k = this.loBin; k <= this.hiBin; k++) {
      const mag = Math.log1p(1000 * scale * Math.hypot(re[k], im[k]));
      const d = mag - prevMag[k];
      if (d > 0) flux += d;
      prevMag[k] = mag;
    }
    const bins = this.hiBin - this.loBin + 1;
    flux /= bins;
    if (this.frameCount++ === 0) flux = 0; // first frame has nothing to compare with

    // time stamp: the new sound entered within the last hop of this window
    const t = (this.origin + this.consumed + n - this.hop) / this.fs;
    this.hist.push({ flux, rms: Math.sqrt(energy / n), t });
    if (this.hist.length > 16) this.hist.shift();
    this.peak = Math.max(flux, this.peak * 0.997);

    // decide about the frame 3 hops ago (so we can see whether it is a local maximum)
    const L = 3;
    const idx = this.hist.length - 1 - L;
    if (idx < 1) return null;
    const c = this.hist[idx];
    for (let j = Math.max(0, idx - L); j <= idx + L; j++) {
      if (j !== idx && this.hist[j].flux > c.flux) return null;
    }
    let mean = 0;
    let count = 0;
    for (let j = Math.max(0, idx - 8); j < idx; j++) {
      mean += this.hist[j].flux;
      count++;
    }
    mean = count ? mean / count : 0;
    const threshold = (mean * 1.6 + 0.1 * this.peak + 0.02) / this.sensitivity;
    if (c.flux < threshold) return null;
    let loud = 0;
    for (let j = idx; j <= idx + L; j++) loud = Math.max(loud, this.hist[j].rms);
    if (loud < this.gate) return null;
    if (c.t - this.lastOnset < this.minGap) return null;
    this.lastOnset = c.t;
    return { t: c.t, strength: c.flux };
  }
}

// ------------------------------------------------------------------ rhythm assessment

function median(values) {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Monotonic matching of expected times (already mapped onto the player's timeline) to
// onsets, minimising total deviation. Unmatched items cost `window`.
function matchTimes(mapped, onsets, window) {
  const n = mapped.length;
  const m = onsets.length;
  const cost = [];
  const move = [];
  for (let i = 0; i <= n; i++) {
    cost.push(new Float64Array(m + 1));
    move.push(new Uint8Array(m + 1));
  }
  const miss = window;
  const extra = window * 0.6;
  for (let i = 1; i <= n; i++) {
    cost[i][0] = i * miss;
    move[i][0] = 1;
  }
  for (let j = 1; j <= m; j++) {
    cost[0][j] = j * extra;
    move[0][j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const dev = Math.abs(onsets[j - 1] - mapped[i - 1]);
      let best = cost[i - 1][j] + miss;
      let mv = 1;
      const e = cost[i][j - 1] + extra;
      if (e < best) {
        best = e;
        mv = 2;
      }
      if (dev <= window) {
        const d = cost[i - 1][j - 1] + dev;
        if (d <= best) {
          best = d;
          mv = 3;
        }
      }
      cost[i][j] = best;
      move[i][j] = mv;
    }
  }
  const pairs = new Array(n).fill(-1);
  const extras = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const mv = move[i][j];
    if (mv === 3) {
      pairs[i - 1] = j - 1;
      i--;
      j--;
    } else if (mv === 1) {
      i--;
    } else {
      extras.push(j - 1);
      j--;
    }
  }
  extras.reverse();
  return { pairs, extras, cost: cost[n][m] };
}

// Adaptive follower: judges each note against where the player's own pulse says it should
// fall, re-anchoring as it goes. A pause therefore costs one "hesitation" instead of making
// every later note look late - which is how a listener hears it.
function followRhythm(expected, onsets, a, b0, windowFor, tolFor, beatSec) {
  const n = expected.length;
  const m = onsets.length;
  const notes = [];
  const extras = [];
  let b = b0;
  let anchorE = null; // expected time of the last note placed
  let anchorT = null; // where the pulse puts it on the player's timeline
  let prevP = -Infinity;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const p = anchorE === null ? a + b * expected[i] : anchorT + b * (expected[i] - anchorE);
    const w = windowFor(b);
    const step = i + 1 < n ? b * (expected[i + 1] - expected[i]) : Infinity;
    const pNext = p + step;

    // sounds well before this note: the last one may be this note played early
    let early = -1;
    while (j < m && onsets[j] < p - w) {
      if (early >= 0) extras.push(onsets[early]);
      early = j++;
    }
    const inWindow = j < m && onsets[j] <= p + w;
    if (early >= 0 && (inWindow || p - onsets[early] > 0.5 * (p - prevP))) {
      extras.push(onsets[early]);
      early = -1;
    }
    prevP = p;

    if (early >= 0) {
      const o = onsets[early];
      notes.push({ index: i, status: 'early', onset: o, dev: o - p, hesitation: false });
      anchorE = expected[i];
      anchorT = p; // the pulse itself has not moved
      continue;
    }
    if (j >= m) {
      notes.push({ index: i, status: 'missed', onset: null, dev: null });
      continue;
    }
    if (inWindow) {
      while (j + 1 < m && onsets[j + 1] <= p + w && Math.abs(onsets[j + 1] - p) < Math.abs(onsets[j] - p)) extras.push(onsets[j++]);
      const o = onsets[j++];
      const dev = o - p;
      notes.push({ index: i, status: Math.abs(dev) <= tolFor(b) ? 'ok' : dev < 0 ? 'early' : 'late', onset: o, dev, hesitation: false });
      if (anchorE !== null && expected[i] > anchorE) {
        const local = (o - anchorT) / (expected[i] - anchorE);
        if (local > 0.6 * b && local < 1.6 * b) b = Math.min(1.5, Math.max(0.65, b + 0.2 * (local - b)));
      }
      anchorE = expected[i];
      anchorT = p + 0.6 * dev;
      continue;
    }

    // nothing near where the note should be
    const o = onsets[j];
    if (Math.abs(o - pNext) <= w || o - p > 4 * beatSec * b) {
      // the next sound is the following note (or far too late): this one was left out
      notes.push({ index: i, status: 'missed', onset: null, dev: null });
      continue;
    }
    j++;
    // Late. Did the pulse carry on regardless (a late note), or did everything shift (a pause)?
    let hesitation = true;
    if (i + 1 < n && j < m) {
      const onGrid = Math.abs(onsets[j] - pNext);
      const shifted = Math.abs(onsets[j] - (o + step));
      hesitation = shifted < onGrid;
    } else if (o - p < 0.6 * beatSec * b) {
      hesitation = false;
    }
    notes.push({ index: i, status: 'late', onset: o, dev: o - p, hesitation });
    anchorE = expected[i];
    anchorT = hesitation ? o : p;
  }
  while (j < m) extras.push(onsets[j++]);
  extras.sort((x, y) => x - y);
  return { notes, extras };
}

function summarise(notes, extras, n) {
  const counts = { ok: 0, early: 0, late: 0, missed: 0, extra: extras.length, hesitations: 0 };
  let credit = 0;
  for (const note of notes) {
    counts[note.status]++;
    if (note.hesitation) counts.hesitations++;
    credit += note.status === 'ok' ? 1 : note.status === 'missed' ? 0 : note.hesitation ? 0.25 : 0.5;
  }
  const penalty = Math.min(0.2 * n, 0.25 * extras.length);
  return { counts, score: n ? Math.max(0, Math.min(1, (credit - penalty) / n)) : 0 };
}

// expected: note start times in seconds at the notated tempo
// onsets:   detected onset times in seconds (any origin)
// beatSec:  length of one beat at the notated tempo
// anchor:   optional - where the first note was scheduled on the onset timeline
//
// The player's own tempo and starting point are fitted first (played = a + b * expected), so
// a performance that is rhythmically right but a little slow, or shifted by audio latency,
// is not marked wrong; the tempo actually played is reported separately. Two readings are
// then compared - a strict one against that steady grid, and an adaptive one that allows
// the pulse to bend and treats a pause as a single hesitation - and the kinder is returned.
export function assessRhythm(expected, onsets, { beatSec = 1, anchor = null } = {}) {
  const n = expected.length;
  const empty = { notes: [], extras: [], offset: 0, ratio: 1, score: 0, tolerance: 0, counts: { ok: 0, early: 0, late: 0, missed: 0, extra: 0, hesitations: 0 } };
  if (!n) return empty;
  const sorted = onsets.slice().sort((x, y) => x - y);

  let minIoi = Infinity;
  for (let i = 1; i < n; i++) minIoi = Math.min(minIoi, expected[i] - expected[i - 1]);
  if (!Number.isFinite(minIoi)) minIoi = beatSec;
  const windowFor = (b) => Math.min(0.22, Math.max(0.07, 0.45 * minIoi * b));
  const tolFor = (b) => Math.min(0.11, Math.max(0.06, 0.12 * beatSec * b));

  // coarse search for tempo ratio b and offset a
  let best = null;
  if (sorted.length) {
    const anchors = [];
    for (let k = 0; k < Math.min(3, sorted.length); k++) anchors.push([0, k]);
    if (n > 1) anchors.push([1, 0]);
    anchors.push([n - 1, sorted.length - 1]);
    for (let b = 0.75; b <= 1.34; b += 0.0125) {
      const w = windowFor(b);
      for (const [ei, oi] of anchors) {
        const a = sorted[oi] - b * expected[ei];
        let j = 0;
        let hits = 0;
        let dev = 0;
        for (let i = 0; i < n; i++) {
          const target = a + b * expected[i];
          while (j < sorted.length && sorted[j] < target - w) j++;
          if (j < sorted.length && Math.abs(sorted[j] - target) <= w) {
            hits++;
            dev += Math.abs(sorted[j] - target);
            j++;
          }
        }
        let quality = hits - (0.5 * dev) / (w * Math.max(1, hits)) - 0.6 * Math.abs(Math.log(b));
        if (anchor !== null) quality -= Math.min(1.5, Math.abs(a + b * expected[0] - anchor) / (2 * beatSec));
        if (!best || quality > best.quality) best = { quality, a, b };
      }
    }
  }
  let a = best ? best.a : anchor !== null ? anchor - expected[0] : 0;
  let b = best ? best.b : 1;

  // refine with least squares on matched pairs
  let matched = matchTimes(expected.map((t) => a + b * t), sorted, windowFor(b));
  for (let pass = 0; pass < 2; pass++) {
    const xs = [];
    const ys = [];
    matched.pairs.forEach((j, i) => {
      if (j >= 0) {
        xs.push(expected[i]);
        ys.push(sorted[j]);
      }
    });
    if (xs.length >= 4 && xs[xs.length - 1] - xs[0] > 2 * beatSec) {
      const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
      const my = ys.reduce((s, v) => s + v, 0) / ys.length;
      let sxx = 0;
      let sxy = 0;
      for (let k = 0; k < xs.length; k++) {
        sxx += (xs[k] - mx) * (xs[k] - mx);
        sxy += (xs[k] - mx) * (ys[k] - my);
      }
      if (sxx > 0) {
        b = Math.min(1.4, Math.max(0.7, sxy / sxx));
        a = my - b * mx;
      }
    } else if (xs.length) {
      a = median(ys.map((y, k) => y - b * xs[k]));
    }
    matched = matchTimes(expected.map((t) => a + b * t), sorted, windowFor(b));
  }

  // reading 1: strict, against the fitted steady grid
  const tol = tolFor(b);
  const strictNotes = matched.pairs.map((j, i) => {
    if (j < 0) return { index: i, status: 'missed', onset: null, dev: null };
    const dev = sorted[j] - (a + b * expected[i]);
    return { index: i, status: Math.abs(dev) <= tol ? 'ok' : dev < 0 ? 'early' : 'late', onset: sorted[j], dev };
  });
  const strictExtras = matched.extras.map((j) => sorted[j]);
  const candidates = [{ notes: strictNotes, extras: strictExtras, ...summarise(strictNotes, strictExtras, n) }];

  // reading 2: adaptive follower, started from the fitted tempo and from the notated tempo
  const starts = [[a, b]];
  if (sorted.length) starts.push([(anchor !== null ? anchor : sorted[0]) - expected[0], 1], [sorted[0] - expected[0], 1]);
  for (const [a0, b0] of starts) {
    const f = followRhythm(expected, sorted, a0, b0, windowFor, tolFor, beatSec);
    candidates.push({ ...f, ...summarise(f.notes, f.extras, n) });
  }
  let pick = candidates[0];
  for (const c of candidates.slice(1)) if (c.score > pick.score + 1e-9) pick = c;

  // overall tempo actually played, from the first and last matched notes
  const hit = pick.notes.filter((x) => x.onset !== null);
  let ratio = b;
  if (hit.length >= 2) {
    const first = hit[0];
    const last = hit[hit.length - 1];
    const span = expected[last.index] - expected[first.index];
    if (span > 0) ratio = (last.onset - first.onset) / span;
  }
  return { notes: pick.notes, extras: pick.extras, counts: pick.counts, score: pick.score, offset: a, ratio, tolerance: tol };
}
