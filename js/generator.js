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
  keyInfo, meterInfo, splitTicks, scalePitch, pitchToMidi, chromaticLowerNeighbour, mod,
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

function placementOk(cell, beat, segBeats, type) {
  if (cell.span === 1) return true;
  if (cell.span === 2) return segBeats === 3 ? true : beat % 2 === 0;
  if (cell.span === 3) return beat === 0 && type === 's';
  return beat === 0 && segBeats === 4;
}

// Fill `nBeats` beats of one type. `st` carries rest bookkeeping across the bar.
function fillBeats(r, type, nBeats, segBeats, startBeat, weights, st, irregular) {
  const cells = type === 's' ? SIMPLE_CELLS : COMPOUND_CELLS;
  const out = [];
  let b = 0;
  while (b < nBeats) {
    const options = [];
    for (const c of cells) {
      const w = (weights && weights[c.id]) || 0;
      if (!w || c.span > nBeats - b) continue;
      if (irregular && !IRREGULAR_OK.has(c.id)) continue;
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
    const part = fillBeats(r, seg.type, seg.beats, seg.beats, 0, weights, st, meter.irregular);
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
      lead.push(...fillBeats(r, 's', seg.beats - 2, seg.beats, 0, level.rhythm.simple, st, meter.irregular));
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
    start(fromEnd) {
      let options = [];
      for (let d = win.lo; d <= win.hi; d++) {
        const m = mod(d, 7);
        if (m !== 0 && m !== 2 && m !== 4) continue;
        const w = (m === 0 ? 4 : 1.5) * Math.exp(-Math.abs(d - centre) / 3);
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

// ------------------------------------------------------------------ main

const TEMPO_MARKS = [40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 63, 66, 69, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 126, 132, 138, 144, 152, 160, 168];

function chooseTempo(r, level, meter) {
  const range = meter.irregular ? level.tempoIrregular : meter.compound ? level.tempoCompound : level.tempo;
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
    if (a.phrase !== b.phrase) {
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

  const form = pickU(r, level.forms);
  const keyName = pickU(r, level.keys);
  const key = keyInfo(keyName);
  const meter = meterInfo(form.time);
  const bars = pickU(r, form.bars);
  const plan = phrasePlan(bars);

  const canPickup = level.pickup > 0 && !meter.irregular && meter.segments.length === 1 && meter.key !== '5/4';
  let pickupTicks = 0;
  if (canPickup && r() < level.pickup) pickupTicks = meter.compound ? 24 : r() < 0.75 ? 48 : 24;

  // ---- pass 1: rhythm
  const firstHand = r() < 0.5 ? 'R' : 'L';
  const measures = [];
  if (pickupTicks) {
    measures.push({ hand: firstHand, phrase: 0, pickup: true, ticks: pickupTicks, events: [{ ticks: pickupTicks, rest: false, tuplet: false, tie: false }] });
  }
  let motif = null;
  let barIndex = 0;
  let prevRest = false;
  plan.forEach((len, p) => {
    const hand = (p % 2 === 0) === (firstHand === 'R') ? 'R' : 'L';
    for (let k = 0; k < len; k++, barIndex++) {
      const isFinal = barIndex === bars - 1;
      const isCadence = !isFinal && k === len - 1;
      let events;
      let copied = false;
      if (isFinal) {
        events = genFinalBar(r, meter, level, pickupTicks);
      } else if (p > 0 && k === 0 && motif && r() < 0.6) {
        events = motif.map((e) => ({ ...e }));
        copied = true;
      } else {
        events = genBar(r, meter, level, { first: barIndex === 0 && !pickupTicks, cadence: isCadence, prevRest, noRest: false });
      }
      if (barIndex === 0) motif = events.map((e) => ({ ...e }));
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
      if (a.pickup || a.phrase !== b.phrase) continue;
      const last = a.events[a.events.length - 1];
      const first = b.events[0];
      if (last.rest || first.rest || last.tuplet || first.tuplet || last.ticks < 24 || first.ticks < 24) continue;
      if (r() < level.tie) {
        last.tie = true;
        made++;
      }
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
  measures.forEach((measure, mi) => {
    let indexInBar = 0;
    measure.events.forEach((ev) => {
      if (ev.rest) {
        open = null;
        return;
      }
      if (open) {
        open.events.push(ev);
      } else {
        open = { events: [ev], phrase: measure.phrase, hand: measure.hand, measure: mi, indexInBar: indexInBar++, deg: 0 };
        slots.push(open);
      }
      if (!ev.tie) open = null;
    });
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
        d = walker.start(p === lastPhrase ? fromEnd : -1);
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
      } else if (mod(a.deg, 7) === 3 && b.deg === a.deg + 1 && mb - ma === 2 && a.pitch.a < 1) {
        // raised fourth leading up to the fifth, approached by step from below (or starting a phrase)
        const before = i > 0 && slots[i - 1].phrase === a.phrase ? slots[i - 1] : null;
        // (a semitone below the fourth, so the raised note is a whole tone above it, never an augmented 2nd)
        if (before && (before.deg !== a.deg - 1 || ma - pitchToMidi(before.pitch) !== 1)) continue;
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
    }
  }

  const score = {
    id: `g${levelId}-${seed}`,
    source: 'generated',
    seed,
    levelId,
    title: `Study in ${key.label.replace(/^./, (c) => c.toUpperCase())}`,
    subtitle: `No. ${1000 + (seed % 9000)}`,
    key: keyName,
    time: form.time,
    tempo: chooseTempo(r, level, meter),
    pickupTicks,
    // five-finger levels: the lowest note of each hand's position (RH thumb / LH little finger)
    handPosition: level.position === 'five' ? { R: scalePitch(key, windows.R.oct, windows.R.lo), L: scalePitch(key, windows.L.oct, windows.L.lo) } : null,
    measures: measures.map((m) => ({ hand: m.hand, ticks: m.ticks, pickup: !!m.pickup, events: m.events })),
  };
  return { score, ok: !strained && melodyOk(slots, level) };
}

// ------------------------------------------------------------------ helpers shared with the app

// Flatten a score into the list of notes a player must sound (ties merged, rests dropped).
export function flattenScore(score) {
  const notes = [];
  const barStarts = [];
  let tick = 0;
  let open = null;
  score.measures.forEach((measure, mi) => {
    barStarts.push(tick);
    measure.events.forEach((ev, ei) => {
      if (ev.rest) {
        open = null;
      } else if (open) {
        open.durTicks += ev.ticks;
        open.refs.push([mi, ei]);
      } else {
        open = { index: notes.length, midi: ev.midi, pitch: ev.pitch, startTick: tick, durTicks: ev.ticks, measure: mi, hand: measure.hand, refs: [[mi, ei]] };
        notes.push(open);
      }
      if (!ev.rest && !ev.tie) open = null;
      tick += ev.ticks;
    });
  });
  return { notes, barStarts, totalTicks: tick };
}
