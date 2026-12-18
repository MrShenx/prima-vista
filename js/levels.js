// The graded curriculum.
//
// Each level is mapped to the AMEB grade of the same number (Foundation = Preliminary) and is
// calibrated against the AMEB Sight Reading book for piano (Bonighton, Preliminary-Grade 8),
// whose exercises are in js/book. Its teaching notes and the statistics of its 126 exercises set:
//   - keys: majors only at Grade 1; up to two sharps or flats to Grade 4, three at Grades 5-6,
//     four at Grade 7, five at Grade 8, with most pieces in the nearer keys (`minor` is the
//     share of minor keys; the generator weights keys by how few accidentals they have);
//   - metres: mostly 4/4 and 3/4 (`w` weights a form). 6/8 and 2/2 come in at Grade 4, 3/8 at
//     Grade 5, 3/2 at Grade 6, 5/4 and 9/8 at Grade 7, 5/8 at Grade 8;
//   - rhythm: crotchets and minims dominate to Grade 3; quavers are rare before Grade 3; dotted
//     crotchets, semiquaver groups and triplets start at Grade 4; rests are common from Grade 3
//     (10-18% of written values), including breaths at phrase ends (`breath`) and rests in
//     the accompaniment;
//   - texture: hands mostly together from Grade 3, two notes to a stem from Grade 3 (`dyads`),
//     two voices in one hand from Grade 6 (`pedal` accompaniment);
//   - expression: slurs from Grade 1, staccato from Grade 2, articulation on both hands and
//     dynamic words from Grade 4.
//
// Rhythm vocabularies are weights over the rhythm cells defined in generator.js.

const R0 = { q: 5, h: 3, 'h.': 1.5, w: 0.6 };
const R1 = { q: 5, h: 2.5, ee: 0.35, 'h.': 1, w: 0.4 };
const R2 = { q: 5, h: 2.2, ee: 0.9, 'h.': 0.9, qr: 0.5, hr: 0.25, w: 0.35 };
const R3 = { q: 5, h: 2, ee: 1.5, 'h.': 1, qr: 1.5, hr: 0.5, re: 0.25, w: 0.45 };
const R4 = { q: 5, h: 2, ee: 1.8, 'h.': 1, w: 0.4, qr: 1.3, hr: 0.4, re: 0.3, 'q.e': 0.5, ssss: 0.35, ess: 0.3, sse: 0.3, 'e.s': 0.4, trip: 0.25 };
const R5 = { q: 5, h: 1.6, ee: 3, 'h.': 0.6, w: 0.2, qr: 1.3, hr: 0.25, re: 0.7, 'q.e': 0.5, ssss: 0.7, ess: 0.6, sse: 0.6, 'e.s': 0.4, trip: 0.4, sync: 0.6 };
const R6 = { q: 5, h: 1.8, ee: 3.4, 'h.': 0.5, w: 0.4, qr: 1.1, hr: 0.3, re: 0.5, 'q.e': 0.6, ssss: 0.7, ess: 0.6, sse: 0.6, 'e.s': 0.5, trip: 0.25, sync: 0.8 };
const R7 = { q: 5, h: 1.6, ee: 3.8, 'h.': 0.6, w: 0.2, qr: 1.0, hr: 0.25, re: 0.5, 'q.e': 0.4, ssss: 0.8, ess: 0.6, sse: 0.6, 'e.s': 0.4, trip: 0.6, sync: 0.8 };
const R8 = { q: 5, h: 1.4, ee: 3.4, 'h.': 0.6, w: 0.2, qr: 1.1, hr: 0.25, re: 0.5, 'q.e': 0.6, ssss: 1.4, ess: 0.9, sse: 0.9, 'e.s': 0.6, trip: 0.3, sync: 0.8 };

const C4 = { Q: 3, qe: 3, eee: 3, eq: 0.6, H: 1, 'e.se': 0.6, Qr: 0.5 };
const C7 = { ...C4, esse: 0.6 };

// Accompaniment figures (see generator.js, "accompaniment"). `together` is the share of
// phrases played hands together; the other hand then accompanies the melody.
const A3 = { hold: 3, holdDyad: 1.5, beats: 1, beatsRest: 2 };
const A4 = { hold: 0.5, holdDyad: 2, beats: 1.2, rootFifth: 1, oompah: 2.2, block: 1.5, blockRest: 2.5, beatsRest: 1.2, lilt: 1.5, pulse: 1 };
const A5 = { ...A4, hold: 0.5, holdTriad: 1, alberti: 2, arpeggio: 0.8, pedal: 1 };
const A6 = { ...A5, alberti: 2, arpeggio: 1.5, walking: 1.4, holdTriad: 2, block: 2, blockRest: 2.5, pedal: 8 };
const A7 = { ...A6, pedal: 14 };
const A8 = { ...A6, holdTriad: 2.6, block: 2.6, blockRest: 2.8, pedal: 11 };

