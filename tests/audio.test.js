// Tests for pitch detection, onset (rhythm) detection and assessment, driven by
// synthesised piano audio.
import { suite, test, assert, equal, near } from './harness.js';
import { PitchDetector, PitchStream, NoteSegmenter, isVoiced } from '../js/pitch.js';
import { OnsetDetector, assessRhythm } from '../js/onset.js';
import { PitchFollower, ChordFollower, assessPerformance, expectedNotes, buildFeedback, usesChordCheck } from '../js/assess.js';
import { SpectrumStream, checkChord, estimateTuning } from '../js/chord.js';
import { generateScore } from '../js/generator.js';
import { LIBRARY, BOOK } from '../js/library.js';
import { midiToFreq } from '../js/theory.js';
import { addTone, addNoise, render, feed, makeNoise } from './synth.js';

const RATES = [44100, 48000];

function toneFrames(fs, midi, opts = {}) {
  const buf = new Float32Array(Math.round(0.9 * fs));
  addTone(buf, fs, 0.1, midi, 0.7, opts);
  if (opts.noiseLevel) addNoise(buf, opts.noiseLevel);
  const frames = feed(new PitchStream(fs), buf);
  return frames.filter((f) => f.t > 0.2 && f.t < 0.7);
}

suite('pitch detection', () => {
  test('pure sine waves are measured to within 3 cents', () => {
    for (const fs of RATES) {
      const det = new PitchDetector(fs / 2, 2048);
      for (const midi of [36, 43, 48, 55, 60, 64, 69, 72, 79, 84, 91, 96]) {
        const f = midiToFreq(midi);
        const x = new Float32Array(2048);
        for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * f * i) / (fs / 2));
        const hit = det.detect(x);
        assert(hit, `no pitch for midi ${midi}`);
        near(1200 * Math.log2(hit.freq / f), 0, 3, `midi ${midi} @${fs}`);
        assert(hit.clarity > 0.95, `clarity for midi ${midi}`);
      }
    }
  });

  test('every piano note C2–C7 is identified (61 notes × 2 sample rates)', () => {
    for (const fs of RATES) {
      for (let midi = 36; midi <= 96; midi++) {
        const frames = toneFrames(fs, midi);
        const voiced = frames.filter((f) => isVoiced(f));
        assert(voiced.length >= frames.length * 0.9, `midi ${midi} @${fs}: only ${voiced.length}/${frames.length} frames voiced`);
        for (const f of voiced) equal(f.note, midi, `midi ${midi} @${fs} frame at ${f.t.toFixed(3)}`);
      }
    }
  });

  test('bass notes with an almost-missing fundamental are not heard an octave high', () => {
    for (let midi = 36; midi <= 59; midi++) {
      const voiced = toneFrames(48000, midi, { weakFundamental: true }).filter((f) => isVoiced(f));
      assert(voiced.length >= 10, `midi ${midi}: too few voiced frames`);
      for (const f of voiced) equal(f.note, midi, `midi ${midi}`);
    }
  });

  test('a piano tuned 30 cents sharp or flat still maps to the right notes', () => {
    for (const cents of [-30, 30]) {
      for (let midi = 40; midi <= 88; midi += 4) {
        const voiced = toneFrames(44100, midi, { detuneCents: cents }).filter((f) => isVoiced(f));
        assert(voiced.length >= 10, `midi ${midi}`);
        for (const f of voiced) {
          equal(f.note, midi, `midi ${midi} detuned ${cents}`);
          near(f.cents, cents, 20, `cents reading for midi ${midi}`); // inharmonic partials read slightly sharp
        }
      }
    }
  });

  test('works through room noise (about 20 dB below the note)', () => {
    for (let midi = 40; midi <= 88; midi += 3) {
      const frames = toneFrames(48000, midi, { noiseLevel: 0.02 });
      const voiced = frames.filter((f) => isVoiced(f));
      assert(voiced.length >= frames.length * 0.8, `midi ${midi}: ${voiced.length}/${frames.length} voiced`);
      for (const f of voiced) equal(f.note, midi, `midi ${midi} in noise`);
    }
  });

  test('silence and plain noise produce no notes', () => {
    const fs = 48000;
    const silent = feed(new PitchStream(fs), new Float32Array(fs));
    equal(silent.filter((f) => isVoiced(f)).length, 0, 'silence');
    const noisy = new Float32Array(fs * 2);
    addNoise(noisy, 0.2);
    const frames = feed(new PitchStream(fs), noisy);
    equal(frames.filter((f) => isVoiced(f)).length, 0, 'white noise');
    const seg = new NoteSegmenter();
    equal(frames.flatMap((f) => seg.push(f)).filter((e) => e.type === 'on').length, 0, 'segmenter on noise');
  });
});

function segment(fs, events, opts) {
  const { samples } = render(fs, events, opts);
  const seg = new NoteSegmenter();
  return feed(new PitchStream(fs), samples).flatMap((f) => seg.push(f));
}

