// Rule-based sight-reading score generator.
//
// A piece is built in three passes:
//   1. rhythm  - bars are filled from beat-sized rhythm "cells" allowed at the level, with
//                phrase structure (cadence bars, a long final note, an optional upbeat) and a
//                rhythmic motif that returns at the start of later phrases;
//   2. pitch   - a constrained random walk over scale degrees inside the hand's position or
//                range (mostly steps, leaps recovered by step in the opposite direction, no
//                augmented or diminished leaps, raised leading note in minor keys), ending
//                with a stepwise or dominant approach to the tonic;
//   3. colour  - at higher levels, a few chromatic neighbour notes.
//
// Generation is deterministic for a given (level, seed) so a piece can be replayed.

import {
  keyInfo, meterInfo, splitTicks, scalePitch, pitchToMidi, chromaticLowerNeighbour, mod, DURATIONS,
} from './theory.js';
import { levelById } from './levels.js';

export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickU(r, list) {
  return list[Math.floor(r() * list.length)];
}

function pickW(r, pairs) {
  let total = 0;
  for (const [, w] of pairs) total += w;
  let x = r() * total;
  for (const [item, w] of pairs) {
    x -= w;
    if (x <= 0) return item;
  }
  return pairs[pairs.length - 1][0];
}

// ------------------------------------------------------------------ rhythm

// Negative tick values are rests.
export const SIMPLE_CELLS = [
  { id: 'q', span: 1, d: [48] },
  { id: 'ee', span: 1, d: [24, 24] },
  { id: 'qr', span: 1, d: [-48] },
  { id: 'ssss', span: 1, d: [12, 12, 12, 12] },
  { id: 'ess', span: 1, d: [24, 12, 12] },
  { id: 'sse', span: 1, d: [12, 12, 24] },
  { id: 'e.s', span: 1, d: [36, 12] },
  { id: 're', span: 1, d: [-24, 24] },
  { id: 'trip', span: 1, d: [16, 16, 16], tuplet: true },
  { id: 'h', span: 2, d: [96] },
  { id: 'hr', span: 2, d: [-96] },
  { id: 'q.e', span: 2, d: [72, 24] },
  { id: 'sync', span: 2, d: [24, 48, 24] },
  { id: 'h.', span: 3, d: [144] },
  { id: 'w', span: 4, d: [192] },
];

export const COMPOUND_CELLS = [
  { id: 'Q', span: 1, d: [72] },
  { id: 'qe', span: 1, d: [48, 24] },
  { id: 'eee', span: 1, d: [24, 24, 24] },
  { id: 'eq', span: 1, d: [24, 48] },
  { id: 'e.se', span: 1, d: [36, 12, 24] },
  { id: 'esse', span: 1, d: [24, 12, 12, 24] },
  { id: 'Qr', span: 1, d: [-72] },
  { id: 'H', span: 2, d: [144] },
];

const IRREGULAR_OK = new Set(['q', 'ee', 'Q', 'qe', 'eee', 'eq']);
// minim-beat metres (2/2, 3/2) move at twice the crotchet speed: no semiquavers or triplets
const CUT_SKIP = new Set(['ssss', 'ess', 'sse', 'e.s', 'trip', 'sync']);

function placementOk(cell, beat, segBeats, type) {
  if (cell.span === 1) return true;
  if (cell.span === 2) return segBeats === 3 ? true : beat % 2 === 0;
  if (cell.span === 3) return beat === 0 && type === 's';
  return beat === 0 && segBeats === 4;
}

// Fill `nBeats` beats of one type. `st` carries rest bookkeeping across the bar.
function fillBeats(r, type, nBeats, segBeats, startBeat, weights, st, irregular, cut = false) {
  const cells = type === 's' ? SIMPLE_CELLS : COMPOUND_CELLS;
  const out = [];
  let b = 0;
  while (b < nBeats) {
    const options = [];
    for (const c of cells) {
      const w = (weights && weights[c.id]) || 0;
      if (!w || c.span > nBeats - b) continue;
      if (irregular && !IRREGULAR_OK.has(c.id)) continue;
      if (cut && CUT_SKIP.has(c.id)) continue;
      if (!placementOk(c, startBeat + b, segBeats, type)) continue;
      const startsWithRest = c.d[0] < 0;
      if (startsWithRest && (st.noRest || st.lastWasRest || st.restsInBar >= 1 || st.first)) continue;
      options.push([c, w]);
    }
    const cell = options.length ? pickW(r, options) : { id: type === 's' ? 'q' : 'Q', span: 1, d: [type === 's' ? 48 : 72] };
    for (const d of cell.d) {
      out.push({ ticks: Math.abs(d), rest: d < 0, tuplet: !!cell.tuplet, tie: false });
    }
    if (cell.d[0] < 0) st.restsInBar++;
    st.lastWasRest = cell.d[cell.d.length - 1] < 0;
    st.first = false;
    st.lastCell = { cell, at: out.length - cell.d.length };
    b += cell.span;
  }
  return out;
}

function genBar(r, meter, level, flags) {
  const st = { noRest: !!flags.noRest, lastWasRest: !!flags.prevRest, restsInBar: 0, first: !!flags.first, lastCell: null };
  const events = [];
  for (const seg of meter.segments) {
    const weights = seg.type === 's' ? level.rhythm.simple : level.rhythm.compound;
    const part = fillBeats(r, seg.type, seg.beats, seg.beats, 0, weights, st, meter.irregular, meter.den === 2);
    if (st.lastCell) st.lastCell.at += events.length;
    events.push(...part);
  }
  if (flags.cadence && st.lastCell && st.lastCell.cell.span === 1) {
    // End a phrase on a plain beat-long note so the cadence can be heard.
    const lastType = meter.segments[meter.segments.length - 1].type;
    events.splice(st.lastCell.at, events.length - st.lastCell.at, {
      ticks: lastType === 's' ? 48 : 72, rest: false, tuplet: false, tie: false,
    });
  }
  // a breath before the next phrase: the cadence note is held for a beat (or more), then a rest
  if (flags.cadence && flags.breath && events.length >= 2) {
    const last = events[events.length - 1];
    const prev = events[events.length - 2];
    if (!last.rest && !last.tuplet && !prev.rest && !prev.tuplet && prev.ticks >= 48 && (last.ticks === 48 || last.ticks === 72)) {
      events[events.length - 1] = { ticks: last.ticks, rest: true, tuplet: false, tie: false };
    }
  }
  return events;
}

function genFinalBar(r, meter, level, pickupTicks) {
  const total = meter.barTicks - pickupTicks;
  const seg = meter.segments[0];
  const lead = [];
  let tail = total;
  if (pickupTicks === 0 && meter.segments.length === 1 && r() < 0.5) {
    const st = { noRest: true, lastWasRest: false, restsInBar: 0, first: false, lastCell: null };
    if (seg.type === 's' && seg.beats >= 3) {
      lead.push(...fillBeats(r, 's', seg.beats - 2, seg.beats, 0, level.rhythm.simple, st, meter.irregular, meter.den === 2));
      tail = 96;
    } else if (seg.type === 'c' && seg.beats >= 2) {
      lead.push(...fillBeats(r, 'c', seg.beats - 1, seg.beats, 0, level.rhythm.compound, st, meter.irregular));
      tail = 72;
    }
  }
  const parts = splitTicks(tail, meter);
  const events = lead.slice();
  parts.forEach((ticks, i) => events.push({ ticks, rest: false, tuplet: false, tie: i < parts.length - 1 }));
  return events;
}

function phrasePlan(bars) {
  const unit = bars <= 6 ? 2 : 4;
  const plan = [];
  let left = bars;
  while (left > 0) {
    plan.push(Math.min(unit, left));
    left -= unit;
  }
  return plan;
}

// ------------------------------------------------------------------ range

const BOUNDS = { R: [57, 84], L: [36, 64] }; // absolute MIDI limits per hand (A3-C6, C2-E4)
const FIVE_BOUNDS = { R: [59, 81], L: [40, 62] };
const TARGET = { R: 69, L: 50 }; // where the middle of the hand's range should sit

