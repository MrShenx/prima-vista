// The graded curriculum.
//
// Parameters are cumulative and follow the sight-reading parameters ABRSM publishes for
// piano Grades 1-8 (length, keys, time signatures, hand position, rhythmic vocabulary),
// which are the most detailed public specification among the major boards. AMEB sets its
// sight-reading tests "within the limits of the technical standard of the grade" for
// Grades 1-8 (there is no sight-reading test at Preliminary), so each level here is mapped
// to the AMEB grade of the same number, with a Foundation level underneath for pre-Grade 1.
//
// Rhythm vocabularies are weights over the rhythm cells defined in generator.js.

const R0 = { q: 5, h: 3, 'h.': 1.5, w: 0.6 };
const R1 = { q: 5, h: 3, ee: 2, 'h.': 1.2, w: 0.4 };
const R2 = { q: 5, h: 2.5, ee: 2.5, 'h.': 1, 'q.e': 1.6, qr: 0.6, w: 0.3 };
const R3 = { q: 5, h: 2, ee: 3, 'h.': 0.8, 'q.e': 1.6, qr: 0.6, ssss: 0.8, ess: 0.5, sse: 0.5, re: 0.3, w: 0.2 };
const R4 = { ...R3, 'e.s': 0.7 };
const R5 = { ...R4, sync: 1.0 };
const R6 = { ...R5, trip: 0.8 };
const R7 = { ...R6, ssss: 1.0, ess: 0.7, sse: 0.7 };

const C3 = { Q: 3, qe: 3, eee: 3, eq: 0.5 };
const C4 = { Q: 3, qe: 3, eee: 3, eq: 0.6, H: 1, 'e.se': 0.6, Qr: 0.3 };
const C7 = { ...C4, esse: 0.6 };