// Expression: dynamic palette, how often a phrase changes dynamic, hairpin and articulation
// rates (`styles` overrides the articulation styles a piece may use; `accArtic` marks the
// accompaniment too; `words` writes some dynamic changes as cresc./dim. and adds style words).
// Assessment does not judge expression (rhythm and pitch only), so nothing here alters the
// timing - no rit. or pauses.
const E0 = { dyn: ['p', 'f'], change: 0, hairpin: 0, artic: 0 };
const E1 = { dyn: ['p', 'mf', 'f'], change: 0.5, hairpin: 0, artic: 0.7, styles: [['legato', 1]] };
const E2 = { dyn: ['p', 'mp', 'mf', 'f'], change: 0.7, hairpin: 0.25, artic: 0.8 };
const E3 = { character: true, dyn: ['p', 'mp', 'mf', 'f'], change: 0.5, hairpin: 0.35, artic: 0.95, accArtic: 0.3 };
const E4 = { character: true, dyn: ['p', 'mp', 'mf', 'f'], change: 0.8, hairpin: 0.65, artic: 1, accArtic: 0.6, words: 0.3 };
const E5 = { ...E4, change: 0.85, hairpin: 0.75, accents: 0.5, accArtic: 0.7 };
const E6 = { ...E5, dyn: ['pp', 'p', 'mp', 'mf', 'f', 'ff'], hairpin: 0.85, accents: 0.7, tenuto: 0.4, italian: 0.5, words: 0.4, midChange: 0.4 };
const E8 = { ...E6, change: 0.95, hairpin: 0.9, italian: 0.7, accents: 0.85, accArtic: 0.8, midChange: 0.55 };

const K2 = ['C', 'G', 'F', 'D', 'Bb', 'Am', 'Em', 'Dm', 'Gm', 'Bm'];
const K3 = [...K2.slice(0, 5), 'A', 'Eb', ...K2.slice(5), 'F#m', 'Cm'];
const K4 = [...K3.slice(0, 7), 'E', 'Ab', ...K3.slice(7), 'C#m', 'Fm'];
const K5 = [...K4.slice(0, 9), 'B', 'Db', ...K4.slice(9), 'G#m', 'Bbm'];