suite('note segmentation', () => {
  test('a scale is heard as eight notes in order', () => {
    for (const fs of RATES) {
      const scale = [60, 62, 64, 65, 67, 69, 71, 72];
      const ons = segment(fs, scale.map((midi, i) => ({ t: i * 0.5, midi, dur: 0.48 }))).filter((e) => e.type === 'on');
      equal(ons.map((e) => e.midi).join(' '), scale.join(' '), `@${fs}`);
    }
  });

  test('repeated notes are separated by their attacks', () => {
    const seq = [60, 60, 60, 62, 62, 60, 67, 67, 67, 67];
    const ons = segment(48000, seq.map((midi, i) => ({ t: i * 0.45, midi, dur: 0.4 }))).filter((e) => e.type === 'on');
    equal(ons.map((e) => e.midi).join(' '), seq.join(' '));
    assert(ons.every((e) => e.attack), 'each note carries an attack');
  });

  test('a long held note is one note, not several', () => {
    const events = [{ t: 0, midi: 55, dur: 3 }, { t: 3.1, midi: 72, dur: 2 }];
    for (const base of [0, -17, 12]) {
      const ons = segment(48000, events.map((e) => ({ ...e, midi: e.midi + base }))).filter((e) => e.type === 'on' && !e.soft);
      equal(ons.map((e) => e.midi).join(' '), `${55 + base} ${72 + base}`);
    }
  });

  test('fast semiquavers (♩ = 72) are all caught, in both hands’ registers', () => {
    const ioi = 60 / 72 / 4;
    for (const base of [43, 60, 76]) {
      const seq = [0, 2, 4, 5, 7, 5, 4, 2, 0, 4, 7, 12].map((s) => base + s);
      const ons = segment(48000, seq.map((midi, i) => ({ t: i * ioi, midi, dur: ioi * 0.95 }))).filter((e) => e.type === 'on');
      equal(ons.map((e) => e.midi).join(' '), seq.join(' '), `base ${base}`);
    }
  });

  test('finger-legato playing (notes overlapping slightly) keeps the right order', () => {
    const seq = [60, 64, 67, 72, 67, 64, 60];
    const ons = segment(48000, seq.map((midi, i) => ({ t: i * 0.5, midi, dur: 0.5 })), { overlap: 0.06 }).filter((e) => e.type === 'on');
    const follower = new PitchFollower(seq.map((midi) => ({ midi })));
    for (const e of segment(48000, seq.map((midi, i) => ({ t: i * 0.5, midi, dur: 0.5 })), { overlap: 0.06 })) follower.onEvent(e);
    assert(ons.length >= seq.length, 'all notes produce an event');
    equal(follower.summary().correct, seq.length, 'follower gets every note first time');
  });
});

function detectOnsets(fs, events, opts) {
  const { samples, lead } = render(fs, events, opts);
  return feed(new OnsetDetector(fs), samples).map((o) => o.t - lead);
}

function checkOnsets(found, truth, tol, label) {
  equal(found.length, truth.length, `${label}: onset count (found ${found.map((t) => t.toFixed(2)).join(',')})`);
  let bias = 0;
  truth.forEach((t, i) => {
    near(found[i], t, tol, `${label}: onset ${i}`);
    bias += found[i] - t;
  });
  return bias / truth.length;
}