export const LEVELS = [
  {
    id: 0,
    name: 'Foundation',
    short: 'F',
    exam: 'Pre-Grade 1 · prepares for AMEB Grade 1 and ABRSM Initial/Grade 1',
    summary: 'One hand at a time in a C five-finger position. Steps and repeated notes only.',
    features: ['C major', '4/4 and 3/4', 'Crotchets, minims, dotted minims, semibreves', 'Steps and repeats', '4 bars'],
    forms: [{ time: [4, 4], bars: [4] }, { time: [3, 4], bars: [4] }],
    keys: ['C'],
    position: 'five',
    positions: ['tonic'],
    rhythm: { simple: R0 },
    intervals: { 0: 2, 1: 6 },
    tie: 0,
    pickup: 0,
    chromatic: 0,
    tempo: [56, 66],
  },
  {
    id: 1,
    name: 'Grade 1',
    short: '1',
    exam: 'AMEB Grade 1 standard · ABRSM Grade 1 parameters',
    summary: 'Hands play separately in a five-finger position. Steps and skips of a third.',
    features: ['C, G, F major · A, D minor', '4/4, 3/4 (4 bars) and 2/4 (6 bars)', 'Adds paired quavers', 'Occasional accidental in minor keys', 'Hands separately'],
    forms: [{ time: [4, 4], bars: [4] }, { time: [3, 4], bars: [4] }, { time: [2, 4], bars: [6] }],
    keys: ['C', 'G', 'F', 'Am', 'Dm'],
    position: 'five',
    positions: ['tonic', 'dominant'],
    rhythm: { simple: R1 },
    intervals: { 0: 1.5, 1: 6, 2: 2.2 },
    tie: 0,
    pickup: 0,
    chromatic: 0,
    tempo: [60, 72],
  },
  {
    id: 2,
    name: 'Grade 2',
    short: '2',
    exam: 'AMEB Grade 2 standard · ABRSM Grade 2 parameters',
    summary: 'Still a five-finger position, now with dotted rhythms, ties, rests and wider skips.',
    features: ['Adds D major · E, G minor', 'Dotted crotchet–quaver and tied notes', 'Crotchet rests', 'Skips up to a fifth'],
    forms: [{ time: [4, 4], bars: [4] }, { time: [3, 4], bars: [4] }, { time: [2, 4], bars: [6] }],
    keys: ['C', 'G', 'F', 'D', 'Am', 'Dm', 'Em', 'Gm'],
    position: 'five',
    positions: ['tonic', 'dominant'],
    rhythm: { simple: R2 },
    intervals: { 0: 1.3, 1: 6, 2: 2.5, 3: 0.9, 4: 0.5 },
    tie: 0.3,
    pickup: 0,
    chromatic: 0,
    tempo: [60, 76],
  },
  {
    id: 3,
    name: 'Grade 3',
    short: '3',
    exam: 'AMEB Grade 3 standard · ABRSM Grade 3 parameters',
    summary: 'The hand leaves the five-finger position. Eight bars, semiquaver groups and 3/8.',
    features: ['Adds A, B♭, E♭ major · B minor', 'Up to 8 bars', 'Adds 3/8', 'Semiquaver patterns and quaver rests', 'Range of about a ninth per hand'],
    forms: [{ time: [4, 4], bars: [8] }, { time: [3, 4], bars: [8] }, { time: [2, 4], bars: [8] }, { time: [3, 8], bars: [8] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'Bb', 'Eb', 'Am', 'Dm', 'Em', 'Gm', 'Bm'],
    position: 'wide',
    window: [-2, 7],
    rhythm: { simple: R3, compound: C3 },
    intervals: { 0: 1.2, 1: 6, 2: 2.6, 3: 1.1, 4: 0.7, 5: 0.3 },
    tie: 0.2,
    pickup: 0,
    chromatic: 0,
    tempo: [63, 80],
    tempoCompound: [46, 56],
  },
  {
    id: 4,
    name: 'Grade 4',
    short: '4',
    exam: 'AMEB Grade 4 standard · ABRSM Grade 4 parameters',
    summary: 'Compound time arrives, with upbeats (anacrusis) and the first chromatic notes.',
    features: ['Adds 6/8', 'Anacrusis (upbeat) starts', 'Chromatic neighbour notes', 'Dotted quaver–semiquaver'],
    forms: [{ time: [4, 4], bars: [8] }, { time: [3, 4], bars: [8] }, { time: [2, 4], bars: [8] }, { time: [3, 8], bars: [8] }, { time: [6, 8], bars: [8] }, { time: [6, 8], bars: [8] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'Bb', 'Eb', 'Am', 'Dm', 'Em', 'Gm', 'Bm'],
    position: 'wide',
    window: [-3, 8],
    rhythm: { simple: R4, compound: C4 },
    intervals: { 0: 1.2, 1: 6, 2: 2.6, 3: 1.2, 4: 0.8, 5: 0.4 },
    tie: 0.2,
    pickup: 0.35,
    chromatic: 1,
    tempo: [63, 84],
    tempoCompound: [46, 60],
  },
  {
    id: 5,
    name: 'Grade 5',
    short: '5',
    exam: 'AMEB Grade 5 standard · ABRSM Grade 5 parameters',
    summary: 'Longer pieces in keys up to four sharps or flats, with simple syncopation.',
    features: ['Adds E, A♭ major · F♯, C minor', '8–12 bars', 'Simple syncopation', 'Ties across the barline', 'Octave leaps'],
    forms: [{ time: [4, 4], bars: [8, 12] }, { time: [3, 4], bars: [8, 12] }, { time: [2, 4], bars: [12] }, { time: [6, 8], bars: [8, 12] }, { time: [3, 8], bars: [12] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'Bb', 'Eb', 'Ab', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm'],
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R5, compound: C4 },
    intervals: { 0: 1.1, 1: 6, 2: 2.7, 3: 1.3, 4: 0.9, 5: 0.5, 7: 0.25 },
    tie: 0.35,
    pickup: 0.3,
    chromatic: 2,
    tempo: [66, 88],
    tempoCompound: [48, 63],
  },
  {
    id: 6,
    name: 'Grade 6',
    short: '6',
    exam: 'AMEB Grade 6 standard · ABRSM Grade 6 parameters',
    summary: 'Irregular and 9/8 metres, triplets, and twelve to sixteen bars to keep going through.',
    features: ['Adds C♯, F minor', '12–16 bars', 'Adds 9/8, 5/8 and 5/4', 'Triplet rhythms'],
    forms: [{ time: [4, 4], bars: [12, 16] }, { time: [3, 4], bars: [12, 16] }, { time: [6, 8], bars: [12, 16] }, { time: [9, 8], bars: [12] }, { time: [5, 8], bars: [12] }, { time: [5, 4], bars: [12] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'Bb', 'Eb', 'Ab', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm', 'C#m', 'Fm'],
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R6, compound: C4 },
    intervals: { 0: 1.1, 1: 6, 2: 2.8, 3: 1.4, 4: 1.0, 5: 0.5, 7: 0.3 },
    tie: 0.35,
    pickup: 0.3,
    chromatic: 2,
    tempo: [66, 92],
    tempoCompound: [48, 66],
    tempoIrregular: [120, 152],
  },
  {
    id: 7,
    name: 'Grade 7',
    short: '7',
    exam: 'AMEB Grade 7 standard · ABRSM Grade 7 parameters',
    summary: 'Sixteen bars in keys up to five sharps or flats, including 7/8.',
    features: ['Adds B, D♭ major · G♯, B♭ minor', '16 bars', 'Adds 7/8', 'More chromatic colour'],
    forms: [{ time: [4, 4], bars: [16] }, { time: [3, 4], bars: [16] }, { time: [6, 8], bars: [16] }, { time: [9, 8], bars: [12, 16] }, { time: [5, 8], bars: [16] }, { time: [5, 4], bars: [12] }, { time: [7, 8], bars: [12, 16] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'B', 'Bb', 'Eb', 'Ab', 'Db', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm', 'C#m', 'Fm', 'G#m', 'Bbm'],
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R7, compound: C7 },
    intervals: { 0: 1.0, 1: 6, 2: 2.9, 3: 1.5, 4: 1.1, 5: 0.6, 7: 0.3 },
    tie: 0.4,
    pickup: 0.3,
    chromatic: 3,
    tempo: [69, 96],
    tempoCompound: [50, 69],
    tempoIrregular: [126, 160],
  },
  {
    id: 8,
    name: 'Grade 8',
    short: '8',
    exam: 'AMEB Grade 8 standard · ABRSM Grade 8 parameters',
    summary: 'Sixteen to twenty bars in any exam key and metre, including 12/8, with wide leaps.',
    features: ['All keys up to five sharps or flats', '16–20 bars', 'Adds 12/8', 'Widest range and leaps'],
    forms: [{ time: [4, 4], bars: [16, 20] }, { time: [3, 4], bars: [16, 20] }, { time: [6, 8], bars: [16, 20] }, { time: [9, 8], bars: [16] }, { time: [12, 8], bars: [16] }, { time: [5, 8], bars: [16] }, { time: [5, 4], bars: [16] }, { time: [7, 8], bars: [16] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'B', 'Bb', 'Eb', 'Ab', 'Db', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm', 'C#m', 'Fm', 'G#m', 'Bbm'],
    position: 'wide',
    window: [-5, 10],
    rhythm: { simple: R7, compound: C7 },
    intervals: { 0: 1.0, 1: 6, 2: 3.0, 3: 1.6, 4: 1.2, 5: 0.7, 7: 0.4 },
    tie: 0.4,
    pickup: 0.3,
    chromatic: 4,
    tempo: [72, 100],
    tempoCompound: [52, 72],
    tempoIrregular: [132, 168],
  },
];

export function levelById(id) {
  const level = LEVELS[id];
  if (!level) throw new Error(`Unknown level ${id}`);
  return level;
}
