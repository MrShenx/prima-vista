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
//
// Texture and expression follow published AMEB-style sight-reading material (e.g. the free
// samples of Sight Reading Secrets, sightreading.com.au): from Grade 3 some phrases are hands
// together, and from Grade 4 most of the piece is a melody over a left-hand accompaniment
// (held notes and dyads, waltz and oom-pah basses, then broken chords), marked with a
// character word, dynamics, hairpins, slurs and staccato.

const R0 = { q: 5, h: 3, 'h.': 1.5, w: 0.6 };
const R1 = { q: 5, h: 3, ee: 2, 'h.': 1.2, w: 0.4 };
const R2 = { q: 5, h: 2.5, ee: 2.5, 'h.': 1, 'q.e': 1.6, qr: 0.6, w: 0.3 };
const R3 = { q: 5, h: 2, ee: 3, 'h.': 0.8, 'q.e': 1.6, qr: 0.6, ssss: 0.8, ess: 0.5, sse: 0.5, re: 0.3, w: 0.2 };
const R4 = { ...R3, 'e.s': 0.7 };
const R5 = { ...R4, sync: 1.0 };
const R6 = { ...R5, trip: 0.8 };
const R7 = { ...R6, ssss: 1.0, ess: 0.7, sse: 0.7 };

const C3 = { Q: 3, qe: 3, eee: 3, eq: 0.5 };

// Accompaniment figures (see generator.js, "accompaniment"). `together` is the share of
// phrases played hands together; the other hand then accompanies the melody.
const A3 = { hold: 3, holdDyad: 1.5, beats: 1 };
const A4 = { hold: 0.5, holdDyad: 2, beats: 1.5, rootFifth: 1, oompah: 2.2, block: 1.5, lilt: 1.5 };
const A5 = { ...A4, hold: 0.5, holdTriad: 1, alberti: 2, arpeggio: 0.8 };
const A6 = { ...A5, alberti: 2.2, arpeggio: 1.5, walking: 1.6 };

// Expression: dynamic palette, how often a phrase changes dynamic, hairpin and articulation
// rates. Assessment does not judge expression (rhythm and pitch only), so nothing here alters
// the timing - no rit. or pauses.
const E0 = { dyn: ['p', 'f'], change: 0, hairpin: 0, artic: 0 };
const E1 = { dyn: ['p', 'mf', 'f'], change: 0.5, hairpin: 0, artic: 0 };
const E2 = { dyn: ['p', 'mp', 'mf', 'f'], change: 0.7, hairpin: 0.25, artic: 0.4 };
const E3 = { character: true, dyn: ['p', 'mp', 'mf', 'f'], change: 0.5, hairpin: 0.35, artic: 0.5 };
const E4 = { character: true, dyn: ['p', 'mp', 'mf', 'f'], change: 0.8, hairpin: 0.65, artic: 0.85 };
const E5 = { ...E4, change: 0.85, hairpin: 0.75, artic: 0.95, accents: 0.5 };
const E6 = { ...E5, dyn: ['pp', 'p', 'mp', 'mf', 'f', 'ff'], hairpin: 0.85, artic: 1, accents: 0.7, tenuto: 0.4, italian: 0.5 };
const E8 = { ...E6, change: 0.95, hairpin: 0.95, italian: 0.7 };
const C4 = { Q: 3, qe: 3, eee: 3, eq: 0.6, H: 1, 'e.se': 0.6, Qr: 0.3 };
const C7 = { ...C4, esse: 0.6 };

