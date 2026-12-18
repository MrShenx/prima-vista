// Assessment: turns detector output into feedback on a score.
//
//   PitchFollower     - "Pitch" step. No beat: the cursor waits on each note until the right
//                       pitch is heard; wrong notes on the way are recorded.
//   assessRhythm      - "Rhythm" step (re-exported from onset.js). Timing only, any pitch.
//   assessPerformance - "Perform" step. Uses the rhythm result to find where each note was
//                       played, then asks the pitch frames what was sounding there.

import { flattenScore } from './generator.js';
import { meterInfo, secondsPerTick, midiName, keyInfo, pitchLabel } from './theory.js';
import { assessRhythm } from './onset.js';
import { dominantPitch } from './pitch.js';
import { checkChord, estimateTuning, settleTime } from './chord.js';

export { assessRhythm };

// Expected notes with their times at the given tempo. Times are relative to the first
// barline of the first full bar (so an upbeat has a negative start).
export function expectedNotes(score, tempo = score.tempo) {
  const meter = meterInfo(score.time);
  const spt = secondsPerTick(tempo, meter);
  const flat = flattenScore(score);
  const lead = score.pickupTicks || 0;
  const notes = flat.notes.map((n) => ({
    ...n,
    start: (n.startTick - lead) * spt,
    dur: n.durTicks * spt,
    parts: n.parts.map((p) => ({ midi: p.midi, pitch: p.pitch, dur: p.durTicks * spt, hand: p.hand, refs: p.refs, head: p.head })),
  }));
  return {
    notes,
    meter,
    secondsPerTick: spt,
    beatSec: 60 / tempo,
    pickupSec: lead * spt,
    totalSec: (flat.totalTicks - lead) * spt,
    barStarts: flat.barStarts.map((t) => (t - lead) * spt),
  };
}

// Pieces in which notes sound together (chords, or a melody over an accompaniment) are
// judged by the chord-aware check, note by note; single lines by the pitch detector.
export const usesChordCheck = (notes) => notes.some((n) => n.midis && n.midis.length > 1);

// ------------------------------------------------------------------ pitch step

// The detector hears one pitch at a time. When both hands strike together, any of the struck
// notes counts as the right one.
const accepts = (note, midi) => (note.midis ? note.midis.includes(midi) : note.midi === midi);

export class PitchFollower {
  constructor(notes) {
    this.notes = notes;
    this.index = 0;
    this.results = notes.map(() => ({ status: 'pending', wrong: [] }));
    this.lastMatched = null;
    this.pending = null;
    this.heard = null; // the previous unmatched sound
  }

  get done() {
    return this.index >= this.notes.length;
  }

  // Feed NoteSegmenter events. Returns { type: 'correct' | 'wrong', index, midi } or null.
  onEvent(ev) {
    if (this.done) return null;
    const expected = this.notes[this.index];
    // a weak re-attack only matters when the score really does repeat that note
    if (ev.soft && !accepts(expected, ev.midi)) return null;
    if (ev.type === 'on') {
      const fresh = ev.attack || ev.midi !== this.lastMatched;
      if (accepts(expected, ev.midi) && fresh) {
        const res = this.results[this.index];
        // a wrong note struck and let go before it was held still counts as a slip
        const p = this.pending;
        if (p && p.attack && !accepts(expected, p.midi) && ev.t - p.t >= 0.12 && Math.abs(p.midi - ev.midi) % 12 !== 0 && res.wrong[res.wrong.length - 1] !== p.midi) res.wrong.push(p.midi);
        res.status = res.wrong.length ? 'corrected' : 'correct';
        const index = this.index++;
        this.lastMatched = ev.midi;
        this.pending = null;
        this.heard = null;
        return { type: 'correct', index, midi: ev.midi, firstTry: res.status === 'correct' };
      }
      // Keep going: if the last two sounds are two consecutive written notes a little further
      // on (up to three notes ahead), the player has moved on - jump the cursor there and
      // mark the notes left behind as skipped.
      if (fresh) {
        const prev = this.heard;
        this.heard = ev.midi;
        if (prev !== null) {
          for (let k = 1; k <= 3; k++) {
            const a = this.notes[this.index + k];
            const b = this.notes[this.index + k + 1];
            if (!a || !b) break;
            if (!accepts(a, prev) || !accepts(b, ev.midi)) continue;
            const from = this.index;
            for (let m = from; m < from + k; m++) {
              this.results[m].status = 'skipped';
              const w = this.results[m].wrong;
              if (w[w.length - 1] === prev) w.pop();
            }
            this.results[from + k].status = 'correct';
            this.results[from + k + 1].status = 'correct';
            this.index = from + k + 2;
            this.lastMatched = ev.midi;
            this.pending = null;
            this.heard = null;
            return { type: 'resync', index: this.index - 1, midi: ev.midi, from, skipped: k };
          }
        }
      }
      this.pending = fresh ? ev : null;
      return null;
    }
    if (ev.type === 'hold' && this.pending && this.pending.midi === ev.midi && !accepts(expected, ev.midi)) {
      this.pending = null;
      const res = this.results[this.index];
      if (res.wrong[res.wrong.length - 1] !== ev.midi) res.wrong.push(ev.midi);
      return { type: 'wrong', index: this.index, midi: ev.midi };
    }
    return null;
  }

