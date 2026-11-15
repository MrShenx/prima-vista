// Tests for theory, the curriculum, the generator and the library.
import { suite, test, assert, equal } from './harness.js';
import {
  keyInfo, meterInfo, pitchToMidi, pitchLabel, pitchVex, parsePitch, scalePitch, splitTicks,
  DURATIONS, midiName, freqToMidi, midiToFreq, chromaticLowerNeighbour, mod,
} from '../js/theory.js';
import { LEVELS } from '../js/levels.js';
import { generateScore, flattenScore } from '../js/generator.js';
import { LIBRARY } from '../js/library.js';

suite('theory', () => {
  test('pitch <-> midi', () => {
    equal(pitchToMidi(parsePitch('C4')), 60);
    equal(pitchToMidi(parsePitch('A4')), 69);
    equal(pitchToMidi(parsePitch('F#3')), 54);
    equal(pitchToMidi(parsePitch('Bb2')), 46);
    equal(pitchLabel(parsePitch('Eb5')), 'E♭5');
    equal(pitchVex(parsePitch('F#4')), 'f#/4');
    equal(midiName(61), 'C♯4');
    equal(midiName(61, true), 'D♭4');
    assert(Math.abs(freqToMidi(midiToFreq(57)) - 57) < 1e-9);
  });

  test('key signatures spell their scales correctly', () => {
    const spell = (k) => [0, 1, 2, 3, 4, 5, 6].map((d) => pitchLabel(scalePitch(keyInfo(k), 4, d)).replace(/\d/, '')).join(' ');
    equal(spell('C'), 'C D E F G A B');
    equal(spell('G'), 'G A B C D E F♯');
    equal(spell('Eb'), 'E♭ F G A♭ B♭ C D');
    equal(spell('B'), 'B C♯ D♯ E F♯ G♯ A♯');
    equal(spell('Db'), 'D♭ E♭ F G♭ A♭ B♭ C');
    equal(spell('Am'), 'A B C D E F G♯'); // harmonic minor: raised 7th
    equal(spell('Dm'), 'D E F G A B♭ C♯');
    equal(spell('Cm'), 'C D E♭ F G A♭ B');
    equal(spell('G#m'), 'G♯ A♯ B C♯ D♯ E F𝄪');
    equal(spell('Bbm'), 'B♭ C D♭ E♭ F G♭ A');
  });

  test('major and harmonic-minor scales have the right semitone pattern', () => {
    for (const lvl of LEVELS) {
      for (const k of lvl.keys) {
        const key = keyInfo(k);
        const midi = [0, 1, 2, 3, 4, 5, 6, 7].map((d) => pitchToMidi(scalePitch(key, 3, d)));
        const steps = midi.slice(1).map((m, i) => m - midi[i]).join('');
        equal(steps, key.mode === 'major' ? '2212221' : '2122131', `scale ${k}`);
      }
    }
  });

  test('octave numbering wraps at C', () => {
    const g = keyInfo('G');
    equal(pitchLabel(scalePitch(g, 4, 3)), 'C5');
    equal(pitchLabel(scalePitch(g, 4, -1)), 'F♯4');
    equal(pitchLabel(scalePitch(g, 4, -5)), 'B3');
  });

  test('chromatic lower neighbour', () => {
    equal(pitchLabel(chromaticLowerNeighbour(parsePitch('G4'))), 'F♯4');
    equal(pitchLabel(chromaticLowerNeighbour(parsePitch('C4'))), 'B3');
    equal(pitchLabel(chromaticLowerNeighbour(parsePitch('E4'))), 'D♯4');
    equal(pitchLabel(chromaticLowerNeighbour(parsePitch('Bb4'))), 'A4');
  });

  test('metres', () => {
    equal(meterInfo([4, 4]).barTicks, 192);
    equal(meterInfo([6, 8]).barTicks, 144);
    equal(meterInfo([6, 8]).beats.length, 2);
    equal(meterInfo([5, 8]).barTicks, 120);
    equal(meterInfo([7, 8]).barTicks, 168);
    equal(meterInfo([12, 8]).beats.length, 4);
    equal(meterInfo([5, 4]).barTicks, 240);
    equal(meterInfo([9, 8]).tempoUnit, 72);
    equal(splitTicks(120, meterInfo([6, 8])).join('+'), '72+48');
    equal(splitTicks(216, meterInfo([9, 8])).join('+'), '144+72');
    equal(splitTicks(144, meterInfo([4, 4])).join('+'), '144');
  });
});

