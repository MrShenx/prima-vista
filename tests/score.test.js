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
    if (m.acc) {
      assert(!m.pickup, `${tag}: accompaniment in the upbeat`);
      assert(m.acc.hand !== m.hand, `${tag}: bar ${i} accompanied by the melody hand`);
      equal(m.acc.events.reduce((a, e) => a + e.ticks, 0), m.ticks, `${tag}: bar ${i} accompaniment ticks`);
      m.acc.events.forEach((e, k) => {
        assert(DURATIONS[e.ticks] && !e.tuplet, `${tag}: bar ${i} un-notatable accompaniment value ${e.ticks}`);
        assert(e.rest || (e.chord.length === e.midis.length && e.chord.every((p, j) => pitchToMidi(p) === e.midis[j])), `${tag}: accompaniment pitch mismatch`);
        if (e.tie) {
          const next = m.acc.events[k + 1];
          assert(next && next.midis.join() === e.midis.join(), `${tag}: accompaniment tie between different chords`);
        }
      });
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

  const melody = notes.filter((n) => n.melodic);

  // ends on the tonic, held for at least a beat
  const final = notes[notes.length - 1];
  assert(final.melodic, `${tag}: accompaniment outlasts the melody`);
  equal(mod(final.midi, 12), key.tonicPc, `${tag}: does not end on the tonic`);
  assert(final.durTicks >= 48, `${tag}: final note too short`);

  // hand ranges
  for (const n of notes) {
    for (const p of n.parts) {
      if (p.hand === 'R') assert(p.midi >= 57 && p.midi <= 84, `${tag}: RH note ${p.midi} out of range`);
      else assert(p.midi >= 36 && p.midi <= 64, `${tag}: LH note ${p.midi} out of range`);
    }
  }

  // hands together: the accompaniment never crosses the melody while both sound
  const { barStarts } = flattenScore(score);
  score.measures.forEach((m, mi) => {
    if (!m.acc || m.acc.handover) return;
    let t = barStarts[mi];
    for (const e of m.acc.events) {
      const t0 = t;
      t += e.ticks;
      if (e.rest) continue;
      for (const n of melody) {
        if (n.startTick >= t || n.startTick + n.durTicks <= t0) continue;
        for (const midi of e.midis) {
          if (m.acc.hand === 'L') assert(midi < n.midi, `${tag}: bar ${mi} left hand ${midi} crosses melody ${n.midi}`);
          else assert(midi > n.midi, `${tag}: bar ${mi} right hand ${midi} crosses melody ${n.midi}`);
        }
      }
    }
  });
  const lastBar = score.measures[score.measures.length - 1];
  if (lastBar.acc) {
    const tail = lastBar.acc.events[lastBar.acc.events.length - 1];
    assert(tail.midis.some((x) => mod(x, 12) === key.tonicPc), `${tag}: last chord is not a tonic chord`);
    if (lastBar.acc.hand === 'L') equal(mod(tail.midis[0], 12), key.tonicPc, `${tag}: last bass note is not the tonic`);
  }

  // melodic intervals (within a hand's phrase)
  const maxLeap = Math.max(...Object.keys(level.intervals).map(Number));
  const maxSemis = { 1: 2, 2: 4, 3: 5, 4: 7, 5: 9, 7: 12 }[maxLeap];
  let repeats = 0;
  for (let i = 1; i < melody.length; i++) {
    const a = melody[i - 1];
    const b = melody[i];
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
      const mine = melody.filter((n) => n.hand === hand).map((n) => n.midi);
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
  // the accompaniment uses the notes of the key (with the raised 7th in minor)
  for (const m of score.measures) {
    for (const e of m.acc ? m.acc.events : []) {
      for (const p of e.chord || []) {
        const diatonic = key.sig[p.l];
        const leading = key.mode === 'minor' && mod(p.l - key.tonicLetter, 7) === 6 && p.a === diatonic + 1;
        assert(p.a === diatonic || leading, `${tag}: accidental in the accompaniment`);
      }
    }
  }

  // expression marks point at real melody notes
  if (score.expression) {
    const ex = score.expression;
    const isNote = (ref) => {
      const m = score.measures[ref[0]];
      const e = m && (ref[2] ? m.acc && m.acc.events : m.events)[ref[1]];
      return !!e && !e.rest;
    };
    for (const d of ex.dynamics) assert(isNote(d.ref) && level.expr.dyn.includes(d.mark), `${tag}: bad dynamic`);
    for (const h of ex.hairpins) assert(isNote(h.from) && isNote(h.to) && (h.from[0] < h.to[0] || (h.from[0] === h.to[0] && h.from[1] < h.to[1])), `${tag}: bad hairpin`);
    for (const sl of ex.slurs) assert(sl.notes.length >= 2 && sl.notes.every(isNote), `${tag}: bad slur`);
    for (const a of ex.artics) assert(isNote(a.ref) && ['a.', 'a>', 'a-'].includes(a.type), `${tag}: bad articulation`);
    const lastRef = final.refs[0].join(':');
    assert(!ex.artics.some((a) => a.type === 'a.' && a.ref.join(':') === lastRef), `${tag}: staccato final note`);
  } else {
    assert(!level.expr, `${tag}: expression missing`);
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
    // the AMEB book: tied notes from Grade 3; dotted crotchets, semiquavers and triplets from Grade 4
    assert(!seen(2, (s) => s.measures.slice(0, -1).some((m) => m.events.some((e) => e.tie))), 'no Grade 2 ties');
    assert(seen(3, (s) => events(s).some((e) => e.tie)), 'Grade 3 ties');
    assert(seen(4, (s) => events(s).some((e) => e.ticks === 72)), 'Grade 4 dotted crotchets');
    assert(seen(4, (s) => events(s).some((e) => e.tuplet)), 'Grade 4 triplets');
    assert(seen(4, (s) => events(s).some((e) => e.chromatic)), 'Grade 4 chromatic notes');
    assert(seen(6, (s) => events(s).some((e) => e.tuplet)), 'Grade 6 triplets');
    assert(seen(5, (s) => s.measures.some((m) => m.events.map((e) => e.ticks).join(',').includes('24,48,24'))), 'Grade 5 syncopation');
  });

  test('hands are mostly together from Grade 3 and almost always from Grade 4', () => {
    const share = (levelId) => {
      let bars = 0;
      let both = 0;
      for (let seed = 1; seed <= 200; seed++) {
        for (const m of generateScore(levelId, { seed }).measures) {
          if (m.pickup) continue;
          bars++;
          if (m.acc && !m.acc.handover) both++;
        }
      }
      return both / bars;
    };
    equal(share(2), 0, 'Grade 2 is hands separately');
    const g3 = share(3);
    const g4 = share(4);
    const g6 = share(6);
    assert(g3 > 0.5 && g3 < 0.95, `Grade 3 share ${g3}`);
    assert(g4 > 0.8, `Grade 4 share ${g4}`);
    assert(g6 === 1, `Grade 6 share ${g6}`);
    const seen = (levelId, pred) => {
      for (let seed = 1; seed <= 300; seed++) if (pred(generateScore(levelId, { seed }))) return true;
      return false;
    };
    const accEvents = (s) => s.measures.flatMap((m) => (m.acc ? m.acc.events : []));
    assert(seen(4, (s) => accEvents(s).some((e) => e.midis.length >= 2)), 'Grade 4 dyads');
    assert(seen(4, (s) => s.time[0] === 3 && s.time[1] === 4 && s.measures.some((m) => m.acc && m.acc.events.length === 3 && m.acc.events[0].midis.length === 1 && m.acc.events[1].midis.length === 2)), 'Grade 4 waltz bass');
    assert(seen(5, (s) => accEvents(s).filter((e) => e.ticks === 24).length >= 8), 'Grade 5 broken chords');
    assert(seen(6, (s) => s.measures.some((m) => m.acc && m.acc.hand === 'R')), 'Grade 6 melody in the left hand');
  });

  test('expression: character, dynamics, hairpins and articulation by level', () => {
    const count = (levelId, f) => {
      let n = 0;
      for (let seed = 1; seed <= 100; seed++) n += f(generateScore(levelId, { seed }).expression);
      return n / 100;
    };
    assert(count(0, (e) => e.dynamics.length) === 1, 'Foundation: one starting dynamic');
    assert(count(0, (e) => e.slurs.length + e.artics.length + e.hairpins.length) === 0, 'Foundation: nothing else');
    assert(count(1, (e) => e.dynamics.length) > 1.2, 'Grade 1: dynamic changes');
    assert(count(2, (e) => e.slurs.length + e.artics.length) > 0.5, 'Grade 2: slurs and staccato');
    assert(count(3, (e) => (e.character ? 1 : 0)) === 1, 'Grade 3: a character word');
    assert(count(4, (e) => e.dynamics.length) > 1.5, 'Grade 4: dynamic changes');
    assert(count(4, (e) => e.hairpins.length) > 0.8, 'Grade 4: hairpins');
    assert(count(4, (e) => e.slurs.length + e.artics.length) > 3, 'Grade 4: articulation');
    assert(count(6, (e) => e.dynamics.filter((d) => d.mark === 'pp' || d.mark === 'ff').length) > 0.1, 'Grade 6: pp and ff');
    assert(count(5, (e) => e.artics.filter((a) => a.type === 'a>').length) > 0.2, 'Grade 5: accents');
  });

  test('Grade 2: the hands change over mid-bar, without a rest between them', () => {
    let changes = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const s = generateScore(2, { seed });
      s.measures.forEach((m, mi) => {
        if (!m.acc) return;
        assert(m.acc.handover, `${s.id}: Grade 2 bar ${mi} has hands together`);
        changes++;
        // the first hand's last note ends exactly where the other hand comes in
        const lastNote = m.events.length - 2;
        assert(m.events[m.events.length - 1].rest && !m.events[lastNote].rest, `${s.id}: hand change shape`);
        const until = m.events.slice(0, -1).reduce((a, e) => a + e.ticks, 0);
        const firstIn = m.acc.events.findIndex((e) => !e.rest);
        equal(m.acc.events.slice(0, firstIn).reduce((a, e) => a + e.ticks, 0), until, `${s.id}: gap at the hand change`);
        equal(m.acc.hand, s.measures[mi + 1].hand, `${s.id}: the incoming hand continues`);
      });
      const notes = flattenScore(s).notes;
      assert(notes.every((n) => n.melodic && n.midis.length === 1), `${s.id}: one line`);
    }
    assert(changes > 50, `only ${changes} hand changes in 200 pieces`);
    for (const lv of [0, 1]) for (let seed = 1; seed <= 100; seed++) assert(!generateScore(lv, { seed }).measures.some((m) => m.acc), `Grade ${lv} hand change`);
  });

  test('harmony: the accompanied ending is a perfect cadence (V-I)', () => {
    for (const levelId of [3, 4, 5, 6, 8]) {
      for (let seed = 1; seed <= 150; seed++) {
        const s = generateScore(levelId, { seed });
        const chords = s.measures.map((m) => (m.acc ? m.acc.chords.map((c) => c.root) : null));
        const last = chords[chords.length - 1];
        if (!last) continue;
        const flat = chords.flatMap((c) => c || []);
        equal(flat[flat.length - 1], 0, `${s.id}: final chord`);
        equal(flat[flat.length - 2], 4, `${s.id}: chord before the final tonic`);
      }
    }
  });
});