function chooseWindow(key, hand, shapes, bounds, clip) {
  let best = null;
  for (let oct = 1; oct <= 5; oct++) {
    for (const [slo, shi] of shapes) {
      let lo = slo;
      let hi = shi;
      const m = (d) => pitchToMidi(scalePitch(key, oct, d));
      if (clip) {
        while (lo < hi && m(lo) < bounds[0]) lo++;
        while (hi > lo && m(hi) > bounds[1]) hi--;
        if (hi - lo < 6) continue;
        if (lo > 0 || hi < 0) continue; // must still contain the tonic
      } else if (m(lo) < bounds[0] || m(hi) > bounds[1]) {
        continue;
      }
      const centre = (m(lo) + m(hi)) / 2;
      const score = Math.abs(centre - TARGET[hand]) + (hi - lo < shi - slo ? 2 : 0);
      if (!best || score < best.score) best = { score, lo, hi, oct };
    }
  }
  return best;
}

// ------------------------------------------------------------------ pitch

const INTERVAL_SIZES = { 0: [0], 1: [1, 2], 2: [3, 4], 3: [5], 4: [7], 5: [8, 9], 7: [12] };
const DELTAS = [-7, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 7];

function makeWalker(r, key, level, win) {
  const midiOf = (d) => pitchToMidi(scalePitch(key, win.oct, d));
  const centre = (win.lo + win.hi) / 2;

  function legalMoves(prev, lastDelta, prevWasRepeat) {
    const out = [];
    for (const delta of DELTAS) {
      const size = Math.abs(delta);
      let w = level.intervals[size] || 0;
      if (!w) continue;
      const d = prev + delta;
      if (d < win.lo || d > win.hi) continue;
      if (delta === 0 && prevWasRepeat) continue; // never three of the same note in a row
      const semis = Math.abs(midiOf(d) - midiOf(prev));
      if (!INTERVAL_SIZES[size].includes(semis)) continue; // no augmented / diminished moves
      if (Math.abs(lastDelta) >= 3) {
        // a leap is followed by motion back inside it
        if (Math.sign(delta) === Math.sign(lastDelta) && size >= 2) continue;
        if (Math.sign(delta) === -Math.sign(lastDelta) && size === 1) w *= 4;
      } else if (Math.abs(lastDelta) === 2 && Math.sign(delta) === Math.sign(lastDelta) && size >= 3) {
        w *= 0.3;
      }
      if (size === 1 && delta === lastDelta) w *= 1.5; // scale runs
      if ((d - prev) * (centre - prev) > 0) w *= 1.25; // gentle pull to the middle of the range
      if (key.mode === 'minor' && mod(prev, 7) === 6 && delta === 1) w *= 5; // leading note resolves
      out.push([d, w]);
    }
    return out;
  }

  function fallback(prev) {
    const dir = prev < centre ? 1 : -1;
    for (const d of [prev + dir, prev - dir, prev + 2 * dir, prev - 2 * dir]) {
      if (d < win.lo || d > win.hi) continue;
      const size = Math.abs(d - prev);
      if (INTERVAL_SIZES[size].includes(Math.abs(midiOf(d) - midiOf(prev)))) return d;
    }
    return prev;
  }

  // Degrees from which the piece can still end properly in k more notes (k = 1 is the
  // penultimate note). Used to steer the last few notes towards a clean cadence.
  const tonics = [];
  for (let t = win.lo; t <= win.hi; t++) if (mod(t, 7) === 0) tonics.push(t);
  const targets = new Map();
  for (const t of tonics) {
    for (const [c, w] of [[t - 1, 3], [t + 1, 3], [t - 3, level.intervals[3] ? 1 : 0], [t + 4, level.intervals[4] ? 0.6 : 0]]) {
      if (w && c >= win.lo && c <= win.hi) targets.set(c, Math.max(w, targets.get(c) || 0));
    }
  }
  const endSets = [null, new Set(targets.keys())];
  for (let k = 2; k <= 6; k++) {
    const set = new Set();
    for (let d = win.lo; d <= win.hi; d++) {
      if (legalMoves(d, 0, false).some(([n]) => n !== d && endSets[k - 1].has(n))) set.add(d);
    }
    endSets.push(set);
  }
  const steer = (moves, fromEnd) => {
    if (fromEnd < 1 || fromEnd >= endSets.length) return moves;
    const kept = moves.filter(([d]) => endSets[fromEnd].has(d));
    return kept.length ? kept : moves;
  };

  return {
    midiOf,
    tonics,
    strained: false,
    // `after`: the last note of the previous phrase when the same hand carries on, so the
    // new phrase starts within a leap the level allows
    start(fromEnd, after = null) {
      let options = [];
      for (let d = win.lo; d <= win.hi; d++) {
        const m = mod(d, 7);
        if (m !== 0 && m !== 2 && m !== 4) continue;
        let w = (m === 0 ? 4 : 1.5) * Math.exp(-Math.abs(d - centre) / 3);
        if (after !== null) {
          const semis = Math.abs(midiOf(d) - after);
          if (!allowedSemitones(level).has(semis)) continue;
          w *= Math.exp(-semis / 4);
        }
        options.push([d, w]);
      }
      options = steer(options, fromEnd);
      return pickW(r, options);
    },
    next(prev, lastDelta, prevWasRepeat, cadence, fromEnd) {
      let moves = steer(legalMoves(prev, lastDelta, prevWasRepeat), fromEnd);
      if (cadence) moves = moves.map(([d, w]) => [d, [1, 4].includes(mod(d, 7)) ? w * 5 : w]);
      if (moves.length) return pickW(r, moves);
      this.strained = true;
      return fallback(prev);
    },
    penultimate(prev, lastDelta, prevWasRepeat) {
      if (prev === null) {
        const list = [...targets.entries()].map(([d, w]) => [d, w * Math.exp(-Math.abs(d - centre) / 2)]);
        return pickW(r, list);
      }
      const moves = legalMoves(prev, lastDelta, prevWasRepeat).filter(([d]) => targets.has(d)).map(([d, w]) => [d, w * targets.get(d)]);
      if (moves.length) return pickW(r, moves);
      this.strained = true;
      let best = null;
      for (const d of targets.keys()) {
        if (best === null || Math.abs(d - prev) < Math.abs(best - prev)) best = d;
      }
      return best;
    },
    final(pen) {
      for (const t of [pen + 1, pen - 1, pen + 3, pen - 4]) {
        if (mod(t, 7) === 0 && t >= win.lo && t <= win.hi) return t;
      }
      this.strained = true;
      return this.nearestTonic(pen);
    },
    nearestTonic(to) {
      let best = tonics[0];
      for (const t of tonics) if (Math.abs(t - to) < Math.abs(best - to)) best = t;
      return best;
    },
    centre,
  };
}

// ------------------------------------------------------------------ harmony

// From Grade 3 the hand that is not playing the melody accompanies it. The melody is written
// first; chords are then chosen to fit it (one per bar, or one per half bar at higher grades)
// by a small dynamic programme that rewards chord tones on strong beats and good progressions,
// and fixes the cadences (V-I at the end, I or V at the end of an inner phrase).

const CHORD_ROOTS = { major: [0, 1, 3, 4, 5], minor: [0, 3, 4, 5] }; // I ii IV V vi / i iv V VI
const PROGRESSION = { // root motion preference, from -> to
  0: { 0: -0.3, 1: 0.6, 3: 1, 4: 1, 5: 0.7 },
  1: { 0: -0.6, 1: -0.3, 3: 0.1, 4: 1.3, 5: 0 },
  3: { 0: 0.7, 1: 0.5, 3: -0.3, 4: 1.3, 5: -0.2 },
  4: { 0: 1.5, 1: -1, 3: -0.8, 4: -0.3, 5: 0.8 },
  5: { 0: 0.1, 1: 0.9, 3: 1, 4: 0.6, 5: -0.3 },
};

function chordFit(span, root, slots, meter, measureStart, v7) {
  const tones = [root, root + 2, root + 4].map((d) => mod(d, 7));
  const end = span.start + span.len;
  let s = 0;
  for (const sl of slots) {
    const overlap = Math.min(end, sl.end) - Math.max(span.start, sl.start);
    if (overlap <= 0) continue;
    const at = sl.start - measureStart;
    const held = sl.start <= span.start; // sounding as the chord arrives
    const strong = held || meter.beatStarts.includes(at);
    const w = (overlap / 48) * (held ? 1.6 : strong ? 1.2 : 0.7);
    if (sl.chromatic) {
      s -= 0.1 * w;
      continue;
    }
    const dm = mod(sl.deg, 7);
    if (tones.includes(dm)) s += w;
    else if (v7 && root === 4 && dm === 3) s += 0.4 * w;
    else s -= overlap <= 24 && !held ? 0.25 * w : 0.9 * w;
  }
  return s;
}