  summary() {
    const total = this.notes.length;
    let correct = 0;
    let corrected = 0;
    let skipped = 0;
    for (const r of this.results) {
      if (r.status === 'correct') correct++;
      else if (r.status === 'corrected') corrected++;
      else if (r.status === 'skipped') skipped++;
    }
    const reached = correct + corrected + skipped;
    return {
      total,
      correct,
      corrected,
      skipped,
      unplayed: total - reached,
      score: total ? correct / total : 0,
      notes: this.results.map((r, i) => ({ index: i, status: r.status === 'pending' ? 'unplayed' : r.status, wrong: r.wrong.slice() })),
    };
  }
}

// Pitch step when notes sound together: each attack found by the onset detector is checked,
// note by note, against the highlighted moment. Notes heard are remembered, so a chord may be
// played again, or one hand at a time; the cursor moves on once every note has been heard and
// none was wrong. A wrong note (a neighbour heard in place of a written one) is recorded.
// If the player has moved on (two attacks in a row match the next written moments, up to
// three ahead) the cursor follows, as in PitchFollower.
export class ChordFollower {
  constructor(notes) {
    this.notes = notes;
    this.index = 0;
    this.results = notes.map(() => ({ status: 'pending', wrong: [], slips: [], found: new Set(), tries: 0 }));
    this.ahead = null; // moment matched by the previous attack, when it was ahead of the cursor
  }

  get done() {
    return this.index >= this.notes.length;
  }

  // Seconds of sound needed after an attack before it can be judged.
  settle(spectra) {
    const cur = this.notes[this.index];
    return cur ? settleTime(spectra, Math.min(...cur.midis)) : 0;
  }