export const LEVELS = [
  {
    id: 0,
    name: 'Foundation',
    short: 'F',
    exam: 'AMEB Preliminary standard',
    summary: 'One hand at a time in a C five-finger position. Steps and repeated notes only.',
    features: ['C major', '4/4 and 3/4', 'Crotchets, minims, dotted minims, semibreves', 'Steps and repeats', '4 bars', 'A starting dynamic (p or f)'],
    forms: [{ time: [4, 4], bars: [4], w: 2 }, { time: [3, 4], bars: [4] }],
    keys: ['C'],
    minor: 0,
    position: 'five',
    positions: ['tonic'],
    rhythm: { simple: R0 },
    intervals: { 0: 2, 1: 6 },
    tie: 0,
    pickup: 0,
    chromatic: 0,
    expr: E0,
    tempo: [60, 72],
  },
  {
    id: 1,
    name: 'Grade 1',
    short: '1',
    exam: 'AMEB Grade 1 standard',
    summary: 'Hands take turns, each in one five-finger position. Steps and skips of a third, phrased in slurs.',
    features: ['C, G, F, D major', '4/4, 3/4 and 2/4, 4–8 bars', 'Crotchets, minims and dotted minims; an occasional pair of quavers', 'Hands separately, taking turns', 'Slurs, and a dynamic to show'],
    forms: [{ time: [4, 4], bars: [4, 8], w: 4 }, { time: [3, 4], bars: [4], w: 2 }, { time: [2, 4], bars: [8] }],
    keys: ['C', 'G', 'F', 'D'],
    minor: 0,
    position: 'five',
    positions: ['tonic', 'dominant'],
    rhythm: { simple: R1 },
    intervals: { 0: 1.5, 1: 6, 2: 2.2 },
    tie: 0,
    pickup: 0,
    chromatic: 0,
    expr: E1,
    tempo: [63, 76],
  },
  {
    id: 2,
    name: 'Grade 2',
    short: '2',
    exam: 'AMEB Grade 2 standard',
    summary: 'Hands still take turns, now changing over mid-bar, with quavers, crotchet and minim rests, and wider skips.',
    features: ['Keys to two sharps or flats; a few minor', '4–8 bars', 'Quavers; crotchet and minim rests', 'Skips up to a fifth', 'Hand changes mid-bar, without a rest', 'Slurs, staccato and dynamics'],
    forms: [{ time: [4, 4], bars: [4, 8], w: 4 }, { time: [3, 4], bars: [8], w: 2 }, { time: [2, 4], bars: [8] }],
    keys: ['C', 'G', 'F', 'D', 'Bb', 'Am', 'Dm', 'Em'],
    minor: 0.15,
    position: 'five',
    positions: ['tonic', 'dominant'],
    rhythm: { simple: R2 },
    intervals: { 0: 1.3, 1: 6, 2: 2.5, 3: 0.9, 4: 0.5 },
    tie: 0,
    pickup: 0,
    chromatic: 0,
    expr: E2,
    handover: 0.6,
    tempo: [63, 80],
  },
  {
    id: 3,
    name: 'Grade 3',
    short: '3',
    exam: 'AMEB Grade 3 standard',
    summary: 'Hands mostly together, the melody over held notes and simple chords. The hand leaves the five-finger position; tied notes and breaths between phrases.',
    features: ['Major and minor keys to two sharps or flats', '8–12 bars', 'Quaver and crotchet rests, tied notes', 'Hands mostly together; two notes to a stem', 'Character words, dynamics, slurs and staccato'],
    forms: [{ time: [4, 4], bars: [8], w: 8 }, { time: [3, 4], bars: [8], w: 5 }, { time: [2, 4], bars: [8, 12], w: 2 }],
    keys: K2,
    minor: 0.4,
    position: 'wide',
    window: [-2, 7],
    rhythm: { simple: R3 },
    intervals: { 0: 1.2, 1: 6, 2: 2.6, 3: 1.1, 4: 0.7, 5: 0.3 },
    tie: 0.2,
    pickup: 0,
    chromatic: 0,
    together: 0.75,
    acc: A3,
    breath: 0.6,
    dyads: 0.05,
    expr: E3,
    tempo: [66, 84],
  },
  {
    id: 4,
    name: 'Grade 4',
    short: '4',
    exam: 'AMEB Grade 4 standard',
    summary: 'A melody over a left-hand accompaniment, with dotted rhythms, semiquavers, triplets and the first compound and cut-common times.',
    features: ['Adds 6/8 and 2/2 (cut common)', 'Dotted crotchet–quaver, dotted quaver–semiquaver, semiquaver groups, triplet quavers', 'Anacrusis, ties and active rests', 'Waltz, oom-pah and chordal basses, articulated in both hands', 'Chromatic neighbour notes', 'Crescendo and diminuendo, in signs and words'],
    forms: [{ time: [4, 4], bars: [8], w: 7 }, { time: [3, 4], bars: [8], w: 3 }, { time: [2, 2], bars: [8], w: 2 }, { time: [6, 8], bars: [8] }, { time: [2, 4], bars: [8, 12] }],
    keys: K2,
    minor: 0.5,
    position: 'wide',
    window: [-3, 8],
    rhythm: { simple: R4, compound: C4 },
    intervals: { 0: 1.2, 1: 6, 2: 2.6, 3: 1.2, 4: 0.8, 5: 0.4 },
    tie: 0.25,
    pickup: 0.12,
    chromatic: 1,
    together: 0.9,
    acc: A4,
    breath: 0.5,
    dyads: 0.06,
    expr: E4,
    tempo: [66, 88],
    tempoCompound: [48, 63],
    tempoCut: [56, 72],
  },
  {
    id: 5,
    name: 'Grade 5',
    short: '5',
    exam: 'AMEB Grade 5 standard',
    summary: 'Hands together throughout, with broken-chord accompaniments, syncopation, 3/8 and keys to three sharps or flats.',
    features: ['Keys to three sharps or flats', '8–12 bars; adds 3/8', 'Syncopation and more triplets', 'Alberti and broken-chord left hand; two chords in some bars', 'Accents, and articulation that differs between the hands'],
    forms: [{ time: [3, 4], bars: [8, 12], w: 7 }, { time: [4, 4], bars: [8, 12], w: 4 }, { time: [6, 8], bars: [8, 12], w: 2 }, { time: [2, 2], bars: [8, 12], w: 2 }, { time: [3, 8], bars: [12] }],
    keys: K3,
    minor: 0.3,
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R5, compound: C4 },
    intervals: { 0: 1.1, 1: 6, 2: 2.7, 3: 1.3, 4: 0.9, 5: 0.5, 7: 0.25 },
    tie: 0.25,
    pickup: 0.3,
    chromatic: 2,
    together: 0.97,
    acc: A5,
    harmony2: 0.3,
    breath: 0.45,
    dyads: 0.08,
    expr: E5,
    tempo: [69, 92],
    tempoCompound: [50, 66],
    tempoCut: [60, 76],
  },
  {
    id: 6,
    name: 'Grade 6',
    short: '6',
    exam: 'AMEB Grade 6 standard',
    summary: 'Two voices in one hand, minim-beat metres, fuller chords, walking basses and the melody sometimes in the left hand.',
    features: ['Keys to three sharps or flats', '8–16 bars; adds 3/2', 'Two voices on one staff: a held bass under moving chords', 'Fuller chords in both hands', 'Walking bass; melody passes to the left hand', 'pp to ff, Italian terms, tenuto'],
    forms: [{ time: [4, 4], bars: [8, 12, 16], w: 8 }, { time: [3, 4], bars: [12, 16], w: 2 }, { time: [6, 8], bars: [12, 16], w: 2 }, { time: [3, 2], bars: [8, 12] }, { time: [2, 2], bars: [12, 16] }, { time: [2, 4], bars: [12, 16] }],
    keys: K3,
    minor: 0.45,
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R6, compound: C4 },
    intervals: { 0: 1.1, 1: 6, 2: 2.8, 3: 1.4, 4: 1.0, 5: 0.5, 7: 0.3 },
    tie: 0.35,
    pickup: 0.1,
    chromatic: 3,
    together: 1,
    acc: A6,
    harmony2: 0.4,
    accInRH: 0.2,
    breath: 0.5,
    dyads: 0.22,
    expr: E6,
    tempo: [69, 96],
    tempoCompound: [50, 69],
    tempoCut: [60, 80],
  },
  {
    id: 7,
    name: 'Grade 7',
    short: '7',
    exam: 'AMEB Grade 7 standard',
    summary: 'Keys to four sharps or flats, 5/4 (3 + 2) and 9/8, two-voice textures and more chromatic colour.',
    features: ['Keys to four sharps or flats', '12–16 bars; adds 5/4 and 9/8', 'Two voices on one staff', 'More triplets and chromatic colour', 'Melody in either hand; walking and broken-chord basses'],
    forms: [{ time: [4, 4], bars: [12, 16], w: 4 }, { time: [3, 4], bars: [12, 16], w: 4 }, { time: [5, 4], bars: [12], w: 2 }, { time: [2, 2], bars: [12, 16] }, { time: [9, 8], bars: [12] }, { time: [6, 8], bars: [12, 16] }, { time: [3, 2], bars: [12] }],
    keys: K4,
    minor: 0.4,
    position: 'wide',
    window: [-5, 10],
    rhythm: { simple: R7, compound: C7 },
    intervals: { 0: 1.0, 1: 6, 2: 2.9, 3: 1.5, 4: 1.1, 5: 0.6, 7: 0.3 },
    tie: 0.3,
    pickup: 0.1,
    chromatic: 5,
    together: 1,
    acc: A7,
    harmony2: 0.5,
    accInRH: 0.25,
    breath: 0.45,
    dyads: 0.12,
    expr: E6,
    tempo: [72, 100],
    tempoCompound: [52, 72],
    tempoCut: [60, 84],
    tempoIrregular: [126, 160],
  },
  {
    id: 8,
    name: 'Grade 8',
    short: '8',
    exam: 'AMEB Grade 8 standard',
    summary: 'Longer pieces in keys to five sharps or flats, with 5/8, dense chords, semiquaver passages and frequent chromatic notes.',
    features: ['Keys to five sharps or flats', '16–24 bars; adds 5/8', 'Semiquaver passages, dense chords in both hands', 'Two voices on one staff', 'Frequent accidentals', 'Widest range; frequent dynamic change and accents'],
    forms: [{ time: [3, 4], bars: [16, 20, 24], w: 5 }, { time: [4, 4], bars: [16, 20, 24], w: 4 }, { time: [5, 8], bars: [16] }, { time: [6, 8], bars: [16, 20] }, { time: [2, 2], bars: [16, 20] }, { time: [5, 4], bars: [16], w: 0.5 }, { time: [9, 8], bars: [16], w: 0.5 }, { time: [3, 2], bars: [16], w: 0.5 }],
    keys: K5,
    minor: 0.4,
    position: 'wide',
    window: [-5, 10],
    rhythm: { simple: R8, compound: C7 },
    intervals: { 0: 1.0, 1: 6, 2: 3.0, 3: 1.6, 4: 1.2, 5: 0.7, 7: 0.4 },
    tie: 0.35,
    pickup: 0.25,
    chromatic: 10,
    together: 1,
    acc: A8,
    harmony2: 0.55,
    accInRH: 0.3,
    breath: 0.45,
    dyads: 0.26,
    expr: E8,
    tempo: [72, 104],
    tempoCompound: [52, 76],
    tempoCut: [63, 84],
    tempoIrregular: [132, 176],
  },
];

export function levelById(id) {
  const level = LEVELS[id];
  if (!level) throw new Error(`Unknown level ${id}`);
  return level;
}