function harmonise(spans, slots, key, meter, measures, { lastPhrase, firstPhrase, v7 }) {
  const roots = CHORD_ROOTS[key.mode];
  const n = spans.length;
  const allowed = (i, c) => {
    const sp = spans[i];
    if (sp.role === 'final') return c === 0;
    if (sp.role === 'lead') return c === 4;
    if (lastPhrase && i === n - 2 && spans[n - 1].role === 'final' && spans[n - 1].whole) return c === 4;
    if (!lastPhrase && i === n - 1) return c === 0 || c === 4;
    return true;
  };
  const bonus = (i, c) => {
    let b = 0;
    if (i === 0 && c === 0) b += firstPhrase ? 2 : 0.8;
    if (!lastPhrase && i === n - 1) b += 0.6;
    if (lastPhrase && i === n - 2 && spans[n - 1].role === 'lead' && (c === 1 || c === 3)) b += 0.8; // pre-dominant
    return b;
  };
  const fit = spans.map((sp) => roots.map((c) => chordFit(sp, c, slots, meter, measures[sp.mi].start, v7)));
  let best = roots.map((c, k) => (allowed(0, c) ? fit[0][k] + bonus(0, c) : -Infinity));
  const back = [];
  for (let i = 1; i < n; i++) {
    const next = [];
    const bk = [];
    roots.forEach((c, k) => {
      let bv = -Infinity;
      let bj = 0;
      if (allowed(i, c)) {
        roots.forEach((pc, j) => {
          const sameBar = spans[i].mi === spans[i - 1].mi;
          const v = best[j] + PROGRESSION[pc][c] - (pc === c && sameBar ? 1.5 : 0);
          if (v > bv) {
            bv = v;
            bj = j;
          }
        });
      }
      next.push(bv + fit[i][k] + bonus(i, c));
      bk.push(bj);
    });
    back.push(bk);
    best = next;
  }
  let k = best.indexOf(Math.max(...best));
  const out = [roots[k]];
  for (let i = n - 2; i >= 0; i--) {
    k = back[i][k];
    out.unshift(roots[k]);
  }
  return out;
}

// ------------------------------------------------------------------ accompaniment

// Figures: each fills one harmonic span from its beats.
//   hold / holdDyad / holdTriad - one sustained bass note, dyad or chord
//   beats      - a note (LH) or dyad (RH) on every beat
//   rootFifth  - bass alternating root and fifth on the beats
//   oompah     - bass on the first beat, dyads on the others (waltz in 3/4, march in 2/4)
//   block      - a chord every two beats
//   lilt       - compound time: crotchet bass + quaver dyad in each beat
//   alberti    - broken chord in quavers, low-high-middle-high
//   arpeggio   - rising broken chord in quavers
//   walking    - crotchet bass line moving by step towards the next chord
//   beatsRest / blockRest - as beats / block chords on each beat, with a rest on the last beat
//   pulse      - compound time: a chord and a quaver rest in each beat
//   pedal      - two voices in the left hand: the bass held through the chord (stems down) under
//                off-beat chords (stems up)
const FIGURE_OK = {
  hold: () => true,
  holdDyad: () => true,
  holdTriad: (m, hand) => hand === 'L',
  beats: () => true,
  rootFifth: (m, hand) => hand === 'L',
  oompah: (m, hand) => hand === 'L' && !m.compound && !m.irregular,
  block: (m) => !m.irregular && m.key !== '3/8',
  lilt: (m) => m.compound,
  alberti: (m, hand) => hand === 'L' && !m.irregular,
  arpeggio: (m, hand) => hand === 'L' && !m.irregular,
  walking: (m, hand) => hand === 'L' && !m.compound && !m.irregular,
  beatsRest: (m) => !m.irregular && m.beats.length >= 2,
  blockRest: (m) => !m.irregular && m.beats.length >= 2,
  pulse: (m) => m.compound,
  pedal: (m, hand) => hand === 'L' && !m.irregular,
};

function restEvent(ticks, hidden = false) {
  return { ticks, rest: true, tuplet: false, tie: false, pitch: null, midi: null, chord: [], midis: [], ...(hidden ? { hidden: true } : {}) };
}

const LH_BASS = [40, 55]; // E2-G3
const LH_TOP = 60; // the accompanying left hand stays at or below middle C
const RH_ACC = [60, 79];

function accEvent(ticks, degs, key, tie = false) {
  const chord = [...new Set(degs)].sort((a, b) => a - b).map((d) => scalePitch(key, 0, d));
  const midis = chord.map(pitchToMidi);
  return { ticks, rest: false, tuplet: false, tie, chord, midis, pitch: chord[0], midi: midis[0] };
}

function spanBeats(meter, start, len) {
  const out = [];
  meter.beatStarts.forEach((b, i) => {
    if (b >= start && b < start + len) out.push(meter.beats[i]);
  });
  return out;
}

// Chooses where each chord sits for the accompanying hand (bass note and an upper dyad),
// keeping clear of the melody and moving smoothly from the previous chord.
function voiceSpans(spans, roots, slots, key, hand) {
  const midiAt = (d) => pitchToMidi(scalePitch(key, 0, d));
  const place = (pc, lo, hi, target) => {
    let best = null;
    for (let d = pc; d < 70; d += 7) {
      const m = midiAt(d);
      if (m < lo || m > hi) continue;
      if (best === null || Math.abs(m - target) < Math.abs(midiAt(best) - target)) best = d;
    }
    return best;
  };
  let prevBass = 47;
  let prevCentre = hand === 'L' ? 55 : 67;
  return spans.map((sp, i) => {
    const root = roots[i];
    const tones = [root, root + 2, root + 4].map((d) => mod(d, 7));
    const mel = slots.filter((s) => s.start < sp.start + sp.len && s.end > sp.start).map((s) => pitchToMidi(s.pitch));
    const melMin = mel.length ? Math.min(...mel) : hand === 'L' ? 62 : 52;
    const melMax = mel.length ? Math.max(...mel) : hand === 'L' ? 62 : 52;
    const v = { root, bass: null, dyad: [], fifth: null, third: null, octave: null, low5: null };
    let lo;
    let hi;
    if (hand === 'L') {
      // leave room for a dyad between the bass and the melody when possible
      v.bass = place(mod(root, 7), LH_BASS[0], Math.min(LH_BASS[1], melMin - 9), prevBass);
      if (v.bass === null) v.bass = place(mod(root, 7), 36, Math.min(LH_BASS[1], melMin - 4), prevBass);
      if (v.bass === null) v.bass = place(mod(root, 7), 36, melMin - 1, prevBass);
      prevBass = midiAt(v.bass);
      lo = midiAt(v.bass) + 3;
      hi = Math.min(LH_TOP, melMin - 1);
    } else {
      lo = Math.max(RH_ACC[0], melMax + 1);
      hi = RH_ACC[1];
    }
    const ups = [];
    for (let d = 0; d < 70; d++) {
      if (!tones.includes(mod(d, 7))) continue;
      const m = midiAt(d);
      if (m >= lo && m <= hi) ups.push(d);
    }
    let bestPair = null;
    for (let a = 0; a < ups.length; a++) {
      for (let b = a + 1; b < ups.length; b++) {
        const gap = midiAt(ups[b]) - midiAt(ups[a]);
        if (gap < 3 || gap > 9 || mod(ups[a], 7) === mod(ups[b], 7)) continue;
        const hasThird = [ups[a], ups[b]].some((d) => mod(d - root, 7) === 2);
        const hasRoot = [ups[a], ups[b]].some((d) => mod(d - root, 7) === 0);
        const centre = (midiAt(ups[a]) + midiAt(ups[b])) / 2;
        const score = 0.5 * Math.abs(centre - prevCentre) + (hasThird ? 0 : 4) + (hand === 'L' && hasRoot ? 1.5 : 0);
        if (!bestPair || score < bestPair.score) bestPair = { score, pair: [ups[a], ups[b]] };
      }
    }
    if (bestPair) {
      v.dyad = bestPair.pair;
      prevCentre = (midiAt(v.dyad[0]) + midiAt(v.dyad[1])) / 2;
    }
    if (hand === 'L') {
      v.fifth = ups.find((d) => mod(d - root, 7) === 4) ?? null;
      v.third = ups.find((d) => mod(d - root, 7) === 2) ?? null;
      v.octave = midiAt(v.bass + 7) <= hi ? v.bass + 7 : null;
      v.low5 = midiAt(v.bass - 3) >= 36 ? v.bass - 3 : null;
    } else if (!v.dyad.length && ups.length) {
      v.dyad = [ups[0]];
    }
    return v;
  });
}