// ---------------------------------------------------------------- generator

const SEEDS_PER_LEVEL = 400;

function checkScore(score, level) {
  const meter = meterInfo(score.time);
  const key = keyInfo(score.key);
  const tag = `${score.id} (${score.key} ${score.time.join('/')})`;
  assert(level.keys.includes(score.key), `${tag}: key not in level`);
  const form = level.forms.find((f) => f.time.join('/') === score.time.join('/'));
  assert(form, `${tag}: time signature not in level`);
  const fullBars = score.measures.filter((m) => !m.pickup).length;
  assert(form.bars.includes(fullBars), `${tag}: ${fullBars} bars not allowed`);

  // bar lengths
  score.measures.forEach((m, i) => {
    const sum = m.events.reduce((a, e) => a + e.ticks, 0);
    equal(sum, m.ticks, `${tag}: bar ${i} event ticks`);
    const last = i === score.measures.length - 1;
    if (m.pickup) {
      equal(i, 0, `${tag}: pickup position`);
      equal(m.ticks, score.pickupTicks, `${tag}: pickup length`);
    } else if (last) {
      equal(m.ticks, meter.barTicks - score.pickupTicks, `${tag}: final bar length`);
    } else {
      equal(m.ticks, meter.barTicks, `${tag}: bar ${i} length`);
    }
    for (const e of m.events) {
      assert(DURATIONS[e.ticks], `${tag}: un-notatable duration ${e.ticks}`);
      if (e.rest) assert(!e.tie, `${tag}: tied rest`);
      else assert(Number.isInteger(e.midi) && e.pitch, `${tag}: note without pitch`);
      assert(pitchToMidi(e.pitch || { l: 0, a: 0, o: 4 }) === (e.midi === undefined ? 60 : e.midi) || e.rest, `${tag}: midi/pitch mismatch`);
    }
    // triplets come in complete groups of three
    let run = 0;
    for (const e of m.events) {
      if (e.tuplet) run++;
      else {
        equal(run % 3, 0, `${tag}: broken triplet`);
        run = 0;
      }
    }
    equal(run % 3, 0, `${tag}: broken triplet at bar end`);
  });

  if (!level.pickup) equal(score.pickupTicks, 0, `${tag}: unexpected anacrusis`);

  // ties join equal pitches and never dangle
  const flatEvents = score.measures.flatMap((m) => m.events);
  flatEvents.forEach((e, i) => {
    if (!e.tie) return;
    const next = flatEvents[i + 1];
    assert(next && !next.rest, `${tag}: tie into nothing`);
    equal(next.midi, e.midi, `${tag}: tie between different pitches`);
  });

  const { notes, totalTicks } = flattenScore(score);
  equal(totalTicks, score.measures.reduce((a, m) => a + m.ticks, 0), `${tag}: total ticks`);
  assert(notes.length >= 3, `${tag}: too few notes`);
  assert(!score.measures[0].events[0].rest, `${tag}: starts with a rest`);

  // ends on the tonic, held for at least a beat
  const final = notes[notes.length - 1];
  equal(mod(final.midi, 12), key.tonicPc, `${tag}: does not end on the tonic`);
  assert(final.durTicks >= 48, `${tag}: final note too short`);

  // hand ranges
  for (const n of notes) {
    if (n.hand === 'R') assert(n.midi >= 57 && n.midi <= 84, `${tag}: RH note ${n.midi} out of range`);
    else assert(n.midi >= 36 && n.midi <= 64, `${tag}: LH note ${n.midi} out of range`);
  }

  // melodic intervals (within a hand's phrase)
  const maxLeap = Math.max(...Object.keys(level.intervals).map(Number));
  const maxSemis = { 1: 2, 2: 4, 3: 5, 4: 7, 5: 9, 7: 12 }[maxLeap];
  let repeats = 0;
  for (let i = 1; i < notes.length; i++) {
    const a = notes[i - 1];
    const b = notes[i];
    if (a.hand !== b.hand) {
      repeats = 0;
      continue;
    }
    const semis = Math.abs(b.midi - a.midi);
    assert(semis <= maxSemis, `${tag}: leap of ${semis} semitones exceeds level`);
    assert(semis !== 6, `${tag}: tritone leap`);
    assert(semis !== 10 && semis !== 11, `${tag}: seventh leap`);
    repeats = semis === 0 ? repeats + 1 : 0;
    assert(repeats < 2, `${tag}: three repeated notes`);
  }

  // five-finger levels: each hand stays within a fifth (seven semitones, eight with a raised leading note)
  if (level.position === 'five') {
    for (const hand of ['R', 'L']) {
      const mine = notes.filter((n) => n.hand === hand).map((n) => n.midi);
      if (mine.length) assert(Math.max(...mine) - Math.min(...mine) <= 8, `${tag}: ${hand} leaves five-finger position`);
    }
  }

  // accidentals: none at Foundation; at levels without chromatic notes only the raised 7th of a minor key
  let chroma = 0;
  for (const e of flatEvents) {
    if (e.rest) continue;
    const diatonic = key.sig[e.pitch.l];
    if (e.pitch.a === diatonic) continue;
    const leading = key.mode === 'minor' && mod(e.pitch.l - key.tonicLetter, 7) === 6 && e.pitch.a === diatonic + 1;
    if (leading) continue;
    assert(e.chromatic, `${tag}: unexplained accidental`);
    chroma++;
  }
  if (level.chromatic === 0) equal(chroma, 0, `${tag}: chromatic note below Grade 4`);

  // rhythm vocabulary: nothing shorter than the level allows
  const simple = level.rhythm.simple || {};
  const compound = level.rhythm.compound || {};
  const allowSemis = ['ssss', 'ess', 'sse', 'e.s'].some((c) => simple[c]) || ['e.se', 'esse'].some((c) => compound[c]);
  const allowQuavers = allowSemis || simple.ee || compound.eee;
  for (const e of flatEvents) {
    if (e.ticks === 12 || e.ticks === 36) assert(allowSemis, `${tag}: semiquaver below level`);
    if (e.ticks === 24) assert(allowQuavers, `${tag}: quaver below level`);
    if (e.tuplet) assert(simple.trip, `${tag}: triplet below level`);
    if (e.rest) assert(simple.qr || compound.Qr, `${tag}: rest below level`);
    if (e.tie && !e.rest) assert(level.tie > 0 || score.measures[score.measures.length - 1].events.includes(e), `${tag}: tie below level`);
  }
}