  // spectra: SpectrumStream frames; t: the attack; until: the next attack (if known).
  // Returns { type: 'correct' | 'wrong' | 'partial' | 'resync', index, ... } or null.
  onAttack(spectra, t, until = Infinity, tuning = 0) {
    if (this.done) return null;
    const cur = this.notes[this.index];
    const res = this.results[this.index];
    const prev = this.notes[this.index - 1];
    const repeated = prev ? cur.midis.filter((m) => prev.midis.includes(m)) : [];
    const chk = checkChord(spectra, t, cur.midis, until, tuning, { held: repeated });
    if (!chk.clear) return null;
    const wrong = chk.parts.filter((p) => p.status === 'wrong');
    const heardHere = chk.parts.filter((p) => p.status === 'correct');

    const stillMissing = cur.midis.filter((m) => !res.found.has(m) && !heardHere.some((p) => p.midi === m));
    // Not this moment as written: has the player moved on? (a later moment heard in full)
    let aheadK = null;
    // the previous attack was heard as the next moment: a note that is repeated or still
    // ringing can make this moment sound complete when the player has already moved on
    // (an attack the onset detector missed leaves the cursor one behind), so look ahead first
    const suspectAhead = !wrong.length && !stillMissing.length && this.ahead === this.index + 1;
    if (wrong.length || stillMissing.length || suspectAhead) {
      // the moment after the one the previous attack matched is tried first: an earlier one
      // that merely shares a pitch with what is sounding would keep the cursor behind
      const k0 = this.ahead !== null ? this.ahead - this.index + 1 : 0;
      const order = k0 >= 2 && k0 <= 3 ? [k0, ...[1, 2, 3].filter((k) => k !== k0)] : [1, 2, 3];
      for (const k of order) {
        if (aheadK !== null) break;
        const later = this.notes[this.index + k];
        if (!later) continue;
        // (a later moment that shares every note heard with this one proves nothing)
        if (!later.midis.some((m) => !cur.midis.includes(m))) continue;
        const before = this.notes[this.index + k - 1];
        const c = checkChord(spectra, t, later.midis, until, tuning, { held: later.midis.filter((m) => before.midis.includes(m)) });
        if (c.clear && c.parts.every((p) => p.status === 'correct')) aheadK = k;
      }
    }
    if (aheadK !== null && aheadK >= 2 && this.ahead === this.index + aheadK - 1) {
      const from = this.index;
      const k = aheadK;
      for (let m = from; m < from + k - 1; m++) this.results[m].status = 'skipped';
      this.results[from + k - 1].status = 'correct';
      this.results[from + k].status = 'correct';
      this.index = from + k + 1;
      this.ahead = null;
      return { type: 'resync', index: this.index - 1, from, skipped: k - 1 };
    }
    if (suspectAhead) aheadK = null; // not confirmed: this moment was heard in full, so accept it
    this.ahead = aheadK === null ? null : this.index + aheadK;
    if (aheadK === null) for (const p of heardHere) res.found.add(p.midi);
    // a wrong note is recorded even if it may be the player reading ahead: if they were, the
    // cursor follows them on the next attack and this moment counts as passed over anyway
    if (wrong.length) {
      for (const p of wrong) {
        if (!res.slips.some((x) => x.written === p.midi && x.heard === p.heard)) {
          res.slips.push({ written: p.midi, heard: p.heard });
          res.wrong.push(p.heard);
        }
      }
      return { type: 'wrong', index: this.index, midi: wrong[0].heard, written: wrong[0].midi, slips: wrong.map((p) => ({ written: p.midi, heard: p.heard })) };
    }
    if (aheadK !== null) return null;
    res.tries++;
    const missing = cur.midis.filter((m) => !res.found.has(m));
    // (after three tries with nothing wrong heard, a note the microphone cannot pick out of
    // the chord is given the benefit of the doubt)
    if (missing.length && res.tries < 3) return { type: 'partial', index: this.index, missing };
    res.status = res.wrong.length ? 'corrected' : 'correct';
    const index = this.index++;
    return { type: 'correct', index, firstTry: res.status === 'correct' };
  }

  summary() {
    const total = this.notes.length;
    let correct = 0;
    let corrected = 0;
    let skipped = 0;
    for (const r of this.results) {
      if (r.status === 'correct') correct++;
      else if (r.status === 'corrected') corrected++;
      else if (r.status === 'skipped') skipped++;
    }
    const reached = correct + corrected + skipped;
    return {
      total,
      correct,
      corrected,
      skipped,
      unplayed: total - reached,
      score: total ? correct / total : 0,
      notes: this.results.map((r, i) => ({ index: i, status: r.status === 'pending' ? 'unplayed' : r.status, wrong: r.wrong.slice(), slips: r.slips.slice() })),
    };
  }
}

// ------------------------------------------------------------------ perform step