function figureEvents(style, sp, v, nextV, meter, key, hand, triads) {
  const beats = spanBeats(meter, sp.start - sp.barStart, sp.len);
  const ev = (t, degs) => accEvent(t, degs, key);
  const upper = v.dyad.length ? v.dyad : [v.fifth ?? v.third ?? v.bass].filter((d) => d !== null);
  const blockChord = hand === 'R' ? upper : triads && v.dyad.length === 2 ? [v.bass, ...v.dyad] : [v.bass, v.fifth ?? upper[upper.length - 1]].filter((d) => d !== null);
  const bassOrDyad = hand === 'R' ? upper : [v.bass];
  const hold = (degs) => {
    const parts = splitTicks(sp.len, meter);
    return parts.map((t, i) => accEvent(t, degs, key, i < parts.length - 1));
  };
  const out = [];
  if (hand === 'L' && !v.dyad.length && style === 'holdTriad') style = 'holdDyad';
  if (hand === 'L' && !v.dyad.length && ['oompah', 'lilt', 'alberti', 'arpeggio', 'pedal'].includes(style)) {
    style = meter.compound || meter.irregular ? 'beats' : 'rootFifth';
  }
  switch (style) {
    case 'hold':
      return hold(bassOrDyad);
    case 'holdDyad':
      return hold(hand === 'R' ? upper : [v.bass, v.fifth ?? v.third ?? upper[0]]);
    case 'holdTriad':
      return hold(blockChord);
    case 'beats':
      return beats.map((b) => ev(b, bassOrDyad));
    case 'rootFifth':
      return beats.map((b, i) => ev(b, [i % 2 && v.low5 !== null ? v.low5 : i % 2 && v.fifth !== null ? v.fifth : v.bass]));
    case 'oompah':
      return beats.map((b, i) => ev(b, i === 0 ? [v.bass] : i === 2 && beats.length === 4 ? [v.low5 ?? v.bass] : upper));
    case 'beatsRest':
      return beats.map((b, i) => (i === beats.length - 1 && beats.length >= 2 ? restEvent(b) : ev(b, bassOrDyad)));
    case 'blockRest':
      if (beats.length < 2) return beats.map((b) => ev(b, blockChord));
      return beats.map((b, i) => (i === beats.length - 1 ? restEvent(b) : ev(b, i === 0 || hand === 'R' ? blockChord : upper)));
    case 'pulse':
      for (const b of beats) {
        if (b === 72) out.push(ev(48, blockChord), restEvent(24));
        else out.push(ev(b, blockChord));
      }
      return out;
    case 'pedal': {
      // the off-beat chords; the held bass is returned alongside as the second voice
      for (const b of beats) {
        if (b === 72) out.push(restEvent(24), ev(48, upper));
        else out.push(restEvent(b / 2), ev(b / 2, upper));
      }
      out.voice2 = hold([v.bass]);
      return out;
    }
    case 'block': {
      let i = 0;
      while (i < beats.length) {
        const take = beats[i] >= 72 ? 1 : beats.length - i === 3 ? 3 : Math.min(2, beats.length - i);
        const t = beats.slice(i, i + take).reduce((a, b) => a + b, 0);
        out.push(ev(t, blockChord));
        i += take;
      }
      return out;
    }
    case 'lilt':
      for (const b of beats) {
        if (hand === 'R') out.push(ev(b, upper));
        else out.push(ev(48, [v.bass]), ev(24, upper));
      }
      return out;
    case 'alberti':
    case 'arpeggio': {
      const lo = v.bass;
      const mid = v.dyad[0] ?? v.third ?? v.fifth ?? lo;
      const top = v.dyad[1] ?? v.fifth ?? mid;
      const oct = v.octave !== null && v.octave !== top ? v.octave : mid;
      const cycle = style === 'alberti' ? [lo, top, mid, top] : [lo, mid, top, oct, top, mid];
      let k = 0;
      for (const b of beats) {
        if (b === 72) {
          const seq = style === 'alberti' ? [lo, top, mid] : [lo, top, oct];
          for (const d of seq) out.push(ev(24, [d]));
        } else if (b === 96) {
          for (let j = 0; j < 4; j++) out.push(ev(24, [cycle[k++ % cycle.length]]));
        } else {
          out.push(ev(24, [cycle[k++ % cycle.length]]), ev(24, [cycle[k++ % cycle.length]]));
        }
      }
      return out;
    }
    case 'walking': {
      let d = v.bass;
      const target = nextV ? nextV.bass : v.bass;
      beats.forEach((b, i) => {
        if (i > 0) {
          const left = beats.length - i;
          const dist = target - d;
          if (Math.abs(dist) >= 2 && Math.abs(dist) <= left + 2) d += Math.sign(dist);
          else d = i % 2 ? v.third ?? v.fifth ?? v.bass : v.bass;
        }
        out.push(ev(b, [d]));
      });
      return out;
    }
    default:
      return hold(bassOrDyad);
  }
}

// Adds an accompaniment to every bar of a hands-together phrase.
function accompany(r, level, key, meter, measures, slots, phrase, accHand, { lastPhrase, firstPhrase }) {
  const bars = measures.map((m, mi) => ({ m, mi })).filter(({ m }) => m.phrase === phrase && !m.pickup);
  const mine = slots.filter((s) => s.phrase === phrase);
  const finalSlot = slots[slots.length - 1];
  const halvable = ['4/4', '2/2', '6/8', '12/8'].includes(meter.key) && level.harmony2;
  const spans = [];
  for (const { m, mi } of bars) {
    const isFinal = lastPhrase && mi === measures.length - 1;
    if (isFinal) {
      const lead = finalSlot.measure === mi ? finalSlot.start - m.start : 0;
      if (lead > 0) spans.push({ mi, barStart: m.start, start: m.start, len: lead, role: 'lead' });
      spans.push({ mi, barStart: m.start, start: m.start + lead, len: m.ticks - lead, role: 'final', whole: lead === 0 });
    } else if (halvable && r() < level.harmony2) {
      const half = meter.barTicks / 2;
      spans.push({ mi, barStart: m.start, start: m.start, len: half }, { mi, barStart: m.start, start: m.start + half, len: half });
    } else {
      spans.push({ mi, barStart: m.start, start: m.start, len: m.ticks });
    }
  }
  if (!spans.length) return;
  let roots = harmonise(spans, mine, key, meter, measures, { lastPhrase, firstPhrase, v7: level.id >= 5 });
  // two equal chords in one bar are written as one
  for (let i = spans.length - 1; i > 0; i--) {
    if (spans[i].mi === spans[i - 1].mi && roots[i] === roots[i - 1] && !spans[i].role) {
      spans[i - 1].len += spans[i].len;
      spans.splice(i, 1);
      roots = roots.filter((_, k) => k !== i);
    }
  }
  const voicing = voiceSpans(spans, roots, mine, key, accHand);
  const options = Object.entries(level.acc).filter(([id]) => FIGURE_OK[id](meter, accHand));
  const style = options.length ? pickW(r, options) : 'hold';
  const triads = !!level.acc.holdTriad;
  for (const { mi } of bars) measures[mi].acc = { hand: accHand, events: [], chords: [], figs: [] };
  spans.forEach((sp, i) => {
    const acc = measures[sp.mi].acc;
    acc.chords.push({ at: sp.start - sp.barStart, len: sp.len, root: roots[i] });
    let fig = style;
    if (sp.role === 'final') fig = level.id >= 4 ? (triads ? 'holdTriad' : 'holdDyad') : 'hold';
    else if (sp.role === 'lead' && !['beats', 'hold', 'holdDyad', 'block', 'lilt'].includes(style)) fig = 'beats';
    const evs = figureEvents(fig, sp, voicing[i], voicing[i + 1], meter, key, accHand, triads);
    acc.figs.push({ from: acc.events.length, to: acc.events.length + evs.length, fig });
    acc.events.push(...evs);
    if (style === 'pedal') {
      // every span of the bar fills the second voice, with hidden rests where it is silent
      acc.events2 = acc.events2 || [];
      acc.events2.push(...(evs.voice2 || splitTicks(sp.len, meter).map((t) => restEvent(t, true))));
    }
  });
  for (const { mi } of bars) {
    const acc = measures[mi].acc;
    if (acc.events2 && !acc.events2.some((e) => !e.rest)) delete acc.events2;
  }
}

