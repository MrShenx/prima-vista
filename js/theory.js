// Music theory primitives: pitches, keys, durations and metres.
// Everything here is pure data + functions (no DOM, no audio) so it can be unit-tested.

export const PPQ = 48; // ticks per crotchet (quarter note)

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B (as letter indexes)
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

// name: [tonic letter, tonic accidental, mode, fifths, VexFlow key-signature spec]
const KEY_TABLE = {
  C: ['C', 0, 'major', 0], G: ['G', 0, 'major', 1], D: ['D', 0, 'major', 2], A: ['A', 0, 'major', 3],
  E: ['E', 0, 'major', 4], B: ['B', 0, 'major', 5], 'F#': ['F', 1, 'major', 6],
  F: ['F', 0, 'major', -1], Bb: ['B', -1, 'major', -2], Eb: ['E', -1, 'major', -3], Ab: ['A', -1, 'major', -4],
  Db: ['D', -1, 'major', -5], Gb: ['G', -1, 'major', -6],
  Am: ['A', 0, 'minor', 0], Em: ['E', 0, 'minor', 1], Bm: ['B', 0, 'minor', 2], 'F#m': ['F', 1, 'minor', 3],
  'C#m': ['C', 1, 'minor', 4], 'G#m': ['G', 1, 'minor', 5],
  Dm: ['D', 0, 'minor', -1], Gm: ['G', 0, 'minor', -2], Cm: ['C', 0, 'minor', -3], Fm: ['F', 0, 'minor', -4],
  Bbm: ['B', -1, 'minor', -5],
  Ddor: ['D', 0, 'dorian', 0, 'C'], Edor: ['E', 0, 'dorian', 2, 'D'], Ador: ['A', 0, 'dorian', 1, 'G'],
};

const ACC_TEXT = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };
const ACC_VEX = { '-2': 'bb', '-1': 'b', 0: '', 1: '#', 2: '##' };

export function mod(n, m) {
  return ((n % m) + m) % m;
}

export function keyInfo(name) {
  const row = KEY_TABLE[name];
  if (!row) throw new Error(`Unknown key: ${name}`);
  const [letter, acc, mode, fifths, vexOverride] = row;
  const sig = [0, 0, 0, 0, 0, 0, 0];
  if (fifths > 0) for (let i = 0; i < fifths; i++) sig[SHARP_ORDER[i]] = 1;
  if (fifths < 0) for (let i = 0; i < -fifths; i++) sig[FLAT_ORDER[i]] = -1;
  const tonicLetter = LETTERS.indexOf(letter);
  return {
    name,
    mode,
    fifths,
    sig, // accidental applied to each letter by the key signature
    tonicLetter,
    tonicAcc: acc,
    tonicPc: mod(LETTER_PC[tonicLetter] + acc, 12),
    vex: vexOverride || name,
    label: `${letter}${ACC_TEXT[acc]} ${mode}`,
    prefersFlats: fifths < 0,
  };
}

export const ALL_KEYS = Object.keys(KEY_TABLE);

// A pitch is { l: letter index 0-6, a: accidental (-2..2), o: octave (scientific) }.
export function pitchToMidi(p) {
  return (p.o + 1) * 12 + LETTER_PC[p.l] + p.a;
}

export function pitchLabel(p) {
  return `${LETTERS[p.l]}${ACC_TEXT[p.a]}${p.o}`;
}

export function pitchVex(p) {
  return `${LETTERS[p.l].toLowerCase()}${ACC_VEX[p.a]}/${p.o}`;
}