suite('onset (rhythm) detection', () => {
  test('note onsets are timed to within 25 ms across the keyboard', () => {
    for (const fs of RATES) {
      for (const base of [36, 48, 60, 72, 84]) {
        const events = [0, 4, 7, 12, 7, 4, 0, 0].map((s, i) => ({ t: i * 0.5, midi: base + s, dur: 0.45 }));
        const bias = checkOnsets(detectOnsets(fs, events), events.map((e) => e.t), 0.025, `base ${base} @${fs}`);
        near(bias, 0, 0.012, `mean timing bias base ${base} @${fs}`);
      }
    }
  });

  test('repeated notes on one key are separate onsets', () => {
    const events = Array.from({ length: 10 }, (_, i) => ({ t: i * 0.4, midi: 64, dur: 0.36 }));
    checkOnsets(detectOnsets(48000, events), events.map((e) => e.t), 0.025, 'repeats');
  });

  test('a mix of loud and soft notes is all detected', () => {
    const amps = [0.4, 0.08, 0.3, 0.06, 0.4, 0.1, 0.05, 0.35];
    const events = amps.map((amp, i) => ({ t: i * 0.5, midi: 60 + (i % 5) * 2, dur: 0.45, amp }));
    checkOnsets(detectOnsets(44100, events), events.map((e) => e.t), 0.03, 'dynamics');
  });

  test('long held notes do not create false onsets', () => {
    const events = [{ t: 0, midi: 48, dur: 3.5 }, { t: 4, midi: 67, dur: 3.5 }];
    checkOnsets(detectOnsets(48000, events), [0, 4], 0.025, 'held notes');
  });

  test('semiquavers at ♩ = 80 are resolved', () => {
    const ioi = 60 / 80 / 4;
    const events = Array.from({ length: 16 }, (_, i) => ({ t: i * ioi, midi: 60 + [0, 2, 4, 5][i % 4], dur: ioi * 0.9 }));
    checkOnsets(detectOnsets(48000, events), events.map((e) => e.t), 0.025, 'semiquavers');
  });

  test('claps and taps are detected (no pitch needed)', () => {
    const times = [0, 0.5, 0.75, 1.0, 1.5, 2.0, 2.25, 2.5, 3.0];
    const found = detectOnsets(48000, times.map((t) => ({ t, clap: true, dur: 0.05 })));
    checkOnsets(found, times, 0.025, 'claps');
  });

  test('legato (overlapping) notes still register', () => {
    const events = [60, 62, 64, 65, 67, 65, 64, 62].map((midi, i) => ({ t: i * 0.4, midi, dur: 0.4 }));
    checkOnsets(detectOnsets(48000, events, { overlap: 0.06 }), events.map((e) => e.t), 0.03, 'finger legato');
    checkOnsets(detectOnsets(48000, events, { overlap: 0.5 }), events.map((e) => e.t), 0.03, 'pedalled');
  });

  test('dropped audio blocks do not shift the timing of later onsets or pitches', () => {
    const fs = 48000;
    const events = Array.from({ length: 12 }, (_, i) => ({ t: i * 0.5, midi: 60 + (i % 5), dur: 0.45 }));
    const { samples, lead } = render(fs, events);
    const onset = new OnsetDetector(fs);
    const pitch = new PitchStream(fs);
    const found = [];
    const frames = [];
    // lose 0.2 s of audio twice (blocks never delivered), as a struggling device would
    const lost = (i) => (i >= fs * 1.6 && i < fs * 1.8) || (i >= fs * 3.6 && i < fs * 3.8);
    for (let i = 0; i < samples.length; i += 512) {
      if (lost(i)) continue;
      const part = samples.subarray(i, Math.min(samples.length, i + 512));
      for (const o of onset.push(part, i)) found.push(o.t - lead);
      for (const f of pitch.push(part, i)) frames.push(f);
    }
    for (const e of events) {
      const inGap = lost((e.t + lead) * fs) || lost((e.t + lead) * fs - 2048);
      if (inGap) continue;
      const hit = found.find((t) => Math.abs(t - e.t) < 0.03);
      assert(hit !== undefined, `onset at ${e.t}s not found near its true time (found ${found.map((t) => t.toFixed(2)).join(',')})`);
      const mid = frames.filter((f) => f.t - lead > e.t + 0.15 && f.t - lead < e.t + 0.4 && isVoiced(f));
      assert(mid.length > 3 && mid.every((f) => f.note === e.midi), `pitch after a gap is mis-timed at ${e.t}s`);
    }
  });

  test('silence and steady noise give no onsets', () => {
    const fs = 48000;
    equal(feed(new OnsetDetector(fs), new Float32Array(fs * 2)).length, 0, 'silence');
    const noisy = new Float32Array(fs * 3);
    addNoise(noisy, 0.01);
    const found = feed(new OnsetDetector(fs), noisy).filter((o) => o.t > 0.2);
    equal(found.length, 0, 'steady noise');
  });
});

// ---------------------------------------------------------------- rhythm assessment (pure logic)

const GRID = [0, 0.5, 1, 1.5, 2, 2.25, 2.5, 3, 3.5, 4, 5, 5.5, 6];

suite('rhythm assessment', () => {
  test('a perfect performance scores 100%', () => {
    const r = assessRhythm(GRID, GRID.map((t) => t + 3), { beatSec: 0.5 });
    equal(r.counts.ok, GRID.length);
    equal(r.score, 1);
    near(r.ratio, 1, 0.01);
  });

  test('audio latency (a constant delay) is not counted as lateness', () => {
    const r = assessRhythm(GRID, GRID.map((t) => t + 10.13), { beatSec: 0.5, anchor: 10 });
    equal(r.counts.ok, GRID.length);
  });

  test('small human timing wobble (±25 ms) still counts as on time', () => {
    const rnd = makeNoise(42);
    const r = assessRhythm(GRID, GRID.map((t) => t + 2 + 0.025 * rnd()), { beatSec: 0.5 });
    equal(r.counts.ok, GRID.length);
  });

  test('a steady but slower tempo is recognised and reported, not punished', () => {
    const r = assessRhythm(GRID, GRID.map((t) => 1 + t * 1.15), { beatSec: 0.5 });
    equal(r.counts.ok, GRID.length);
    near(r.ratio, 1.15, 0.02);
  });

  test('one late note is flagged late; the rest stay on time', () => {
    const played = GRID.map((t, i) => t + 1 + (i === 6 ? 0.14 : 0));
    const r = assessRhythm(GRID, played, { beatSec: 0.5 });
    equal(r.notes[6].status, 'late');
    equal(r.counts.ok, GRID.length - 1);
  });

  test('one early note is flagged early', () => {
    const played = GRID.map((t, i) => t + 1 - (i === 9 ? 0.15 : 0));
    const r = assessRhythm(GRID, played, { beatSec: 0.5 });
    equal(r.notes[9].status, 'early');
    equal(r.counts.early, 1);
  });

  test('a left-out note is reported as missed', () => {
    const played = GRID.filter((_, i) => i !== 4).map((t) => t + 1);
    const r = assessRhythm(GRID, played, { beatSec: 0.5 });
    equal(r.notes[4].status, 'missed');
    equal(r.counts.missed, 1);
    equal(r.counts.ok, GRID.length - 1);
  });

  test('an extra sound is reported as extra without disturbing the match', () => {
    const played = GRID.map((t) => t + 1).concat([1 + 4.5]).sort((a, b) => a - b);
    const r = assessRhythm(GRID, played, { beatSec: 0.5 });
    equal(r.counts.extra, 1);
    equal(r.counts.ok, GRID.length);
  });

  test('a mid-piece pause counts as one hesitation, not a string of late notes', () => {
    const played = GRID.map((t, i) => t + 1 + (i >= 7 ? 0.9 : 0));
    const r = assessRhythm(GRID, played, { beatSec: 0.5 });
    equal(r.counts.hesitations, 1);
    assert(r.notes[7].hesitation, 'hesitation at the right note');
    equal(r.counts.ok, GRID.length - 1);
    assert(r.score > 0.9 && r.score < 1);
  });

  test('uneven rhythm (dotted figures played straight) loses marks', () => {
    const dotted = [0, 0.75, 1, 1.75, 2, 2.75, 3, 3.75, 4];
    const straight = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
    const r = assessRhythm(dotted, straight.map((t) => t + 1), { beatSec: 0.5 });
    assert(r.score < 0.8, `score ${r.score}`);
    assert(r.counts.early >= 3, 'the short notes come early');
  });

  test('no sound at all scores zero; random tapping scores low', () => {
    equal(assessRhythm(GRID, [], { beatSec: 0.5 }).score, 0);
    const rnd = makeNoise(7);
    const taps = Array.from({ length: 12 }, () => 1 + 3 * (rnd() + 1)).sort((a, b) => a - b);
    assert(assessRhythm(GRID, taps, { beatSec: 0.5 }).score < 0.6);
  });
});