// ------------------------------------------------------------------ expression

const CHARACTER = {
  slow: { en: ['Gently', 'Calmly', 'Flowing', 'Peacefully', 'Smoothly'], enMinor: ['Sadly', 'Wistfully', 'Thoughtfully', 'Flowing'], it: ['Andante', 'Cantabile', 'Tranquillo', 'Dolce', 'Espressivo'] },
  mid: { en: ['With movement', 'Steadily', 'Gracefully', 'Moderately'], enMinor: ['With movement', 'Mysteriously', 'Steadily'], it: ['Moderato', 'Andantino', 'Grazioso', 'Con moto'] },
  fast: { en: ['Cheerfully', 'Playfully', 'Brightly', 'Lively'], enMinor: ['Boldly', 'Restlessly', 'With energy'], it: ['Allegretto', 'Allegro moderato', 'Giocoso', 'Leggiero'] },
};
const SMOOTH = new Set(['Gently', 'Calmly', 'Flowing', 'Peacefully', 'Smoothly', 'Sadly', 'Wistfully', 'Thoughtfully', 'Andante', 'Cantabile', 'Tranquillo', 'Dolce', 'Espressivo', 'Gracefully', 'Grazioso']);
const CRISP = new Set(['Cheerfully', 'Playfully', 'Brightly', 'Lively', 'Giocoso', 'Leggiero', 'Boldly', 'With energy']);
const SOFT = new Set(['Gently', 'Calmly', 'Peacefully', 'Sadly', 'Wistfully', 'Tranquillo', 'Dolce', 'Mysteriously', 'Thoughtfully']);
const LOUD = new Set(['Boldly', 'With energy', 'Brightly', 'Lively', 'Allegro moderato', 'Restlessly']);

function addExpression(r, level, key, meter, tempo, plan, slots, measures) {
  const ex = level.expr;
  if (!ex) return null;
  const out = { character: null, dynamics: [], hairpins: [], slurs: [], artics: [], texts: [] };
  // words sit between the staves, like the dynamics: below the treble, above the bass
  const word = (slot, text) => out.texts.push({ ref: slot.refs[0], text, pos: slot.hand === 'R' ? 'below' : 'above' });
  const [lo, hi] = tempoRange(level, meter);
  const frac = hi > lo ? (tempo - lo) / (hi - lo) : 0.3;
  const mood = frac < 0.2 ? 'slow' : frac < 0.42 ? 'mid' : 'fast';
  if (ex.character) {
    const words = CHARACTER[mood];
    const list = ex.italian && r() < ex.italian ? words.it : key.mode === 'minor' && r() < 0.6 ? words.enMinor : words.en;
    out.character = pickU(r, list);
  }
  const ch = out.character || '';
  const pal = ex.dyn;
  const soft = SOFT.has(ch) || (mood === 'slow' && !LOUD.has(ch));
  const loud = LOUD.has(ch);
  const openWant = soft ? ['p', 'mp'] : loud ? ['mf', 'f'] : ['mp', 'mf', 'f'];
  const opening = pickU(r, pal.filter((d) => openWant.includes(d)).length ? pal.filter((d) => openWant.includes(d)) : pal);
  const style = ex.styles ? ex.styles : SMOOTH.has(ch) ? [['legato', 3], ['mixed', 1], ['detached', 0.15]] : CRISP.has(ch) ? [['detached', 2], ['mixed', 2], ['legato', 0.4]] : [['mixed', 2], ['legato', 1.2], ['detached', 1]];
  const pieceStyle = pickW(r, style);

  const phrases = plan.map((_, p) => slots.filter((s) => s.phrase === p));
  let cur = opening;
  const lastP = phrases.length - 1;
  phrases.forEach((mine, p) => {
    if (!mine.length) return;
    // dynamics: the opening, then a change at some phrase starts
    if (p === 0) {
      out.dynamics.push({ ref: mine[0].refs[0], mark: cur });
    } else if (r() < ex.change) {
      const i = pal.indexOf(cur);
      const opts = pal.map((d, k) => [d, k === i ? 0 : Math.abs(k - i) > 2 ? 0 : (p === lastP && k < i ? 1.6 : 1) * (Math.abs(k - i) === 2 ? 1 : 1.4)]).filter(([, w]) => w > 0);
      if (opts.length) {
        cur = pickW(r, opts);
        out.dynamics.push({ ref: mine[0].refs[0], mark: cur });
      }
    }
    // a change of dynamic half way through a long phrase (an echo, or a phrase that builds)
    if (ex.midChange && mine.length >= 6 && r() < ex.midChange) {
      const at = mine.find((s) => !s.handover && s.measure >= mine[0].measure + 2);
      const i = pal.indexOf(cur);
      const opts = [pal[i - 1], pal[i + 1]].filter(Boolean);
      if (at && opts.length && at !== mine[mine.length - 1]) {
        cur = pickU(r, opts);
        out.dynamics.push({ ref: at.refs[0], mark: cur });
      }
    }
    // hairpins: grow towards the phrase's high point, fall away to its cadence
    if (mine.length >= 4 && r() < ex.hairpin) {
      let peak = 1;
      for (let i = 1; i < mine.length - 1; i++) if (pitchToMidi(mine[i].pitch) > pitchToMidi(mine[peak].pitch)) peak = i;
      const kind = pickW(r, [['both', 1.2], ['cresc', 1], ['dim', p === lastP ? 1.6 : 0.8]]);
      if (kind !== 'dim') {
        let from = 0;
        while (from < peak && (mine[from].handover || mine[from].measure < mine[peak].measure - 1)) from++;
        if (peak - from >= 2) {
          if (ex.words && r() < ex.words) word(mine[from], pickU(r, ['cresc.', 'cresc.', 'cresc. poco a poco']));
          else out.hairpins.push({ type: 'cresc', from: mine[from].refs[0], to: mine[peak].refs[0] });
        }
      }
      if (kind !== 'cresc') {
        const last = mine.length - 1;
        let from = kind === 'both' ? peak : Math.max(1, peak);
        while (from < last && mine[from].measure < mine[last].measure - 1) from++;
        if (last - from >= 2) {
          if (ex.words && r() < ex.words) word(mine[from], 'dim.');
          else out.hairpins.push({ type: 'dim', from: mine[from].refs[0], to: mine[last].refs[0] });
        }
      }
    }
    // articulation
    if (r() < ex.artic) {
      const st = r() < 0.75 ? pieceStyle : pickW(r, style);
      const gapAfter = (i) => i === mine.length - 1 || mine[i + 1].start !== mine[i].end;
      const plain = (s) => s.events.length === 1 && !s.events[0].tuplet;
      const marked = new Set();
      if (st === 'legato') {
        let group = [];
        const startBar = mine[0].measure;
        const flush = () => {
          if (group.length >= 2) out.slurs.push({ notes: group.map((s) => s.refs[0]) });
          group = [];
        };
        mine.forEach((s, i) => {
          if (s.handover) return;
          if (group.length && Math.floor((s.measure - startBar) / 2) !== Math.floor((group[0].measure - startBar) / 2)) flush();
          group.push(s);
          if (gapAfter(i)) flush();
        });
        flush();
      } else {
        let run = [];
        const flush = () => {
          if (run.length >= 2 && st === 'mixed') {
            out.slurs.push({ notes: run.map((s) => s.refs[0]) });
            run.forEach((s) => marked.add(s));
          }
          run = [];
        };
        mine.forEach((s, i) => {
          if (s.handover) return;
          const short = s.end - s.start <= 24;
          if (short && run.length && run[0].measure === s.measure && run[run.length - 1].end === s.start) run.push(s);
          else {
            flush();
            if (short) run.push(s);
          }
          if (gapAfter(i)) flush();
        });
        flush();
        const want = st === 'detached' ? 0.6 : 0.5;
        mine.forEach((s, i) => {
          const d = s.end - s.start;
          if (i === mine.length - 1 || marked.has(s) || !plain(s) || s.handover) return;
          const ok = st === 'detached' ? (d <= 48 && d !== 36 && (level.id >= 6 || d >= 24)) : d === 48 || (meter.compound && d === 24 && !marked.has(s));
          if (ok && r() < want) {
            out.artics.push({ ref: s.refs[0], type: 'a.' });
            marked.add(s);
          }
        });
      }
      // tenuto on a long note or two
      if (ex.tenuto && r() < ex.tenuto) {
        let n = 0;
        mine.forEach((s, i) => {
          if (n < 2 && i < mine.length - 1 && s.end - s.start >= 96 && !marked.has(s) && r() < 0.5) {
            out.artics.push({ ref: s.refs[0], type: 'a-' });
            marked.add(s);
            n++;
          }
        });
      }
    }
  });
  // the accompanying hand: slurred broken chords, detached chords (the book marks both hands)
  if (ex.accArtic && r() < ex.accArtic) {
    const SHORT = new Set(['oompah', 'beats', 'beatsRest', 'blockRest', 'block', 'pulse', 'lilt', 'pedal', 'rootFifth']);
    const BROKEN = new Set(['alberti', 'arpeggio', 'walking']);
    const detach = pieceStyle !== 'legato';
    measures.forEach((m, mi) => {
      if (!m.acc || m.acc.handover || !m.acc.figs || mi === measures.length - 1) return;
      for (const { from, to, fig } of m.acc.figs) {
        const idx = [];
        for (let ei = from; ei < to; ei++) if (!m.acc.events[ei].rest) idx.push(ei);
        if (BROKEN.has(fig) && idx.length >= 3 && fig !== 'walking') {
          out.slurs.push({ notes: idx.map((ei) => [mi, ei, 1]) });
        } else if (detach && (SHORT.has(fig) || (fig === 'walking' && pieceStyle === 'detached'))) {
          for (const ei of idx) {
            const e = m.acc.events[ei];
            if (e.ticks <= 48 && !e.tie && !(fig === 'oompah' && ei === from)) out.artics.push({ ref: [mi, ei, 1], type: 'a.' });
          }
        }
      }
    });
  }
  // pedalling words from Grade 6, where the left hand sustains a harmony
  if (level.id >= 6 && (ex.words || 0) > 0) {
    const first = measures.find((m) => m.acc && !m.acc.handover && m.acc.figs && m.acc.figs.some((f) => ['pedal', 'arpeggio', 'holdTriad'].includes(f.fig)));
    if (first && pieceStyle === 'legato' && r() < 0.6) {
      const mi = measures.indexOf(first);
      const ei = first.acc.events.findIndex((e) => !e.rest);
      if (ei >= 0) out.texts.push({ ref: [mi, ei, 1], text: 'con pedale', pos: first.acc.hand === 'L' ? 'below' : 'above' });
    }
  }
  // accents on syncopations and on a loud phrase start
  if (ex.accents && r() < ex.accents) {
    const taken = new Set(out.artics.map((a) => a.ref.join(':')));
    for (const s of slots) {
      const at = s.start - measures[s.measure].start;
      const offBeat = meter.den === 2 ? at % 48 !== 0 : !meter.beatStarts.includes(at);
      if (offBeat && s.end - s.start >= 48 && !taken.has(s.refs[0].join(':'))) {
        out.artics.push({ ref: s.refs[0], type: 'a>' });
        taken.add(s.refs[0].join(':'));
      }
    }
    for (const d of out.dynamics) {
      if ((d.mark === 'f' || d.mark === 'ff') && !taken.has(d.ref.join(':')) && r() < 0.6) out.artics.push({ ref: d.ref, type: 'a>' });
    }
  }
  return out;
}