export function parsePitch(text) {
  const m = /^([A-G])(##|#|bb|b)?(-?\d)$/.exec(text);
  if (!m) throw new Error(`Bad pitch: ${text}`);
  const a = { '##': 2, '#': 1, b: -1, bb: -2 }[m[2]] || 0;
  return { l: LETTERS.indexOf(m[1]), a, o: Number(m[3]) };
}

// Diatonic scale degree -> spelled pitch. `degree` 0 is the tonic in `tonicOctave`;
// it may be negative or above 6 (it simply walks along the scale).
export function degreeToPitch(key, tonicOctave, degree) {
  const idx = key.tonicLetter + degree;
  const l = mod(idx, 7);
  const o = tonicOctave + Math.floor(idx / 7);
  return { l, a: key.sig[l], o };
}

// Harmonic-minor convention: the seventh degree of a minor key is raised a semitone.
export function isLeadingNote(key, degree) {
  return key.mode === 'minor' && mod(degree, 7) === 6;
}

export function scalePitch(key, tonicOctave, degree) {
  const p = degreeToPitch(key, tonicOctave, degree);
  if (isLeadingNote(key, degree)) p.a += 1;
  return p;
}

// The note a semitone below `p`, spelled on the letter below (a chromatic lower neighbour).
export function chromaticLowerNeighbour(p) {
  const l = mod(p.l - 1, 7);
  const o = p.l === 0 ? p.o - 1 : p.o;
  const natural = (o + 1) * 12 + LETTER_PC[l];
  const a = pitchToMidi(p) - 1 - natural;
  if (a < -1 || a > 1) return null;
  return { l, a, o };
}

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

export function midiName(midi, preferFlats = false) {
  const pc = mod(Math.round(midi), 12);
  const o = Math.floor(Math.round(midi) / 12) - 1;
  return `${(preferFlats ? FLAT_NAMES : SHARP_NAMES)[pc]}${o}`;
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

// ---------------------------------------------------------------- durations

// ticks -> VexFlow duration code + dots. Triplet quavers (16 ticks) are flagged separately.
export const DURATIONS = {
  288: { vex: 'w', dots: 1, name: 'dotted semibreve' },
  192: { vex: 'w', dots: 0, name: 'semibreve' },
  144: { vex: 'h', dots: 1, name: 'dotted minim' },
  96: { vex: 'h', dots: 0, name: 'minim' },
  72: { vex: 'q', dots: 1, name: 'dotted crotchet' },
  48: { vex: 'q', dots: 0, name: 'crotchet' },
  36: { vex: '8', dots: 1, name: 'dotted quaver' },
  24: { vex: '8', dots: 0, name: 'quaver' },
  32: { vex: 'q', dots: 0, name: 'triplet crotchet', tuplet: 3 },
  18: { vex: '16', dots: 1, name: 'dotted semiquaver' },
  16: { vex: '8', dots: 0, name: 'triplet quaver', tuplet: 3 },
  12: { vex: '16', dots: 0, name: 'semiquaver' },
  8: { vex: '16', dots: 0, name: 'triplet semiquaver', tuplet: 3 },
  6: { vex: '32', dots: 0, name: 'demisemiquaver' },
};

// ---------------------------------------------------------------- metres

// Describes how a bar is built from beats. `type` 's' = simple beat (crotchet, 48 ticks),
// 'c' = compound beat (dotted crotchet, 72 ticks).
export function meterInfo(time) {
  const [num, den] = time;
  const key = `${num}/${den}`;
  let segments;
  let tempoUnit; // ticks of the note value the metronome mark refers to
  let irregular = false;
  if (den === 4) {
    segments = num === 5 ? [{ type: 's', beats: 3 }, { type: 's', beats: 2 }] : [{ type: 's', beats: num }];
    tempoUnit = 48;
  } else if (den === 2) {
    // cut time and 3/2 (library pieces only): crotchet grid for beaming, minim beats for the pulse
    segments = [{ type: 's', beats: num * 2 }];
    tempoUnit = 96;
  } else if (den === 8 && num % 3 === 0) {
    segments = [{ type: 'c', beats: num / 3 }];
    tempoUnit = 72;
  } else if (key === '5/8') {
    segments = [{ type: 'c', beats: 1 }, { type: 's', beats: 1 }];
    tempoUnit = 24;
    irregular = true;
  } else if (key === '7/8') {
    segments = [{ type: 's', beats: 2 }, { type: 'c', beats: 1 }];
    tempoUnit = 24;
    irregular = true;
  } else {
    throw new Error(`Unsupported time signature ${key}`);
  }
  let beats = [];
  for (const seg of segments) for (let i = 0; i < seg.beats; i++) beats.push(seg.type === 's' ? 48 : 72);
  if (den === 2) beats = Array(num).fill(96);
  const barTicks = beats.reduce((a, b) => a + b, 0);
  const beatStarts = [];
  let t = 0;
  for (const b of beats) {
    beatStarts.push(t);
    t += b;
  }
  return {
    key,
    num,
    den,
    segments,
    beats, // tick length of each beat in the bar
    beatStarts,
    barTicks,
    tempoUnit,
    irregular,
    compound: segments.every((s) => s.type === 'c'),
    tempoGlyph: tempoUnit === 72 ? '♩.' : tempoUnit === 24 ? '♪' : tempoUnit === 96 ? '𝅗𝅥' : '♩',
  };
}

export function secondsPerTick(tempo, meter) {
  return 60 / (tempo * meter.tempoUnit);
}

// Split an arbitrary tick length into notatable values (to be tied together).
export function splitTicks(ticks, meter) {
  const special = { '5/8:120': [72, 48], '7/8:168': [96, 72], '5/4:240': [144, 96], '9/8:216': [144, 72] };
  const hit = special[`${meter.key}:${ticks}`];
  if (hit) return hit.slice();
  const table = meter.compound || meter.irregular ? [288, 144, 72, 48, 24, 12] : [192, 144, 96, 72, 48, 24, 12];
  const out = [];
  let rest = ticks;
  for (const d of table) {
    while (rest >= d) {
      out.push(d);
      rest -= d;
    }
  }
  if (rest !== 0) throw new Error(`Cannot notate ${ticks} ticks`);
  return out;
}