suite('pitch follower', () => {
  const notes = [60, 62, 62, 64, 60].map((midi) => ({ midi }));
  const on = (midi, attack = true) => ({ type: 'on', midi, t: 0, attack });
  const hold = (midi) => ({ type: 'hold', midi, t: 0 });

  test('correct notes advance; a repeated note needs a new attack', () => {
    const f = new PitchFollower(notes);
    equal(f.onEvent(on(60)).type, 'correct');
    equal(f.onEvent(on(62)).type, 'correct');
    equal(f.onEvent(on(62, false)), null, 'ringing-on of the same pitch is ignored');
    equal(f.index, 2);
    equal(f.onEvent(on(62, true)).type, 'correct');
    f.onEvent(on(64));
    f.onEvent(on(60));
    assert(f.done);
    equal(f.summary().score, 1);
  });

  test('a wrong note counts only once it is held, and the note is then marked corrected', () => {
    const f = new PitchFollower(notes);
    f.onEvent(on(60));
    equal(f.onEvent(on(65)), null, 'a brief blip is not yet an error');
    equal(f.onEvent(hold(65)).type, 'wrong');
    equal(f.onEvent(on(62)).type, 'correct');
    const s = f.summary();
    equal(s.notes[1].status, 'corrected');
    equal(s.notes[1].wrong[0], 65);
    equal(s.correct, 1);
  });

  test('keep going: the cursor catches up when the player has moved on', () => {
    const line = [60, 62, 64, 65, 67, 69, 71, 72].map((midi) => ({ midi }));
    // one note left out
    let f = new PitchFollower(line);
    f.onEvent(on(60));
    f.onEvent(on(64));
    equal(f.onEvent(on(65)).type, 'resync');
    equal(f.index, 4);
    equal(f.summary().notes[1].status, 'skipped');
    // two notes left out, with a wrong note on the way
    f = new PitchFollower(line);
    f.onEvent(on(60));
    f.onEvent(on(61));
    f.onEvent(hold(61));
    f.onEvent(on(65));
    const r = f.onEvent(on(67));
    equal(r.type, 'resync');
    equal(r.skipped, 2);
    equal(f.index, 5);
    const sum = f.summary();
    equal(sum.skipped, 2);
    equal(sum.correct, 3);
    // a single stray note that happens to match something later does not move the cursor
    f = new PitchFollower(line);
    f.onEvent(on(60));
    f.onEvent(on(65));
    equal(f.index, 1);
    equal(f.onEvent(on(62)).type, 'correct');
  });

  test('the hold of a correct note is never mistaken for an error on the next note', () => {
    const f = new PitchFollower(notes);
    f.onEvent(on(60));
    equal(f.onEvent(hold(60)), null);
    equal(f.index, 1);
    equal(f.summary().notes[1].wrong.length, 0);
  });
});

suite('pitch follower: quick slips', () => {
  test('a wrong note struck and let go before it is held still counts as a slip', () => {
    const f = new PitchFollower([60, 66, 67].map((midi) => ({ midi })));
    f.onEvent({ type: 'on', midi: 60, t: 0.5, attack: true });
    equal(f.onEvent({ type: 'on', midi: 65, t: 1.0, attack: true }), null, 'F natural instead of F sharp');
    equal(f.onEvent({ type: 'on', midi: 66, t: 1.3, attack: true }).type, 'correct');
    const s = f.summary();
    equal(s.notes[1].status, 'corrected');
    equal(s.notes[1].wrong[0], 65);
  });
});

// ---------------------------------------------------------------- chord-aware check