suite('generator', () => {
  for (const level of LEVELS) {
    test(`${level.name}: ${SEEDS_PER_LEVEL} generated pieces obey the level's rules`, () => {
      for (let seed = 1; seed <= SEEDS_PER_LEVEL; seed++) checkScore(generateScore(level.id, { seed }), level);
    });
  }

  test('generation is deterministic for a seed and varies between seeds', () => {
    for (const level of LEVELS) {
      const a = JSON.stringify(generateScore(level.id, { seed: 12345 }));
      const b = JSON.stringify(generateScore(level.id, { seed: 12345 }));
      const c = JSON.stringify(generateScore(level.id, { seed: 12346 }));
      equal(a, b, `level ${level.id} determinism`);
      assert(a !== c, `level ${level.id} variety`);
    }
  });

  test('every key and time signature of each level is actually produced', () => {
    for (const level of LEVELS) {
      const keys = new Set();
      const times = new Set();
      for (let seed = 1; seed <= 600; seed++) {
        const s = generateScore(level.id, { seed });
        keys.add(s.key);
        times.add(s.time.join('/'));
      }
      equal(keys.size, level.keys.length, `level ${level.id} keys`);
      equal(times.size, new Set(level.forms.map((f) => f.time.join('/'))).size, `level ${level.id} metres`);
    }
  });

  test('difficulty rises with level (note density, range, accidentals)', () => {
    const stats = LEVELS.map((level) => {
      let shortest = 0;
      let range = 0;
      let notesPerBar = 0;
      const n = 200;
      for (let seed = 1; seed <= n; seed++) {
        const s = generateScore(level.id, { seed });
        const { notes } = flattenScore(s);
        const midi = notes.map((x) => x.midi);
        range += Math.max(...midi) - Math.min(...midi);
        notesPerBar += notes.length / s.measures.length;
        shortest += Math.min(...notes.map((x) => x.durTicks));
      }
      return { range: range / n, notesPerBar: notesPerBar / n, shortest: shortest / n };
    });
    assert(stats[8].notesPerBar > stats[0].notesPerBar, 'density should grow');
    assert(stats[3].shortest < stats[0].shortest, 'shorter values should appear');
    assert(stats[5].range > stats[1].range, 'range should grow');
  });

  test('anacrusis, ties, chromatic notes and triplets appear where the level introduces them', () => {
    const seen = (levelId, pred) => {
      for (let seed = 1; seed <= 300; seed++) if (pred(generateScore(levelId, { seed }))) return true;
      return false;
    };
    const events = (s) => s.measures.flatMap((m) => m.events);
    assert(seen(4, (s) => s.pickupTicks > 0), 'Grade 4 anacrusis');
    assert(seen(2, (s) => events(s).some((e) => e.tie)), 'Grade 2 ties');
    assert(seen(2, (s) => events(s).some((e) => e.ticks === 72)), 'Grade 2 dotted crotchets');
    assert(seen(4, (s) => events(s).some((e) => e.chromatic)), 'Grade 4 chromatic notes');
    assert(seen(6, (s) => events(s).some((e) => e.tuplet)), 'Grade 6 triplets');
    assert(seen(5, (s) => s.measures.some((m) => m.events.map((e) => e.ticks).join(',').includes('24,48,24'))), 'Grade 5 syncopation');
  });
});