// notes:  expectedNotes(...).notes
// onsets: onset times (seconds, same clock as the pitch frames)
// frames: pitch frames from PitchStream
// anchor: time on that clock at which note time 0 (the first full barline) was scheduled
// spectra: SpectrumStream frames - when given (see usesChordCheck), every written note of
//          each moment is checked on its own with the chord-aware test
// Each result item has `parts`: one entry per written note { midi, status: 'correct' |
// 'wrong' | 'unheard' | 'missed', heard }. The pitch score counts written notes.
export function assessPerformance(notes, onsets, frames, { beatSec, anchor = null, spectra = null } = {}) {
  const expected = notes.map((n) => n.start);
  const first = expected.length ? expected[0] : 0;
  const rhythm = assessRhythm(expected, onsets, { beatSec, anchor: anchor === null ? null : anchor + first });
  const played = rhythm.notes.filter((r) => r.onset !== null).map((r) => r.onset).sort((x, y) => x - y);
  const tuning = spectra ? estimateTuning(spectra) : 0;
  const out = [];
  let partsTotal = 0;
  let pitchCorrect = 0;
  let pitchWrong = 0;
  let pitchUnclear = 0;
  for (const r of rhythm.notes) {
    const note = notes[r.index];
    const written = note.midis && note.midis.length ? note.midis : [note.midi];
    const item = { index: r.index, rhythm: r.status, dev: r.dev, hesitation: !!r.hesitation, pitch: 'missed', heard: null, parts: written.map((midi) => ({ midi, status: 'missed', heard: null })) };
    if (r.onset !== null) {
      const next = played.find((t) => t > r.onset + 1e-6);
      if (spectra) {
        const res = checkChord(spectra, r.onset, written, next === undefined ? Infinity : next, tuning, { held: true });
        item.parts = res.parts.map((p) => ({ midi: p.midi, status: res.clear ? p.status : 'unheard', heard: res.clear ? p.heard : null }));
      } else {
        const limit = Math.min(next === undefined ? Infinity : next, r.onset + Math.max(0.25, note.dur * rhythm.ratio));
        // prefer frames whose analysis window lies wholly inside the note
        let dom = dominantPitch(frames, r.onset + 0.05, limit - 0.035);
        if (!dom) dom = dominantPitch(frames, r.onset + 0.02, limit + 0.02);
        const status = !dom ? 'unheard' : accepts(note, dom.midi) ? 'correct' : 'wrong';
        item.parts = [{ midi: note.midi, status, heard: dom ? dom.midi : null }];
      }
      const bad = item.parts.find((p) => p.status === 'wrong');
      item.pitch = bad ? 'wrong' : item.parts.some((p) => p.status === 'unheard') ? 'unclear' : 'correct';
      item.heard = bad ? bad.heard : item.pitch === 'correct' ? note.midi : null;
    }
    for (const p of item.parts) {
      partsTotal++;
      if (p.status === 'correct') pitchCorrect++;
      else if (p.status === 'wrong') pitchWrong++;
      else if (p.status === 'unheard') pitchUnclear++;
    }
    out.push(item);
  }
  const pitchScore = partsTotal ? pitchCorrect / partsTotal : 0;
  return {
    notes: out,
    rhythm,
    pitchScore,
    rhythmScore: rhythm.score,
    score: (pitchScore + rhythm.score) / 2,
    tuning,
    counts: {
      pitchCorrect,
      pitchWrong,
      pitchUnclear,
      notesTotal: partsTotal,
      ...rhythm.counts,
    },
  };
}

// ------------------------------------------------------------------ feedback text

function barOf(note, score) {
  return Math.max(1, note.measure + (score.pickupTicks ? 0 : 1)); // an upbeat counts with bar 1
}

function intervalName(semis) {
  const names = ['repeat', 'step', 'step', 'third', 'third', 'fourth', 'tritone', 'fifth', 'sixth', 'sixth', 'seventh', 'seventh', 'octave'];
  return names[Math.min(12, Math.abs(semis))];
}