// A piano less tidy than the default synthesiser: inharmonicity rising into the treble, the
// stretched tuning of a real piano, a few cents of unison spread and uneven touch.
function realTone(buf, fs, t, midi, dur, amp, rnd, tuning = 0) {
  addTone(buf, fs, t, midi, dur, {
    amp: amp * (0.7 + 0.5 * Math.abs(rnd())),
    inharmonicity: 0.0004 * 2 ** ((midi - 60) / 12),
    detuneCents: tuning + (midi - 69) * 0.45 + 4 * rnd(),
  });
}

function chordTrials(count, seed, tuning = 0) {
  const rnd = makeNoise(seed);
  const R = () => (rnd() + 1) / 2;
  const shapes = [[0, 4, 7], [0, 3, 7], [0, 7], [0, 4], [0, 12], [-12, 0, 4, 7], [0, 5, 9], [0]];
  const out = { right: 0, rightTotal: 0, named: 0, flagged: 0, wrongTotal: 0, passedWrong: 0 };
  for (let trial = 0; trial < count; trial++) {
    const root = 40 + Math.floor(R() * 40);
    let notes = shapes[Math.floor(R() * shapes.length)].map((x) => root + x);
    if (R() < 0.6) notes.push(root + 12 + Math.floor(R() * 12));
    notes = [...new Set(notes)].filter((m) => m >= 36 && m <= 96).sort((a, b) => a - b);
    const wrongIdx = trial % 2 ? Math.floor(R() * notes.length) : -1;
    const delta = [1, -1, 2, -2][Math.floor(R() * 4)];
    const played = notes.map((m, i) => (i === wrongIdx ? m + delta : m));
    if (wrongIdx >= 0 && notes.includes(played[wrongIdx])) continue;
    const fs = 48000;
    const buf = new Float32Array(Math.round(1.6 * fs));
    realTone(buf, fs, 0.1, root - 12 >= 33 ? root - 12 : root + 5, 1.4, 0.15, rnd, tuning); // something already sounding
    for (const m of played) realTone(buf, fs, 0.6, m, 0.6, m === notes[notes.length - 1] ? 0.3 : 0.2, rnd, tuning);
    addNoise(buf, 0.004, trial + 1);
    const frames = feed(new SpectrumStream(fs), buf);
    const res = checkChord(frames, 0.6, notes, Infinity, estimateTuning(frames), { held: true });
    res.parts.forEach((p, i) => {
      if (i === wrongIdx) {
        out.wrongTotal++;
        if (p.status === 'wrong' && p.heard === played[i]) out.named++;
        if (p.status !== 'correct') out.flagged++;
        else out.passedWrong++;
      } else {
        out.rightTotal++;
        if (p.status === 'correct') out.right++;
      }
    });
  }
  return out;
}

suite('chord-aware check (every written note judged on its own)', () => {
  test('right notes pass and a wrong note inside a chord is named (120 random chords)', () => {
    const r = chordTrials(120, 42);
    assert(r.right >= r.rightTotal * 0.98, `right notes passed ${r.right}/${r.rightTotal}`);
    assert(r.named >= r.wrongTotal * 0.9, `wrong notes named ${r.named}/${r.wrongTotal}`);
    assert(r.passedWrong <= 1, `wrong notes passed as right: ${r.passedWrong}/${r.wrongTotal}`);
  });

  test('a piano tuned 35 cents flat or 30 cents sharp is judged just as well', () => {
    for (const tuning of [-35, 30]) {
      const r = chordTrials(60, 7, tuning);
      assert(r.right >= r.rightTotal * 0.97, `${tuning}: right notes passed ${r.right}/${r.rightTotal}`);
      assert(r.named >= r.wrongTotal * 0.85, `${tuning}: wrong notes named ${r.named}/${r.wrongTotal}`);
    }
  });

  test('a sharp played as a natural is caught in the melody, the bass and the middle of a chord', () => {
    const fs = 48000;
    const rnd = makeNoise(3);
    // D major: F sharp 4 over D3 + A3; C sharp 3 under E4 + A4; G sharp 4 in A major triad
    const cases = [
      { written: [50, 57, 66], played: [50, 57, 65], slip: [66, 65] },
      { written: [49, 64, 69], played: [48, 64, 69], slip: [49, 48] },
      { written: [57, 61, 64, 68], played: [57, 60, 64, 68], slip: [61, 60] },
      { written: [46, 53, 70], played: [47, 53, 70], slip: [46, 47] }, // a flat played as a natural
    ];
    for (const c of cases) {
      const buf = new Float32Array(Math.round(1.4 * fs));
      for (const m of c.played) realTone(buf, fs, 0.4, m, 0.7, 0.25, rnd);
      addNoise(buf, 0.003, 9);
      const frames = feed(new SpectrumStream(fs), buf);
      const res = checkChord(frames, 0.4, c.written);
      for (const p of res.parts) {
        if (p.midi === c.slip[0]) {
          equal(p.status, 'wrong', `written ${p.midi} in ${c.written}`);
          equal(p.heard, c.slip[1], `heard instead of ${p.midi}`);
        } else equal(p.status, 'correct', `${p.midi} in ${c.written}`);
      }
    }
  });
});