suite('library', () => {
  test('every library piece is well formed', () => {
    assert(LIBRARY.length >= 10, 'library size');
    for (const s of LIBRARY) {
      const meter = meterInfo(s.time);
      keyInfo(s.key);
      s.measures.forEach((m, i) => {
        const last = i === s.measures.length - 1;
        if (m.pickup) assert(m.ticks < meter.barTicks, `${s.title}: pickup too long`);
        else if (last) equal(m.ticks, meter.barTicks - s.pickupTicks, `${s.title}: final bar`);
        else equal(m.ticks, meter.barTicks, `${s.title}: bar ${i + 1}`);
        assert(m.hand === 'R' || m.hand === 'L', `${s.title}: hand`);
        for (const e of m.events) assert(DURATIONS[e.ticks], `${s.title}: duration`);
      });
      const { notes } = flattenScore(s);
      for (const n of notes) {
        if (n.hand === 'R') assert(n.midi >= 55 && n.midi <= 84, `${s.title}: RH range ${n.midi}`);
        else assert(n.midi >= 36 && n.midi <= 64, `${s.title}: LH range ${n.midi}`);
      }
    }
  });

  test('spot-check known melodies', () => {
    const ode = LIBRARY.find((p) => p.id === 'lib-ode-to-joy');
    equal(flattenScore(ode).notes.slice(0, 8).map((n) => n.midi).join(' '), '64 64 65 67 67 65 64 62');
    const grace = LIBRARY.find((p) => p.id === 'lib-amazing-grace');
    const g = flattenScore(grace).notes;
    equal(g[0].midi, 62);
    equal(g[g.length - 1].midi, 67);
    equal(g[g.length - 1].durTicks, 240, 'tied final note');
  });
});