// ------------------------------------------------------------------ main

const TEMPO_MARKS = [40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 63, 66, 69, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 126, 132, 138, 144, 152, 160, 168];

function tempoRange(level, meter) {
  return (meter.irregular ? level.tempoIrregular : meter.compound ? level.tempoCompound : meter.den === 2 ? level.tempoCut : level.tempo) || level.tempo;
}

function chooseTempo(r, level, meter) {
  const range = tempoRange(level, meter);
  const [min, max] = range || level.tempo;
  const want = min + r() * (max - min) * 0.6;
  let best = TEMPO_MARKS[0];
  for (const t of TEMPO_MARKS) if (t >= min && t <= max && Math.abs(t - want) < Math.abs(best - want)) best = t;
  return Math.min(max, Math.max(min, best));
}

// Semitone sizes a level's melodic intervals may produce (never a tritone or a seventh).
function allowedSemitones(level) {
  const set = new Set();
  for (const size of Object.keys(level.intervals)) for (const s of INTERVAL_SIZES[size]) set.add(s);
  return set;
}

function melodyOk(slots, level) {
  const allowed = allowedSemitones(level);
  let repeats = 0;
  for (let i = 1; i < slots.length; i++) {
    const a = slots[i - 1];
    const b = slots[i];
    if (a.hand !== b.hand) {
      repeats = 0;
      continue;
    }
    const semis = Math.abs(pitchToMidi(b.pitch) - pitchToMidi(a.pitch));
    if (!allowed.has(semis)) return false;
    repeats = semis === 0 ? repeats + 1 : 0;
    if (repeats >= 2) return false;
  }
  return true;
}

// The book keeps to the nearer keys: weight each key by how few accidentals it has, after
// choosing the mode by the level's share of minor keys.
const KEY_WEIGHT = [3, 3, 2, 1.2, 0.7, 0.4, 0.3, 0.2];
function pickKey(r, level) {
  const info = level.keys.map((k) => [k, keyInfo(k)]);
  const minors = info.filter(([, ki]) => ki.mode === 'minor');
  const majors = info.filter(([, ki]) => ki.mode === 'major');
  const pool = minors.length && (!majors.length || r() < (level.minor ?? 0.4)) ? minors : majors;
  return pickW(r, pool.map(([k, ki]) => [k, KEY_WEIGHT[Math.abs(ki.fifths)]]));
}

export function generateScore(levelId, opts = {}) {
  const level = levelById(levelId);
  const seed = (opts.seed === undefined ? Math.floor(Math.random() * 0x7fffffff) : opts.seed) >>> 0;
  // A draft whose cadence had to be forced, or that breaks a melodic rule, is redrawn.
  let draft = null;
  for (let attempt = 0; attempt < 60; attempt++) {
    draft = buildScore(level, seed, attempt);
    if (draft.ok) break;
  }
  return draft.score;
}