// The untimed Pitch step as a student uses it: play the highlighted moment, wait; if the
// cursor has not moved, play it again (correctly this time).
function pitchSession(score, slips = {}) {
  const fs = 48000;
  const step = 0.7;
  const exp = expectedNotes(score);
  const follower = new ChordFollower(exp.notes);
  const onset = new OnsetDetector(fs);
  const stream = new SpectrumStream(fs);
  const rnd = makeNoise(11);
  const spectra = [];
  const queue = [];
  const tried = new Set();
  let tail = new Float32Array(0);
  let pos = 0;
  for (let attempt = 0; !follower.done && attempt < exp.notes.length * 4; attempt++) {
    const i = follower.index;
    const n = exp.notes[i];
    const first = !tried.has(i);
    tried.add(i);
    const buf = new Float32Array(Math.round(step * fs * 2));
    buf.set(tail);
    for (const p of n.parts) {
      const m = first && slips[`${i}:${p.midi}`] !== undefined ? slips[`${i}:${p.midi}`] : p.midi;
      realTone(buf, fs, 0.02, m, 0.55, p.midi === n.midi ? 0.3 : 0.22, rnd);
    }
    addNoise(buf, 0.003, attempt + 1);
    const seg = buf.subarray(0, Math.round(step * fs));
    tail = buf.slice(seg.length);
    for (let k = 0; k < seg.length; k += 512) {
      const part = seg.subarray(k, k + 512);
      for (const o of onset.push(part, pos + k)) queue.push(o.t);
      for (const f of stream.push(part, pos + k)) spectra.push(f);
      const last = spectra.length ? spectra[spectra.length - 1].end : 0;
      while (spectra.length && spectra[0].end < last - 3) spectra.shift();
      while (queue.length && !follower.done && last >= queue[0] + follower.settle(spectra)) {
        const t = queue.shift();
        follower.onAttack(spectra, t, queue.length ? queue[0] : Infinity, estimateTuning(spectra));
      }
    }
    pos += seg.length;
  }
  return { exp, sum: follower.summary() };
}

suite('pitch step with notes together (chord follower)', () => {
  test('accurate playing: every moment is accepted first time (Grades 3, 5, 8)', () => {
    for (const level of [3, 5, 8]) {
      const { exp, sum } = pitchSession(generateScore(level, { seed: 2 }));
      assert(usesChordCheck(exp.notes), 'two-hand piece');
      equal(sum.correct, sum.total, `Grade ${level}: ${JSON.stringify(sum.notes.filter((n) => n.status !== 'correct').slice(0, 3))}`);
    }
  });

  test('a wrong note anywhere in a chord is recorded with the note written and the note heard', () => {
    const score = generateScore(6, { seed: 3 });
    const exp = expectedNotes(score);
    const rnd = makeNoise(5);
    const slips = {};
    exp.notes.forEach((n, i) => {
      if (i % 4 !== 1) return;
      const p = n.parts[Math.floor(Math.abs(rnd()) * n.parts.length) % n.parts.length];
      const to = p.midi + (rnd() > 0 ? 1 : -1);
      if (!n.midis.includes(to)) slips[`${i}:${p.midi}`] = to;
    });
    const { sum } = pitchSession(score, slips);
    let named = 0;
    const keys = Object.keys(slips);
    for (const key of keys) {
      const [i, written] = key.split(':').map(Number);
      const r = sum.notes[i];
      if (r.status === 'corrected' && r.slips.some((x) => x.written === written && x.heard === slips[key])) named++;
    }
    assert(named >= keys.length * 0.9, `named ${named}/${keys.length}`);
    const others = sum.notes.filter((r, i) => r.status !== 'correct' && !keys.some((k) => Number(k.split(':')[0]) === i));
    equal(others.length, 0, `moments blamed wrongly: ${JSON.stringify(others.slice(0, 3))}`);
  });
});

// ---------------------------------------------------------------- end to end

// wrong: { momentIndex: midi } replaces the melody note; swap: { 'momentIndex:writtenMidi': midi }
// replaces any written note (an inner note of a chord, the other hand ...)
function perform(score, { fs = 48000, tempoRatio = 1, latency = 0.08, wrong = {}, swap = {}, shift = {}, skip = [], overlap = 0 } = {}) {
  const exp = expectedNotes(score);
  const events = [];
  exp.notes.forEach((n, i) => {
    if (skip.includes(i)) return;
    const t = (n.start + exp.pickupSec) * tempoRatio + (shift[i] || 0);
    const next = exp.notes[i + 1];
    const gap = next ? (next.start - n.start) * tempoRatio : n.dur * tempoRatio;
    // every note struck at this moment: the melody is released before the next note, the
    // accompanying hand holds its notes for their written length
    for (const p of n.parts) {
      const mel = p.midi === n.midi;
      const sw = swap[`${i}:${p.midi}`];
      events.push({ t, midi: sw !== undefined ? sw : mel && wrong[i] !== undefined ? wrong[i] : p.midi, dur: (mel ? Math.min(p.dur * tempoRatio, gap) : p.dur * tempoRatio) * 0.93, amp: mel ? 0.3 : 0.22 });
    }
  });
  const { samples, lead } = render(fs, events, { overlap });
  const pitch = new PitchStream(fs);
  const onset = new OnsetDetector(fs);
  const both = usesChordCheck(exp.notes);
  const spec = both ? new SpectrumStream(fs) : null;
  const frames = [];
  const onsets = [];
  const spectra = [];
  for (let i = 0; i < samples.length; i += 512) {
    const part = samples.subarray(i, Math.min(samples.length, i + 512));
    for (const f of pitch.push(part, i)) frames.push(f);
    for (const o of onset.push(part, i)) onsets.push(o.t);
    if (spec) for (const f of spec.push(part, i)) spectra.push(f);
  }
  // the app's clock: note time 0 was scheduled at `lead + pickup` but the sound arrives `latency` later
  const anchor = lead + exp.pickupSec - latency;
  return { exp, frames, onsets, anchor, spectra: both ? spectra : null };
}