// Builds a short list of specific, constructive comments.
//   kind: 'pitch' | 'rhythm' | 'perform'
export function buildFeedback(kind, score, notes, result) {
  const key = keyInfo(score.key);
  const flats = key.prefersFlats;
  const tips = [];
  const slips = [];

  // every wrong note: the moment, the written note and what was heard instead
  const pitchItems = [];
  if (kind === 'pitch') {
    for (const n of result.notes) {
      if (n.slips && n.slips.length) for (const sl of n.slips) pitchItems.push({ index: n.index, written: sl.written, heard: sl.heard });
      else if (n.wrong.length) pitchItems.push({ index: n.index, written: notes[n.index].midi, heard: n.wrong[0] });
    }
  } else if (kind === 'perform') {
    for (const n of result.notes) for (const p of n.parts || []) if (p.status === 'wrong') pitchItems.push({ index: n.index, written: p.midi, heard: p.heard });
  }
  const twoHands = notes.some((n) => n.parts && new Set(n.parts.map((p) => p.hand)).size > 1);

  let leapSlips = 0;
  let accidentalSlips = 0;
  let octaveSlips = 0;
  for (const item of pitchItems) {
    const note = notes[item.index];
    const part = (note.parts || []).find((p) => p.midi === item.written) || { midi: note.midi, pitch: note.pitch, hand: note.hand };
    const melodic = item.written === note.midi;
    const prev = notes[item.index - 1];
    const leap = melodic && prev && prev.hand === note.hand ? note.midi - prev.midi : 0;
    if (Math.abs(leap) >= 5) leapSlips++;
    const sp = part.pitch;
    if (sp && sp.a !== key.sig[sp.l] && Math.abs(item.heard - item.written) <= 2) accidentalSlips++;
    else if (sp && sp.a !== 0 && Math.abs(item.heard - item.written) === 1) accidentalSlips++;
    if (item.heard !== null && item.heard !== item.written && (item.heard - item.written) % 12 === 0) octaveSlips++;
    const writtenName = sp ? pitchLabel(sp) : midiName(item.written, flats);
    const hand = twoHands ? ` (${part.hand === 'L' ? 'left' : 'right'} hand)` : '';
    slips.push({
      bar: barOf(note, score),
      text: `Bar ${barOf(note, score)}: played ${midiName(item.heard, flats)}, written ${writtenName}${hand}${Math.abs(leap) >= 3 ? ` — after a ${leap > 0 ? 'rising' : 'falling'} ${intervalName(leap)}` : ''}`,
    });
  }
  if (pitchItems.length) {
    if (octaveSlips && octaveSlips >= pitchItems.length / 2) tips.push('Right note names, wrong octave — check which staff and which hand before you start.');
    if (accidentalSlips) tips.push(`Watch the key signature and accidentals: ${key.label} ${key.fifths === 0 ? 'has no sharps or flats' : `has ${Math.abs(key.fifths)} ${key.fifths > 0 ? 'sharp' : 'flat'}${Math.abs(key.fifths) > 1 ? 's' : ''}`}${key.mode === 'minor' ? ', and the seventh note is usually raised' : ''}.`);
    if (leapSlips) tips.push('The slips were on leaps. In your scan, spot each leap and name its interval — read by shape and distance, not note by note.');
    if (!leapSlips && !accidentalSlips && !octaveSlips) tips.push('Read the direction and size of each move (step, skip, repeat) rather than naming every note.');
  }

  if (kind === 'pitch') {
    const skipped = result.notes.filter((n) => n.status === 'skipped');
    for (const n of skipped) {
      const note = notes[n.index];
      slips.push({ bar: barOf(note, score), text: `Bar ${barOf(note, score)}: ${midiName(note.midi, flats)} was passed over` });
    }
    if (skipped.length) tips.push(`${skipped.length} note${skipped.length > 1 ? 's were' : ' was'} passed over. There is no beat in this step — pause on a note you are unsure of and work it out from the one before.`);
    if (result.unplayed) tips.push(`You stopped ${result.unplayed} note${result.unplayed > 1 ? 's' : ''} before the end. Read on to the final bar next time.`);
  }

  if (kind !== 'pitch') {
    const r = kind === 'rhythm' ? result : result.rhythm;
    const c = r.counts;
    if (c.hesitations) {
      const where = r.notes.filter((n) => n.hesitation).map((n) => barOf(notes[n.index], score));
      tips.push(`You hesitated in bar${where.length > 1 ? 's' : ''} ${[...new Set(where)].join(', ')}. Keep the pulse going even if a note goes wrong — choose a tempo at which the hardest bar feels easy.`);
    }
    if (c.missed) tips.push(`${c.missed} note${c.missed > 1 ? 's were' : ' was'} not heard. Keep your eyes moving ahead so the next beat is never a surprise.`);
    const rushed = r.notes.filter((n) => n.status === 'early').length;
    const dragged = r.notes.filter((n) => n.status === 'late' && !n.hesitation).length;
    if (rushed > dragged && rushed >= 2) tips.push('You tended to come in early. Count the long notes right through to their last beat.');
    if (dragged > rushed && dragged >= 2) tips.push('You tended to come in late. Tap the rhythm first, feeling the smallest note value as your counting unit.');
    if (r.ratio > 1.12) tips.push(`Your pulse was steady but slower than the click (about ${Math.round(100 / r.ratio)}% of the tempo). That is fine — steady and slow beats fast and uneven.`);
    if (r.ratio < 0.9) tips.push(`You pushed ahead of the tempo (about ${Math.round(100 / r.ratio)}%). Let the count-in set the speed and stay with it.`);
    if (c.extra >= 3) tips.push('Extra sounds were heard between the notes — a quieter room, or moving the device closer to the piano, will help.');
  }

  if (!tips.length) {
    tips.push(kind === 'rhythm' ? 'Secure rhythm. Move on to the Pitch step for this piece.' : kind === 'pitch' ? 'Every note found first time. Now put it together in the Perform step.' : 'A fluent, accurate reading. Try a new piece — fresh material is what builds sight-reading.');
  }
  return { tips: tips.slice(0, 3), slips: slips.slice(0, 6) };
}