function buildScore(level, seed, attempt) {
  const levelId = level.id;
  const r = makeRng((seed ^ Math.imul(levelId + 1, 0x9e3779b1) ^ Math.imul(attempt, 0x85ebca6b)) >>> 0);
  let strained = false;

  const form = pickW(r, level.forms.map((f) => [f, f.w ?? 1]));
  const keyName = pickKey(r, level);
  const key = keyInfo(keyName);
  const meter = meterInfo(form.time);
  const bars = pickU(r, form.bars);
  const plan = phrasePlan(bars);

  const canPickup = level.pickup > 0 && !meter.irregular && meter.segments.length === 1 && meter.key !== '5/4';
  let pickupTicks = 0;
  if (canPickup && r() < level.pickup) pickupTicks = meter.compound ? 24 : r() < 0.75 ? 48 : 24;

  // ---- pass 1: rhythm
  const firstHand = r() < 0.5 ? 'R' : 'L';
  // which hand has the melody in each phrase, and whether the other hand accompanies it
  const together = plan.map(() => false);
  if (level.together) {
    plan.forEach((_, p) => {
      together[p] = r() < level.together;
    });
    if (level.together >= 0.8) together[plan.length - 1] = true;
  }
  const melodyHand = plan.map((_, p) => {
    if (together[p]) return level.accInRH && p !== plan.length - 1 && r() < level.accInRH ? 'L' : 'R';
    return (p % 2 === 0) === (firstHand === 'R') ? 'R' : 'L';
  });
  const measures = [];
  if (pickupTicks) {
    measures.push({ hand: melodyHand[0], phrase: 0, pickup: true, ticks: pickupTicks, events: [{ ticks: pickupTicks, rest: false, tuplet: false, tie: false }] });
  }
  let motif = null;
  let phraseHead = null;
  let barIndex = 0;
  let prevRest = false;
  plan.forEach((len, p) => {
    const hand = melodyHand[p];
    for (let k = 0; k < len; k++, barIndex++) {
      const isFinal = barIndex === bars - 1;
      const isCadence = !isFinal && k === len - 1;
      let events;
      let copied = false;
      if (isFinal) {
        events = genFinalBar(r, meter, level, pickupTicks);
      } else if (p > 0 && k === 0 && motif && r() < 0.8) {
        events = motif.map((e) => ({ ...e }));
        copied = true;
      } else if ((k === 2 || (k === 1 && len >= 4)) && phraseHead && !isCadence && !(prevRest && phraseHead[0].rest) && r() < (k === 2 ? 0.55 : 0.25)) {
        // the phrase's opening rhythm again (pitches are chosen afresh)
        events = phraseHead.map((e) => ({ ...e, tie: false }));
      } else {
        events = genBar(r, meter, level, { first: barIndex === 0 && !pickupTicks, cadence: isCadence, prevRest, noRest: false, breath: isCadence && level.breath && r() < level.breath });
      }
      if (barIndex === 0) motif = events.map((e) => ({ ...e }));
      if (k === 0) phraseHead = events.map((e) => ({ ...e }));
      prevRest = events[events.length - 1].rest;
      measures.push({ hand, phrase: p, ticks: isFinal ? meter.barTicks - pickupTicks : meter.barTicks, events, copied, phraseStart: k === 0 });
    }
  });

  // ties across barlines (within a phrase)
  if (level.tie > 0) {
    let made = 0;
    for (let m = 0; m < measures.length - 1 && made < 2; m++) {
      const a = measures[m];
      const b = measures[m + 1];
      if (a.pickup || a.phrase !== b.phrase || m + 1 === measures.length - 1) continue;
      const last = a.events[a.events.length - 1];
      const first = b.events[0];
      if (last.rest || first.rest || last.tuplet || first.tuplet || last.ticks < 24 || first.ticks < 24) continue;
      if (r() < level.tie) {
        last.tie = true;
        made++;
      }
    }
  }

  // mid-bar hand changes (AMEB Grade 2: "switching between hands without rests"): when the next
  // phrase is in the other hand, this hand stops a beat early and the other comes in on the
  // last beat of the bar. Those notes are stored as the other hand's part (`acc.handover`)
  // but belong to the next phrase's melody.
  if (level.handover && !level.together && !meter.irregular && !meter.compound) {
    for (let mi = 0; mi < measures.length - 1; mi++) {
      const a = measures[mi];
      const b = measures[mi + 1];
      if (a.pickup || a.phrase === b.phrase || a.hand === b.hand || r() >= level.handover) continue;
      const cut = a.ticks - 48;
      const keep = [];
      let t = 0;
      for (const ev of a.events) {
        if (t >= cut) break;
        if (t + ev.ticks <= cut) {
          keep.push(ev);
          t += ev.ticks;
          continue;
        }
        const len = cut - t;
        if (!ev.tuplet && DURATIONS[len] && !DURATIONS[len].tuplet) {
          keep.push({ ...ev, ticks: len, tie: false });
          t = cut;
        }
        break;
      }
      const lastNote = [...keep].reverse().find((e) => !e.rest);
      if (t !== cut || !lastNote || keep[keep.length - 1].rest) continue;
      keep[keep.length - 1].tie = false;
      a.events = [...keep, { ticks: 48, rest: true, tuplet: false, tie: false }];
      const lead = (meter.num === 4 && cut === 144 ? [96, 48] : splitTicks(cut, meter)).map((ticks) => ({ ticks, rest: true, tuplet: false, tie: false }));
      const entry = level.rhythm.simple.ee && r() < 0.5 ? [24, 24] : [48];
      a.acc = { hand: b.hand, handover: true, phrase: b.phrase, chords: [], events: [...lead, ...entry.map((ticks) => ({ ticks, rest: false, tuplet: false, tie: false }))] };
    }
  }

  // ---- pass 2: pitch
  let shapes;
  let bounds;
  let clip;
  if (level.position === 'five') {
    const type = pickU(r, level.positions);
    shapes = type === 'tonic' ? [[0, 4]] : [[4, 8], [-3, 1]];
    bounds = FIVE_BOUNDS;
    clip = false;
  } else {
    shapes = [level.window];
    bounds = BOUNDS;
    clip = true;
  }
  const windows = {};
  for (const hand of ['R', 'L']) {
    windows[hand] = chooseWindow(key, hand, shapes, bounds[hand], clip) || chooseWindow(key, hand, [[0, 4]], BOUNDS[hand], false);
  }

  // slots = sounding notes (tied events share one slot)
  const slots = [];
  let open = null;
  let tick = 0;
  measures.forEach((measure, mi) => {
    let indexInBar = 0;
    measure.start = tick;
    measure.events.forEach((ev, ei) => {
      const at = tick;
      tick += ev.ticks;
      if (ev.rest) {
        open = null;
        return;
      }
      if (open) {
        open.events.push(ev);
        open.refs.push([mi, ei]);
      } else {
        open = { events: [ev], refs: [[mi, ei]], phrase: measure.phrase, hand: measure.hand, measure: mi, indexInBar: indexInBar++, deg: 0, start: at };
        slots.push(open);
      }
      open.end = tick;
      if (!ev.tie) open = null;
    });
    // the other hand coming in at the end of the bar starts the next phrase
    if (measure.acc && measure.acc.handover) {
      let t2 = measure.start;
      measure.acc.events.forEach((ev, ei) => {
        const at = t2;
        t2 += ev.ticks;
        if (ev.rest) return;
        slots.push({ events: [ev], refs: [[mi, ei, 1]], phrase: measure.acc.phrase, hand: measure.acc.hand, measure: mi, indexInBar: 100 + ei, deg: 0, start: at, end: t2, handover: true });
      });
      open = null;
    }
  });

  const firstBar = pickupTicks ? 1 : 0;
  const motifDegrees = [];
  const lastPhrase = plan.length - 1;
  for (let p = 0; p <= lastPhrase; p++) {
    const mine = slots.filter((s) => s.phrase === p);
    if (!mine.length) continue;
    const win = windows[mine[0].hand];
    const walker = makeWalker(r, key, level, win);
    let prev = null;
    let lastDelta = 0;
    let wasRepeat = false;
    mine.forEach((slot, i) => {
      const fromEnd = mine.length - 1 - i;
      const m = measures[slot.measure];
      let d;
      const preset = p > 0 && m.copied && motifDegrees[slot.indexInBar] !== undefined ? motifDegrees[slot.indexInBar] : null;
      if (p === lastPhrase && fromEnd === 0) {
        d = prev === null ? walker.nearestTonic(walker.centre) : walker.final(prev);
      } else if (p === lastPhrase && fromEnd === 1) {
        d = walker.penultimate(prev, lastDelta, wasRepeat);
      } else if (preset !== null && preset >= win.lo && preset <= win.hi) {
        d = preset;
      } else if (prev === null) {
        const before = slots.indexOf(slot) > 0 ? slots[slots.indexOf(slot) - 1] : null;
        d = walker.start(p === lastPhrase ? fromEnd : -1, before && before.hand === slot.hand && before.pitch ? pitchToMidi(before.pitch) : null);
      } else {
        d = walker.next(prev, lastDelta, wasRepeat, fromEnd === 0, p === lastPhrase ? fromEnd : -1);
      }
      if (prev !== null) {
        lastDelta = d - prev;
        wasRepeat = lastDelta === 0;
      }
      prev = d;
      slot.deg = d;
      slot.pitch = scalePitch(key, win.oct, d);
      if (p === 0 && slot.measure === firstBar) motifDegrees[slot.indexInBar] = d;
    });
    if (walker.strained) strained = true;
  }

  // ---- pass 3: chromatic colour
  let chroma = 0;
  if (level.chromatic > 0) {
    const order = slots.map((_, i) => i).filter((i) => i < slots.length - 3);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const touched = new Set();
    for (const i of order) {
      if (chroma >= level.chromatic) break;
      const a = slots[i];
      const b = slots[i + 1];
      const c = slots[i + 2];
      if (a.phrase !== b.phrase || touched.has(i) || touched.has(i + 1) || touched.has(i - 1)) continue;
      const ma = pitchToMidi(a.pitch);
      const mb = pitchToMidi(b.pitch);
      if (c.phrase === a.phrase && b.deg === a.deg - 1 && c.deg === a.deg && ma - mb === 2) {
        const alt = chromaticLowerNeighbour(a.pitch);
        if (alt) {
          b.pitch = alt;
          b.chromatic = true;
          touched.add(i + 1);
          chroma++;
        }
      } else if ((mod(a.deg, 7) === 3 || level.id >= 7) && b.deg === a.deg + 1 && mb - ma === 2 && a.pitch.a < 1) {
        // a raised note leading up a semitone (the fourth to the fifth; from Grade 7 any whole-tone
        // step), approached by step from below or from the same note, or starting a phrase - so
        // the raised note is never an augmented second from the note before
        const before = i > 0 && slots[i - 1].phrase === a.phrase ? slots[i - 1] : null;
        const gap = before ? ma + 1 - pitchToMidi(before.pitch) : 0;
        if (level.id >= 7 && key.mode === 'minor' && mod(a.deg, 7) === 5) continue;
        if (before && !((before.deg === a.deg - 1 && (gap === 1 || gap === 2)) || (level.id >= 7 && before.deg === a.deg && gap === 1))) continue;
        a.pitch = { ...a.pitch, a: a.pitch.a + 1 };
        a.chromatic = true;
        touched.add(i);
        chroma++;
      }
    }
  }

  for (const slot of slots) {
    for (const ev of slot.events) {
      ev.pitch = slot.pitch;
      ev.midi = pitchToMidi(slot.pitch);
      if (slot.chromatic) ev.chromatic = true;
      if (slot.handover) {
        ev.chord = [ev.pitch];
        ev.midis = [ev.midi];
      }
    }
  }

  // ---- pass 4: the accompanying hand
  plan.forEach((_, p) => {
    if (!together[p]) return;
    accompany(r, level, key, meter, measures, slots, p, melodyHand[p] === 'R' ? 'L' : 'R', { lastPhrase: p === lastPhrase, firstPhrase: p === 0 });
  });

  // ---- pass 4b: two notes to a stem - a long right-hand melody note gains a third, sixth or
  // (Grade 7+) octave below it, taken from the chord and kept clear of the left hand
  if (level.dyads) {
    for (const slot of slots) {
      if (slot.hand !== 'R' || slot.handover || slot.chromatic || slot.end - slot.start < 48) continue;
      const m = measures[slot.measure];
      if (!m.acc || m.acc.handover || m.acc.hand !== 'L' || slot.end > m.start + m.ticks || r() >= level.dyads) continue;
      const at = slot.start - m.start;
      const ch = m.acc.chords.find((c) => at >= c.at && at < c.at + c.len);
      if (!ch) continue;
      const tones = [0, 2, 4].map((x) => mod(ch.root + x, 7));
      if (!tones.includes(mod(slot.deg, 7))) continue;
      let accTop = 0;
      let t = m.start;
      for (const e of m.acc.events) {
        if (!e.rest && t < slot.end && t + e.ticks > slot.start) accTop = Math.max(accTop, ...e.midis);
        t += e.ticks;
      }
      const top = pitchToMidi(slot.pitch);
      let options = level.id >= 7 ? [[2, 2], [5, 1.4], [7, 0.6]] : [[2, 2], [5, 1.2]];
      while (options.length) {
        const k = pickW(r, options);
        options = options.filter(([x]) => x !== k);
        const d = slot.deg - k;
        if (!tones.includes(mod(d, 7)) || (key.mode === 'minor' && mod(d, 7) === 6 && ch.root !== 4)) continue;
        const low = scalePitch(key, windows.R.oct, d);
        const lm = pitchToMidi(low);
        if (lm <= accTop || lm < 57 || ![3, 4, 8, 9, 12].includes(top - lm)) continue;
        for (const ev of slot.events) {
          ev.chord = [low, ev.pitch];
          ev.midis = [lm, ev.midi];
        }
        break;
      }
    }
  }

  // ---- pass 5: expression
  const tempo = chooseTempo(r, level, meter);
  const expression = addExpression(r, level, key, meter, tempo, plan, slots, measures);

  const score = {
    id: `g${levelId}-${seed}`,
    source: 'generated',
    seed,
    levelId,
    title: `Study No. ${1000 + (seed % 9000)}`, // the key is for the reader to work out
    subtitle: '',
    key: keyName,
    time: form.time,
    tempo,
    pickupTicks,
    // five-finger levels: the lowest note of each hand's position (RH thumb / LH little finger)
    handPosition: level.position === 'five' ? { R: scalePitch(key, windows.R.oct, windows.R.lo), L: scalePitch(key, windows.L.oct, windows.L.lo) } : null,
    measures: measures.map((m) => ({ hand: m.hand, ticks: m.ticks, pickup: !!m.pickup, events: m.events, ...(m.acc ? { acc: m.acc } : {}) })),
    ...(expression ? { expression } : {}),
  };
  return { score, ok: !strained && melodyOk(slots, level) };
}