export const LEVELS = [
  {
    id: 0,
    name: 'Foundation',
    short: 'F',
    exam: 'Pre-Grade 1 · prepares for AMEB Grade 1 and ABRSM Initial/Grade 1',
    summary: 'One hand at a time in a C five-finger position. Steps and repeated notes only.',
    features: ['C major', '4/4 and 3/4', 'Crotchets, minims, dotted minims, semibreves', 'Steps and repeats', '4 bars', 'A starting dynamic (p or f)'],
    forms: [{ time: [4, 4], bars: [4] }, { time: [3, 4], bars: [4] }],
    keys: ['C'],
    position: 'five',
    positions: ['tonic'],
    rhythm: { simple: R0 },
    intervals: { 0: 2, 1: 6 },
    tie: 0,
    pickup: 0,
    chromatic: 0,
    expr: E0,
    tempo: [56, 66],
  },
  {
    id: 1,
    name: 'Grade 1',
    short: '1',
    exam: 'AMEB Grade 1 standard · ABRSM Grade 1 parameters',
    summary: 'Hands play separately in a five-finger position. Steps and skips of a third.',
    features: ['C, G, F major · A, D minor', '4/4, 3/4 (4 bars) and 2/4 (6 bars)', 'Adds paired quavers', 'Occasional accidental in minor keys', 'Hands separately, taking turns', 'A dynamic to show, sometimes a change'],
    forms: [{ time: [4, 4], bars: [4] }, { time: [3, 4], bars: [4] }, { time: [2, 4], bars: [6] }],
    keys: ['C', 'G', 'F', 'Am', 'Dm'],
    position: 'five',
    positions: ['tonic', 'dominant'],
    rhythm: { simple: R1 },
    intervals: { 0: 1.5, 1: 6, 2: 2.2 },
    tie: 0,
    pickup: 0,
    chromatic: 0,
    expr: E1,
    tempo: [60, 72],
  },
  {
    id: 2,
    name: 'Grade 2',
    short: '2',
    exam: 'AMEB Grade 2 standard · ABRSM Grade 2 parameters',
    summary: 'Still a five-finger position, now with dotted rhythms, ties, rests, wider skips, and hands that change over mid-bar.',
    features: ['Adds D major · E, G minor', 'Dotted crotchet–quaver and tied notes', 'Crotchet rests', 'Skips up to a fifth', 'Hand changes mid-bar, without a rest', 'Dynamic changes, slurs and staccato'],
    forms: [{ time: [4, 4], bars: [4] }, { time: [3, 4], bars: [4, 6] }, { time: [2, 4], bars: [6] }],
    keys: ['C', 'G', 'F', 'D', 'Am', 'Dm', 'Em', 'Gm'],
    position: 'five',
    positions: ['tonic', 'dominant'],
    rhythm: { simple: R2 },
    intervals: { 0: 1.3, 1: 6, 2: 2.5, 3: 0.9, 4: 0.5 },
    tie: 0.3,
    pickup: 0,
    chromatic: 0,
    expr: E2,
    handover: 0.6,
    tempo: [60, 76],
  },
  {
    id: 3,
    name: 'Grade 3',
    short: '3',
    exam: 'AMEB Grade 3 standard · ABRSM Grade 3 parameters',
    summary: 'The hand leaves the five-finger position. Eight bars, semiquaver groups, 3/8, and the first hands-together phrases.',
    features: ['Adds A, B♭, E♭ major · B minor', 'Up to 8 bars', 'Adds 3/8', 'Semiquaver patterns and quaver rests', 'Some phrases hands together over held bass notes', 'Character words, dynamics, slurs and staccato'],
    forms: [{ time: [4, 4], bars: [8] }, { time: [3, 4], bars: [8] }, { time: [2, 4], bars: [8] }, { time: [3, 8], bars: [8] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'Bb', 'Eb', 'Am', 'Dm', 'Em', 'Gm', 'Bm'],
    position: 'wide',
    window: [-2, 7],
    rhythm: { simple: R3, compound: C3 },
    intervals: { 0: 1.2, 1: 6, 2: 2.6, 3: 1.1, 4: 0.7, 5: 0.3 },
    tie: 0.2,
    pickup: 0,
    chromatic: 0,
    together: 0.4,
    acc: A3,
    expr: E3,
    tempo: [63, 80],
    tempoCompound: [46, 56],
  },
  {
    id: 4,
    name: 'Grade 4',
    short: '4',
    exam: 'AMEB Grade 4 standard · ABRSM Grade 4 parameters',
    summary: 'Hands together most of the time: a melody over a left-hand accompaniment, with dynamics and articulation to show.',
    features: ['Hands together: held notes, dyads, waltz and oom-pah basses', 'Dynamic changes, crescendo and diminuendo', 'Slurs and staccato', 'Adds 6/8 and anacrusis (upbeat) starts', 'Chromatic neighbour notes'],
    forms: [{ time: [4, 4], bars: [8] }, { time: [3, 4], bars: [8] }, { time: [2, 4], bars: [8] }, { time: [3, 8], bars: [8] }, { time: [6, 8], bars: [8] }, { time: [6, 8], bars: [8] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'Bb', 'Eb', 'Am', 'Dm', 'Em', 'Gm', 'Bm'],
    position: 'wide',
    window: [-3, 8],
    rhythm: { simple: R4, compound: C4 },
    intervals: { 0: 1.2, 1: 6, 2: 2.6, 3: 1.2, 4: 0.8, 5: 0.4 },
    tie: 0.2,
    pickup: 0.35,
    chromatic: 1,
    together: 0.85,
    acc: A4,
    expr: E4,
    tempo: [63, 84],
    tempoCompound: [46, 60],
  },
  {
    id: 5,
    name: 'Grade 5',
    short: '5',
    exam: 'AMEB Grade 5 standard · ABRSM Grade 5 parameters',
    summary: 'Hands together throughout, with broken-chord accompaniments, accents and simple syncopation.',
    features: ['Adds E, A♭ major · F♯, C minor', '8–12 bars', 'Alberti and broken-chord left hand', 'Two chords in some bars', 'Accents, simple syncopation, octave leaps'],
    forms: [{ time: [4, 4], bars: [8, 12] }, { time: [3, 4], bars: [8, 12] }, { time: [2, 4], bars: [12] }, { time: [6, 8], bars: [8, 12] }, { time: [3, 8], bars: [12] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'Bb', 'Eb', 'Ab', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm'],
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R5, compound: C4 },
    intervals: { 0: 1.1, 1: 6, 2: 2.7, 3: 1.3, 4: 0.9, 5: 0.5, 7: 0.25 },
    tie: 0.35,
    pickup: 0.3,
    chromatic: 2,
    together: 0.95,
    acc: A5,
    harmony2: 0.3,
    expr: E5,
    tempo: [66, 88],
    tempoCompound: [48, 63],
  },
  {
    id: 6,
    name: 'Grade 6',
    short: '6',
    exam: 'AMEB Grade 6 standard · ABRSM Grade 6 parameters',
    summary: 'Irregular and 9/8 metres, triplets, walking bass lines, and the melody sometimes in the left hand.',
    features: ['Adds C♯, F minor', '12–16 bars', 'Adds 9/8, 5/8 and 5/4', 'Triplet rhythms', 'Walking bass; melody passes to the left hand', 'pp to ff, Italian terms, tenuto'],
    forms: [{ time: [4, 4], bars: [12, 16] }, { time: [3, 4], bars: [12, 16] }, { time: [6, 8], bars: [12, 16] }, { time: [9, 8], bars: [12] }, { time: [5, 8], bars: [12] }, { time: [5, 4], bars: [12] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'Bb', 'Eb', 'Ab', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm', 'C#m', 'Fm'],
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R6, compound: C4 },
    intervals: { 0: 1.1, 1: 6, 2: 2.8, 3: 1.4, 4: 1.0, 5: 0.5, 7: 0.3 },
    tie: 0.35,
    pickup: 0.3,
    chromatic: 2,
    together: 1,
    acc: A6,
    harmony2: 0.4,
    accInRH: 0.2,
    expr: E6,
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
    features: ['Adds B, D♭ major · G♯, B♭ minor', '16 bars', 'Adds 7/8', 'More chromatic colour', 'Melody in either hand; walking and broken-chord basses'],
    forms: [{ time: [4, 4], bars: [16] }, { time: [3, 4], bars: [16] }, { time: [6, 8], bars: [16] }, { time: [9, 8], bars: [12, 16] }, { time: [5, 8], bars: [16] }, { time: [5, 4], bars: [12] }, { time: [7, 8], bars: [12, 16] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'B', 'Bb', 'Eb', 'Ab', 'Db', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm', 'C#m', 'Fm', 'G#m', 'Bbm'],
    position: 'wide',
    window: [-4, 9],
    rhythm: { simple: R7, compound: C7 },
    intervals: { 0: 1.0, 1: 6, 2: 2.9, 3: 1.5, 4: 1.1, 5: 0.6, 7: 0.3 },
    tie: 0.4,
    pickup: 0.3,
    chromatic: 3,
    together: 1,
    acc: A6,
    harmony2: 0.5,
    accInRH: 0.25,
    expr: E6,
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
    features: ['All keys up to five sharps or flats', '16–20 bars', 'Adds 12/8', 'Widest range and leaps', 'Dense two-hand textures, frequent dynamic change'],
    forms: [{ time: [4, 4], bars: [16, 20] }, { time: [3, 4], bars: [16, 20] }, { time: [6, 8], bars: [16, 20] }, { time: [9, 8], bars: [16] }, { time: [12, 8], bars: [16] }, { time: [5, 8], bars: [16] }, { time: [5, 4], bars: [16] }, { time: [7, 8], bars: [16] }],
    keys: ['C', 'G', 'F', 'D', 'A', 'E', 'B', 'Bb', 'Eb', 'Ab', 'Db', 'Am', 'Dm', 'Em', 'Gm', 'Bm', 'F#m', 'Cm', 'C#m', 'Fm', 'G#m', 'Bbm'],
    position: 'wide',
    window: [-5, 10],
    rhythm: { simple: R7, compound: C7 },
    intervals: { 0: 1.0, 1: 6, 2: 3.0, 3: 1.6, 4: 1.2, 5: 0.7, 7: 0.4 },
    tie: 0.4,
    pickup: 0.3,
    chromatic: 4,
    together: 1,
    acc: A6,
    harmony2: 0.55,
    accInRH: 0.3,
    expr: E8,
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
