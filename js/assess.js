// Assessment: turns detector output into feedback on a score.
//
//   PitchFollower     - "Pitch" step. No beat: the cursor waits on each note until the right
//                       pitch is heard; wrong notes on the way are recorded.
//   assessRhythm      - "Rhythm" step (re-exported from onset.js). Timing only, any pitch.
//   assessPerformance - "Perform" step. Uses the rhythm result to find where each note was
//                       played, then asks the pitch frames what was sounding there.

import { flattenScore } from './generator.js';
import { meterInfo, secondsPerTick, midiName, keyInfo } from './theory.js';
import { assessRhythm } from './onset.js';
import { dominantPitch } from './pitch.js';
import { checkAttack } from './chord.js';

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
    parts: n.parts.map((p) => ({ midi: p.midi, dur: p.durTicks * spt, hand: p.hand })),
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

// Pitch step with both hands: the single-pitch detector cannot follow chords, so each attack
// found by the onset detector is checked against the highlighted moment (and the next three,
// in case the player has moved on). Returns NoteSegmenter-style events for PitchFollower.
export function chordAttackEvents(follower, spectra, t, until = Infinity) {
  if (follower.done) return [];
  let heard = null;
  for (let k = 0; k <= 3; k++) {
    const note = follower.notes[follower.index + k];
    if (!note) break;
    const res = checkAttack(spectra, t, note.midi, note.midis || [note.midi], until);
    if (!res.clear) return [];
    if (res.correct) return [{ type: 'on', midi: note.midi, t, attack: true }];
    if (k === 0) {
      if (res.heard === null) return [];
      heard = res.heard;
    }
  }
  return [{ type: 'on', midi: heard, t, attack: true }, { type: 'hold', midi: heard, t }];
}

// ------------------------------------------------------------------ perform step

// notes:  expectedNotes(...).notes
// onsets: onset times (seconds, same clock as the pitch frames)
// frames: pitch frames from PitchStream
// anchor: time on that clock at which note time 0 (the first full barline) was scheduled
// spectra: SpectrumStream frames - when given (pieces with both hands), each note is checked
//          with the chord-aware test instead of the single-pitch detector
export function assessPerformance(notes, onsets, frames, { beatSec, anchor = null, spectra = null } = {}) {
  const expected = notes.map((n) => n.start);
  const first = expected.length ? expected[0] : 0;
  const rhythm = assessRhythm(expected, onsets, { beatSec, anchor: anchor === null ? null : anchor + first });
  const played = rhythm.notes.filter((r) => r.onset !== null).map((r) => r.onset).sort((x, y) => x - y);
  const out = [];
  let pitchCorrect = 0;
  for (const r of rhythm.notes) {
    const note = notes[r.index];
    const item = { index: r.index, rhythm: r.status, dev: r.dev, hesitation: !!r.hesitation, pitch: 'missed', heard: null };
    if (r.onset !== null && spectra) {
      const next = played.find((t) => t > r.onset + 1e-6);
      const res = checkAttack(spectra, r.onset, note.midi, note.midis || [note.midi], next === undefined ? Infinity : next);
      if (res.correct) {
        item.pitch = 'correct';
        item.heard = note.midi;
      } else if (res.heard === null) {
        item.pitch = 'unclear';
      } else {
        item.pitch = 'wrong';
        item.heard = res.heard;
      }
    } else if (r.onset !== null) {
      const next = played.find((t) => t > r.onset + 1e-6);
      const limit = Math.min(next === undefined ? Infinity : next, r.onset + Math.max(0.25, note.dur * rhythm.ratio));
      // prefer frames whose analysis window lies wholly inside the note
      let dom = dominantPitch(frames, r.onset + 0.05, limit - 0.035);
      if (!dom) dom = dominantPitch(frames, r.onset + 0.02, limit + 0.02);
      if (!dom) {
        item.pitch = 'unclear';
      } else {
        item.heard = dom.midi;
        item.pitch = accepts(note, dom.midi) ? 'correct' : 'wrong';
      }
    }
    if (item.pitch === 'correct') pitchCorrect++;
    out.push(item);
  }
  const total = notes.length;
  const pitchScore = total ? pitchCorrect / total : 0;
  return {
    notes: out,
    rhythm,
    pitchScore,
    rhythmScore: rhythm.score,
    score: (pitchScore + rhythm.score) / 2,
    counts: {
      pitchCorrect,
      pitchWrong: out.filter((x) => x.pitch === 'wrong').length,
      pitchUnclear: out.filter((x) => x.pitch === 'unclear').length,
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

  const pitchItems = kind === 'pitch'
    ? result.notes.filter((n) => n.wrong.length).map((n) => ({ index: n.index, heard: n.wrong[0] }))
    : kind === 'perform' ? result.notes.filter((n) => n.pitch === 'wrong').map((n) => ({ index: n.index, heard: n.heard })) : [];

  let leapSlips = 0;
  let accidentalSlips = 0;
  let octaveSlips = 0;
  for (const item of pitchItems) {
    const note = notes[item.index];
    const prev = notes[item.index - 1];
    const leap = prev && prev.hand === note.hand ? note.midi - prev.midi : 0;
    if (Math.abs(leap) >= 5) leapSlips++;
    if (note.pitch && note.pitch.a !== key.sig[note.pitch.l]) accidentalSlips++;
    else if (note.pitch && note.pitch.a !== 0 && Math.abs(item.heard - note.midi) === 1) accidentalSlips++;
    if (item.heard !== null && item.heard !== note.midi && (item.heard - note.midi) % 12 === 0) octaveSlips++;
    slips.push({
      bar: barOf(note, score),
      text: `Bar ${barOf(note, score)}: played ${midiName(item.heard, flats)}, written ${midiName(note.midi, flats)}${Math.abs(leap) >= 3 ? ` — after a ${leap > 0 ? 'rising' : 'falling'} ${intervalName(leap)}` : ''}`,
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