// ------------------------------------------------------------------ helpers shared with the app

// Flatten a score into the list of moments a player must sound (ties merged, rests dropped).
//
// Each entry is one attack: everything struck at the same time by either hand. `midi`/`pitch`
// are the melody note when the melody moves there (otherwise the accompanying hand's bass, or
// top note in the right hand); `midis` lists every pitch struck; `parts` gives each struck
// pitch its own length, for playback. Accompaniment refs carry a third element, 1.
export function flattenScore(score) {
  const raw = [];
  const barStarts = [];
  let tick = 0;
  const open = [null, null, null, null];
  // voice: 0 melody, 1 the other hand, 2 and 3 second voices on those staves (refs carry it)
  const walk = (events, mi, hand, start, voice, melodic = false) => {
    let t = start;
    events.forEach((ev, ei) => {
      const ref = voice ? [mi, ei, voice] : [mi, ei];
      if (ev.rest) {
        open[voice] = null;
      } else if (open[voice]) {
        open[voice].durTicks += ev.ticks;
        open[voice].refs.push(ref);
      } else {
        const midis = ev.midis ? ev.midis.slice() : [ev.midi];
        open[voice] = { voice, melodic: voice === 0 || melodic, midi: ev.midi, pitch: ev.pitch, chord: ev.chord || [ev.pitch], midis, startTick: t, durTicks: ev.ticks, measure: mi, hand, refs: [ref] };
        raw.push(open[voice]);
      }
      if (!ev.rest && !ev.tie) open[voice] = null;
      t += ev.ticks;
    });
    return t;
  };
  score.measures.forEach((measure, mi) => {
    barStarts.push(tick);
    const end = walk(measure.events, mi, measure.hand, tick, 0);
    if (measure.acc) walk(measure.acc.events, mi, measure.acc.hand, tick, 1, !!measure.acc.handover);
    else open[1] = null;
    if (measure.events2) walk(measure.events2, mi, measure.hand, tick, 2);
    else open[2] = null;
    if (measure.acc && measure.acc.events2) walk(measure.acc.events2, mi, measure.acc.hand, tick, 3, !!measure.acc.handover);
    else open[3] = null;
    tick = end;
  });
  raw.sort((a, b) => a.startTick - b.startTick || a.voice - b.voice);
  const notes = [];
  for (const r of raw) {
    let n = notes[notes.length - 1];
    if (!n || n.startTick !== r.startTick) {
      n = { index: notes.length, midi: null, pitch: null, startTick: r.startTick, durTicks: 0, measure: r.measure, hand: r.hand, refs: [], midis: [], parts: [], melodic: false };
      notes.push(n);
    }
    n.refs.push(...r.refs);
    for (const m of r.midis) if (!n.midis.includes(m)) n.midis.push(m);
    // each written note on its own: its spelling, the score event(s) holding it and which
    // notehead it is in that event, counting from the lowest
    const sorted = r.midis.slice().sort((a, b) => a - b);
    r.midis.forEach((m, i) => n.parts.push({ midi: m, pitch: r.chord[i] || null, durTicks: r.durTicks, hand: r.hand, refs: r.refs, head: sorted.indexOf(m) }));
    if (r.melodic) {
      Object.assign(n, { midi: r.midi, pitch: r.pitch, durTicks: r.durTicks, hand: r.hand, measure: r.measure, melodic: true });
    } else if (n.midi === null) {
      const top = r.hand === 'R';
      Object.assign(n, { midi: top ? r.midis[r.midis.length - 1] : r.midis[0], pitch: top ? r.chord[r.chord.length - 1] : r.chord[0], durTicks: r.durTicks, hand: r.hand });
    }
  }
  return { notes, barStarts, totalTicks: tick };
}