suite('library', () => {
  test('every library piece is well formed', () => {
    assert(LIBRARY.length >= 20, 'library size');
    for (const s of LIBRARY) {
      const meter = meterInfo(s.time);
      keyInfo(s.key);
      const excerpt = !!(s.credit && s.credit.excerpt && s.credit.excerpt.startsWith('bars'));
      s.measures.forEach((m, i) => {
        const last = i === s.measures.length - 1;
        if (m.pickup) assert(m.ticks < meter.barTicks, `${s.title}: pickup too long`);
        // an excerpt keeps its real final bar; a whole tune's last bar completes the upbeat
        else if (last && !excerpt) equal(m.ticks, meter.barTicks - s.pickupTicks, `${s.title}: final bar`);
        else if (last) assert(m.ticks === meter.barTicks || m.ticks === meter.barTicks - s.pickupTicks, `${s.title}: final bar`);
        else equal(m.ticks, meter.barTicks, `${s.title}: bar ${i + 1}`);
        assert(m.hand === 'R' || m.hand === 'L', `${s.title}: hand`);
        for (const e of m.events) assert(DURATIONS[e.ticks], `${s.title}: duration`);
        if (m.acc) {
          equal(m.acc.events.reduce((a, e) => a + e.ticks, 0), m.ticks, `${s.title}: bar ${i + 1} left hand length`);
          for (const e of m.acc.events) assert(DURATIONS[e.ticks] && (e.rest || e.midis.length === e.chord.length), `${s.title}: left hand event`);
        }
      });
      const { notes } = flattenScore(s);
      for (const n of notes) {
        for (const p of n.parts) {
          if (p.hand === 'R') assert(p.midi >= 55 && p.midi <= 91, `${s.title}: RH range ${p.midi}`);
          else assert(p.midi >= 28 && p.midi <= 74, `${s.title}: LH range ${p.midi}`);
        }
      }
    }
  });

  test('composer excerpts are credited, and titles do not give the key away', () => {
    const composed = LIBRARY.filter((p) => p.credit && p.credit.composer);
    assert(composed.length >= 12, `composer pieces: ${composed.length}`);
    const composers = new Set(composed.map((p) => p.credit.composer));
    for (const name of ['Johann Sebastian Bach', 'Wolfgang Amadeus Mozart', 'Ludwig van Beethoven', 'Frédéric Chopin', 'Joseph Haydn', 'Muzio Clementi']) assert(composers.has(name), `missing ${name}`);
    for (const p of composed) {
      const c = p.credit;
      assert(/^\d{4}–\d{4}$/.test(c.life), `${p.id}: dates`);
      assert(c.work && c.excerpt, `${p.id}: work and excerpt`);
      if (p.measures.some((m) => m.acc)) assert(c.source && /^https:\/\/www\.mutopiaproject\.org\//.test(c.source.url) && c.source.typesetter && c.source.edition, `${p.id}: source`);
      assert(!/ in [A-G]\b/.test(`${p.title} ${p.subtitle}`), `${p.id}: title names the key`);
    }
    // every grade from 3 up has music by a named composer
    for (let g = 3; g <= 8; g++) assert(composed.some((p) => p.levelId === g && p.measures.some((m) => m.acc)), `Grade ${g} has no composer excerpt`);
  });

  test('spot-check known melodies', () => {
    const ode = LIBRARY.find((p) => p.id === 'lib-ode-to-joy');
    equal(flattenScore(ode).notes.slice(0, 8).map((n) => n.midi).join(' '), '64 64 65 67 67 65 64 62');
    const grace = LIBRARY.find((p) => p.id === 'lib-amazing-grace');
    const g = flattenScore(grace).notes;
    equal(g[0].midi, 62);
    equal(g[g.length - 1].midi, 67);
    equal(g[g.length - 1].durTicks, 240, 'tied final note');
    // Für Elise: E D# E D# E B D C | A, with the left hand's A2 under the A
    const elise = flattenScore(LIBRARY.find((p) => p.id === 'lib-beethoven-fur-elise')).notes;
    equal(elise.slice(0, 9).map((n) => n.midi).join(' '), '76 75 76 75 76 71 74 72 69');
    assert(elise[8].midis.includes(45), 'A2 under the A');
    // Petzold's Minuet in G opens over a G major chord in the left hand
    const minuet = flattenScore(LIBRARY.find((p) => p.id === 'lib-petzold-minuet-g')).notes;
    equal(minuet[0].midis.slice().sort((x, y) => x - y).join(' '), '55 59 62 74');
    // Chopin's E minor Prelude: the B dotted-quaver upbeat, then B4 over E minor
    const chopin = flattenScore(LIBRARY.find((p) => p.id === 'lib-chopin-prelude-4')).notes;
    equal(chopin[0].midi, 59);
    equal(chopin[2].midis.slice().sort((x, y) => x - y).join(' '), '55 59 64 71');
  });
});