// The Pitch step as the app runs it: the single-pitch path for a single line, onsets plus
// the chord-aware check where notes sound together.
function pitchStep(exp, { frames, onsets, spectra }) {
  if (spectra) {
    const follower = new ChordFollower(exp.notes);
    const tuning = estimateTuning(spectra);
    onsets.forEach((t, i) => follower.onAttack(spectra, t, i + 1 < onsets.length ? onsets[i + 1] : Infinity, tuning));
    return follower;
  }
  const follower = new PitchFollower(exp.notes);
  {
    const seg = new NoteSegmenter();
    for (const f of frames) for (const e of seg.push(f)) follower.onEvent(e);
  }
  return follower;
}

suite('end to end (score → synthesised piano → detectors → assessment)', () => {
  for (const levelId of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    test(`Level ${levelId}: accurate performances of generated pieces score ≥ 97% on pitch and rhythm`, () => {
      for (const seed of [11, 23]) {
        const score = generateScore(levelId, { seed });
        const take = perform(score, { fs: seed === 11 ? 48000 : 44100 });
        const { exp, frames, onsets, anchor, spectra } = take;
        const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
        assert(res.pitchScore >= 0.97, `${score.id} pitch ${res.pitchScore.toFixed(3)} ${JSON.stringify(res.notes.filter((n) => n.pitch !== 'correct').slice(0, 3))}`);
        assert(res.rhythmScore >= 0.97, `${score.id} rhythm ${res.rhythmScore.toFixed(3)} ${JSON.stringify(res.counts)}`);

        // the same audio through the Pitch step
        const sum = pitchStep(exp, take).summary();
        assert(sum.correct >= Math.ceil(sum.total * 0.97), `${score.id} pitch step ${sum.correct}/${sum.total} ${JSON.stringify(sum.notes.filter((n) => n.status !== 'correct').slice(0, 3))}`);
      }
    });
  }

  test('the Pitch step finds its place again after an attack the onset detector missed', () => {
    for (const [levelId, seed, drop] of [[6, 11, 12], [8, 23, 20], [7, 23, 30]]) {
      const score = generateScore(levelId, { seed });
      const take = perform(score);
      assert(take.spectra, `${score.id}: expected a hands-together piece`);
      const onsets = take.onsets.filter((_, i) => i !== drop);
      const sum = pitchStep(take.exp, { ...take, onsets }).summary();
      assert(sum.correct >= sum.total - 4, `${score.id}: ${sum.correct}/${sum.total} after one missed attack`);
    }
  });

  test('every library piece is recognised when played accurately', () => {
    for (const score of LIBRARY) {
      const { exp, frames, onsets, anchor, spectra } = perform(score);
      const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
      assert(res.pitchScore >= 0.97, `${score.id} pitch ${res.pitchScore.toFixed(3)} ${JSON.stringify(res.notes.filter((n) => n.pitch !== 'correct').slice(0, 3))}`);
      assert(res.rhythmScore >= 0.97, `${score.title} rhythm ${res.rhythmScore.toFixed(3)} ${JSON.stringify(res.counts)}`);
    }
  });

  test('every book exercise is recognised when played accurately', () => {
    for (const score of BOOK) {
      const { exp, frames, onsets, anchor, spectra } = perform(score);
      const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
      assert(res.pitchScore >= 0.97, `${score.id} pitch ${res.pitchScore.toFixed(3)} ${JSON.stringify(res.notes.filter((n) => n.pitch !== 'correct').slice(0, 3))}`);
      assert(res.rhythmScore >= 0.97, `${score.id} rhythm ${res.rhythmScore.toFixed(3)} ${JSON.stringify(res.counts)}`);
    }
  });

  test('wrong notes are pinpointed (and nothing else is blamed)', () => {
    const score = generateScore(3, { seed: 5 });
    const exp0 = expectedNotes(score);
    const wrong = { 3: exp0.notes[3].midi + 2, 9: exp0.notes[9].midi - 1, 14: exp0.notes[14].midi + 12 };
    const take = perform(score, { wrong });
    const { exp, frames, onsets, anchor, spectra } = take;
    const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
    const flagged = res.notes.filter((n) => n.pitch !== 'correct').map((n) => n.index);
    equal(flagged.join(','), '3,9,14');
    equal(res.notes[3].heard, wrong[3]);
    equal(res.notes[14].heard, wrong[14]);
    assert(res.rhythmScore >= 0.97, 'rhythm unaffected by wrong pitches');
    const fb = buildFeedback('perform', score, exp.notes, res);
    equal(fb.slips.length, 3);

    // Pitch step on the same take: three notes are not matched first time
    assert(pitchStep(exp, take).summary().correct < exp.notes.length, 'pitch step notices');
  });

  test('accidentals played as naturals are caught in a single line (Perform and Pitch steps)', () => {
    // a one-hand piece with sharps and flats: every altered note played as its natural
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const score = generateScore(2, { seed });
      const exp0 = expectedNotes(score);
      if (usesChordCheck(exp0.notes)) continue;
      const altered = exp0.notes.map((n, i) => ({ n, i })).filter(({ n }) => n.pitch && n.pitch.a !== 0).slice(0, 3);
      if (!altered.length) continue;
      const wrong = {};
      for (const { n, i } of altered) wrong[i] = n.midi - n.pitch.a;
      const take = perform(score, { wrong });
      const res = assessPerformance(take.exp.notes, take.onsets, take.frames, { beatSec: take.exp.beatSec, anchor: take.anchor, spectra: take.spectra });
      for (const { i } of altered) {
        equal(res.notes[i].pitch, 'wrong', `${score.id} note ${i}`);
        equal(res.notes[i].heard, wrong[i], `${score.id} note ${i} heard`);
      }
      const fb = buildFeedback('perform', score, take.exp.notes, res);
      assert(fb.tips.some((t) => /key signature and accidentals/.test(t)), 'accidental tip');
      const sum = pitchStep(take.exp, take).summary();
      for (const { i } of altered) assert(sum.notes[i].status !== 'correct', `${score.id} pitch step note ${i}: ${sum.notes[i].status}`);
    }
  });

  test('in a hands-together piece every note of every chord is judged (Perform step)', () => {
    const score = generateScore(5, { seed: 7 });
    const exp0 = expectedNotes(score);
    // a wrong note in the accompanying hand, an inner note and the melody, at different moments
    const chords = exp0.notes.map((n, i) => ({ n, i })).filter(({ n }) => n.midis.length >= 2);
    const pick = [chords[2], chords[6], chords[10]].filter(Boolean);
    const swap = {};
    const expect = [];
    pick.forEach(({ n, i }, k) => {
      const sorted = n.midis.slice().sort((a, b) => a - b);
      const written = k === 0 ? sorted[0] : k === 1 ? sorted[Math.floor(sorted.length / 2)] : n.midi;
      let to = written - 1;
      if (n.midis.includes(to)) to = written + 1;
      swap[`${i}:${written}`] = to;
      expect.push({ i, written, to });
    });
    const take = perform(score, { swap });
    const res = assessPerformance(take.exp.notes, take.onsets, take.frames, { beatSec: take.exp.beatSec, anchor: take.anchor, spectra: take.spectra });
    for (const e of expect) {
      const part = res.notes[e.i].parts.find((p) => p.midi === e.written);
      equal(part.status, 'wrong', `moment ${e.i}, written ${e.written}`);
      equal(part.heard, e.to, `moment ${e.i}, heard`);
      for (const p of res.notes[e.i].parts) if (p.midi !== e.written) equal(p.status, 'correct', `moment ${e.i}: the other note ${p.midi}`);
    }
    equal(res.counts.pitchWrong, expect.length);
    equal(res.counts.pitchCorrect, res.counts.notesTotal - expect.length);
    const fb = buildFeedback('perform', score, take.exp.notes, res);
    equal(fb.slips.length, expect.length);
    assert(fb.slips.some((x) => /left hand|right hand/.test(x.text)), 'slips name the hand');
  });

  test('rhythm errors are pinpointed while pitch stays 100%', () => {
    const score = generateScore(2, { seed: 8 });
    const exp0 = expectedNotes(score);
    const k = Math.min(5, exp0.notes.length - 2);
    const { exp, frames, onsets, anchor, spectra } = perform(score, { shift: { [k]: 0.17 } });
    const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
    equal(res.notes[k].rhythm, 'late');
    equal(res.pitchScore, 1);
    equal(res.notes.filter((n) => n.rhythm !== 'ok').length, 1);
  });

  test('a slower but steady performance keeps full marks and reports the tempo', () => {
    const score = generateScore(4, { seed: 31 });
    const { exp, frames, onsets, anchor, spectra } = perform(score, { tempoRatio: 1.18 });
    const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
    assert(res.rhythmScore >= 0.97, `rhythm ${res.rhythmScore}`);
    assert(res.pitchScore >= 0.97, `pitch ${res.pitchScore}`);
    near(res.rhythm.ratio, 1.18, 0.03);
  });

  test('a skipped note is reported missed', () => {
    const score = generateScore(1, { seed: 4 });
    const { exp, frames, onsets, anchor, spectra } = perform(score, { skip: [4] });
    const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
    equal(res.notes[4].rhythm, 'missed');
    equal(res.notes[4].pitch, 'missed');
    equal(res.counts.pitchCorrect, exp.notes.length - 1);
  });

  test('finger-legato playing is still assessed correctly', () => {
    const score = generateScore(3, { seed: 17 });
    const { exp, frames, onsets, anchor, spectra } = perform(score, { overlap: 0.06 });
    const res = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor, spectra });
    assert(res.pitchScore >= 0.9, `pitch ${res.pitchScore} ${JSON.stringify(res.notes.filter((n) => n.pitch !== 'correct').slice(0, 4))}`);
    assert(res.rhythmScore >= 0.95, `rhythm ${res.rhythmScore}`);
  });
});
