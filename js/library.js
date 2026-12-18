// A library of existing music for reading practice.
//
// LIBRARY: pieces in the public domain - traditional tunes, themes by composers who died long
// ago, and short excerpts from piano works by well-known composers. The excerpts were
// transcribed from public-domain editions typeset by the Mutopia Project
// (https://www.mutopiaproject.org) - only files the typesetter placed in the public domain
// were used - and each piece carries its credit (composer, work, edition, typesetter, link).
//
// BOOK: the exercises of the AMEB Sight Reading book for piano (Bonighton), transcribed in
// js/book/ for the owner's private practice. That book is under copyright, so this copy of the
// site must stay private. The generator's levels are calibrated against it (see levels.js).
//
// Notation: one string per bar. Note tokens are <pitch>[+<pitch>...]<duration>[~][marks][()]
//   pitch     C4, F#4, Bb3, F##4 ... (several joined by + make a chord); r a rest, x a hidden
//             rest (holds a place in a voice without being drawn)
//   duration  w h. h q. q e. e s. s; t T S triplet quaver, crotchet and semiquaver; z a
//             demisemiquaver; M (rM) a whole-bar rest; g a grace note before the next note
//   ~         tie to the next note in the same voice
//   marks     * staccato   ^ accent   _ tenuto   @ fermata   ' staccatissimo
//   ( )       start / end a slur
// A bar may hold two voices on one staff, split by ' | ' (the first has stems up).
// Marking tokens, before the note they belong to:
//   !p !mf !sfz ...    dynamic          !< !>   crescendo / diminuendo starts here
//   !t:a_tempo         words above the staff, !b:cresc. below (_ for spaces)
//   !clef:treble|bass  the staff changes clef here
//   !time:3/4 !key:Eb  a change of time or key signature
// and after a note:   !.  the hairpin ends on that note
// Accidentals are drawn against the key signature automatically; 8va passages are written
// at sounding pitch.
//
// Simple pieces give `bars` for one hand at a time (`hand` / `hands`). Two-hand pieces give
// `rh` and `lh`; the right hand is the melody voice and the left hand the accompaniment.

import { parsePitch, pitchToMidi, meterInfo } from './theory.js';
import { BOOK_SRC } from './book/index.js';

const DUR = { w: 192, 'h.': 144, h: 96, 'q.': 72, q: 48, 'e.': 36, e: 24, 's.': 18, s: 12, t: 16, T: 32, S: 8, z: 6 };
const MARK = { '*': 'a.', '^': 'a>', _: 'a-', '@': 'a@a', "'": 'av' };

const PIECES = [
  {
    id: 'au-clair', title: 'Au clair de la lune', credit: 'French traditional', level: 0,
    key: 'C', time: [4, 4], tempo: 66, hand: 'R',
    bars: ['C4q C4q C4q D4q', 'E4h D4h', 'C4q E4q D4q D4q', 'C4w'],
  },
  {
    id: 'lightly-row', title: 'Lightly Row', credit: 'German traditional (Hänschen klein)', level: 1,
    key: 'C', time: [4, 4], tempo: 72, hand: 'R',
    bars: ['G4q E4q E4h', 'F4q D4q D4h', 'C4q D4q E4q F4q', 'G4q G4q G4h', 'G4q E4q E4h', 'F4q D4q D4h', 'C4q E4q G4q G4q', 'C4w'],
  },
  {
    id: 'aunt-rhody', title: 'Go Tell Aunt Rhody', credit: 'American traditional', level: 1,
    key: 'C', time: [4, 4], tempo: 69, hands: ['L', 'L', 'L', 'L', 'R', 'R', 'R', 'R'],
    bars: ['E3h E3q D3q', 'C3h C3h', 'D3h D3q F3q', 'E3q D3q C3h', 'G4h G4q F4q', 'E4h E4h', 'D4q C4q D4q E4q', 'C4w'],
  },
  {
    id: 'ode-to-joy', title: 'Ode to Joy', level: 2,
    composer: 'Ludwig van Beethoven', life: '1770–1827', work: 'Symphony No. 9 in D minor, Op. 125 (1824), finale', excerpt: 'theme, transposed to C',
    key: 'C', time: [4, 4], tempo: 72, hand: 'R',
    bars: ['E4q E4q F4q G4q', 'G4q F4q E4q D4q', 'C4q C4q D4q E4q', 'E4q. D4e D4h', 'E4q E4q F4q G4q', 'G4q F4q E4q D4q', 'C4q C4q D4q E4q', 'D4q. C4e C4h'],
  },
  {
    id: 'twinkle', title: 'Ah! vous dirai-je, maman', credit: 'French traditional', level: 2,
    key: 'F', time: [4, 4], tempo: 72, hand: 'L',
    bars: ['F2q F2q C3q C3q', 'D3q D3q C3h', 'Bb2q Bb2q A2q A2q', 'G2q G2q F2h'],
  },
  {
    id: 'frere-jacques', title: 'Frère Jacques', credit: 'French traditional', level: 3,
    key: 'G', time: [4, 4], tempo: 76, hand: 'R',
    bars: ['G4q A4q B4q G4q', 'G4q A4q B4q G4q', 'B4q C5q D5h', 'B4q C5q D5h', 'D5e E5e D5e C5e B4q G4q', 'D5e E5e D5e C5e B4q G4q', 'G4q D4q G4h', 'G4q D4q G4h'],
  },
  {
    id: 'surprise', title: 'Theme from the “Surprise” Symphony', level: 3,
    composer: 'Joseph Haydn', life: '1732–1809', work: 'Symphony No. 94 in G major, “Surprise” (1791), second movement', excerpt: 'theme, transposed to C',
    key: 'C', time: [2, 4], tempo: 63, hand: 'R',
    bars: ['C4e C4e E4e E4e', 'G4e G4e E4q', 'F4e F4e D4e D4e', 'B3e B3e G3q', 'C4e C4e E4e E4e', 'G4e G4e E4q', 'C5e C5e F#4e F#4e', 'G4q rq'],
  },
  {
    id: 'amazing-grace', title: 'Amazing Grace', credit: 'Tune “New Britain”, American traditional', level: 4,
    key: 'G', time: [3, 4], tempo: 76, hand: 'R', pickup: true,
    bars: ['D4q', 'G4h B4e G4e', 'B4h A4q', 'G4h E4q', 'D4h D4q', 'G4h B4e G4e', 'B4h A4q', 'D5h.~', 'D5h B4q', 'D5q. B4e D5e B4e', 'G4h D4q', 'E4q. G4e G4e E4e', 'D4h D4q', 'G4h B4e G4e', 'B4h A4q', 'G4h.~', 'G4h'],
  },
  {
    id: 'god-rest', title: 'God Rest Ye Merry, Gentlemen', credit: 'English traditional', level: 4,
    key: 'Em', time: [4, 4], tempo: 80, hand: 'L', pickup: true,
    bars: ['E3q', 'E3q B3q B3q A3q', 'G3q F#3q E3q D3q', 'E3q F#3q G3q A3q', 'B3h. E3q', 'E3q B3q B3q A3q', 'G3q F#3q E3q D3q', 'E3q F#3q G3q A3q', 'B3h.'],
  },
  {
    id: 'drunken-sailor', title: 'Drunken Sailor', credit: 'Sea shanty, traditional (D Dorian)', level: 5,
    key: 'Ddor', time: [2, 4], tempo: 76, hand: 'R',
    bars: ['A4e A4s A4s A4e A4s A4s', 'A4e D4e F4e A4e', 'G4e G4s G4s G4e G4s G4s', 'G4e C4e E4e G4e', 'A4e A4s A4s A4e A4s A4s', 'A4e B4e C5e D5e', 'C5e A4e G4e E4e', 'D4q D4q'],
  },
  {
    id: 'greensleeves', title: 'Greensleeves', credit: 'English traditional', level: 6,
    key: 'Em', time: [6, 8], tempo: 52, hand: 'R', pickup: true,
    bars: ['E4e', 'G4q A4e B4e. C5s B4e', 'A4q F#4e D4e. E4s F#4e', 'G4q E4e E4e. D#4s E4e', 'F#4q D#4e B3q E4e', 'G4q A4e B4e. C5s B4e', 'A4q F#4e D4e. E4s F#4e', 'G4e. F#4s E4e D#4e. C#4s D#4e', 'E4q. E4q'],
  },
];

// ---- excerpts from piano works (two hands)
const COMPOSER_PIECES = [
  {
    id: "petzold-minuet-g",
    title: "Minuet in G",
    composer: "Christian Petzold",
    life: "1677–1733",
    note: "long attributed to J. S. Bach",
    work: "Minuet in G major, BWV Anh. 114",
    collection: "Notebook for Anna Magdalena Bach (1725)",
    excerpt: "bars 1–8",
    level: 3,
    key: "G",
    time: [3, 4],
    tempo: 80,
    source: { edition: "Bach-Gesellschaft edition", typesetter: "Allen Garvin", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=75" },
    rh: [
      "!clef:treble D5q G4e A4e B4e C5e",
      "D5q G4q G4q",
      "E5q C5e D5e E5e F#5e",
      "G5q G4q G4q",
      "C5q D5e C5e B4e A4e",
      "B4q C5e B4e A4e G4e",
      "F#4q G4e A4e B4e G4e",
      "A4h.",
    ],
    lh: [
      "!clef:bass G3+B3+D4h A3q",
      "B3h.",
      "C4h.",
      "B3h.",
      "A3h.",
      "G3h.",
      "D4q B3q G3q",
      "D4q D3e C4e B3e A3e",
    ],
  },
  {
    id: "petzold-minuet-gm",
    title: "Minuet in G minor",
    composer: "Christian Petzold",
    life: "1677–1733",
    note: "long attributed to J. S. Bach",
    work: "Minuet in G minor, BWV Anh. 115",
    collection: "Notebook for Anna Magdalena Bach (1725)",
    excerpt: "bars 1–8",
    level: 3,
    key: "Gm",
    time: [3, 4],
    tempo: 76,
    source: { edition: "Bach-Gesellschaft edition", typesetter: "Allen Garvin", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=76" },
    rh: [
      "!clef:treble Bb5q A5q G5q",
      "A5q D5q D5q",
      "G5q G4e A4e Bb4e C5e",
      "D5h.",
      "Eb5q F5e Eb5e D5e C5e",
      "D5q Eb5e D5e C5e Bb4e",
      "C5q D5e C5e Bb4e C5e",
      "A4h.",
    ],
    lh: [
      "!clef:bass G3h.",
      "F3h.",
      "Eb3h.",
      "D3q D4e C4e Bb3e A3e",
      "G3+Bb3h A3q",
      "Bb3h G3q",
      "A3q F#3q G3q",
      "D3q D4e C4e Bb3e A3e",
    ],
  },
  {
    id: "mozart-k2",
    title: "Minuet in F",
    composer: "Wolfgang Amadeus Mozart",
    life: "1756–1791",
    note: "written at the age of six",
    work: "Minuet in F major, K. 2 (1762)",
    excerpt: "bars 1–8",
    level: 4,
    key: "F",
    time: [3, 4],
    tempo: 80,
    source: { edition: "Breitkopf & Härtel Mozart edition", typesetter: "Nicolas Morant", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1770" },
    rh: [
      "!clef:treble F5e( A5e) C5q C5q",
      "D5e( F5e) Bb4q Bb4q",
      "A4e( C5e) F4q E4q",
      "E4h( F4q)",
      "C4e( E4e) G4q G4q",
      "C4e( F4e) A4q A4q",
      "C4t( E4t) G4t Bb4q A4q",
      "A4h( G4q)",
    ],
    lh: [
      "!clef:bass F3h A3q",
      "Bb3h Bb3q",
      "C4h C3q",
      "F3q C3q F2q",
      "C3h.",
      "C3h.",
      "C3q E3q F3q",
      "C4q G3q C3q",
    ],
  },
  {
    id: "burgmuller-candeur",
    title: "La candeur (Frankness)",
    composer: "Friedrich Burgmüller",
    life: "1806–1874",
    work: "25 Études faciles, Op. 100 No. 1",
    excerpt: "bars 1–8",
    level: 4,
    key: "C",
    time: [4, 4],
    tempo: 72,
    character: "Moderato",
    source: { edition: "Collection Litolff", typesetter: "Bas Wassink", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=202" },
    rh: [
      "!p G5e( E5e D5e C5e) G5e( E5e D5e C5e)",
      "!> C6e( A5e G5e F5e) !. C6e( A5e G5e F5e)",
      "G5e( E5e D5e C5e B4e C5e E5e F5e)",
      "G5e( E5e D5e C5e B4e C5e D5e E5e)",
      "G5e( F5e E5e D5e) G5e( F5e E5e D5e)",
      "F5e( E5e D5e C5e) F5e( E5e D5e C5e)",
      "!< B4e( A4e C5e B4e !. D5e C5e B4e A4e",
      "G4e B4e C5e D5e G5q) rq",
    ],
    lh: [
      "C3+E3+G3w",
      "C3+F3+A3w",
      "C3+E3+G3w~",
      "C3+E3+G3w",
      "B2+F3+G3w",
      "C3+E3+G3w",
      "D3+F#3+C4w",
      "G3+B3h. rq",
    ],
  },
  {
    id: "beethoven-fur-elise",
    title: "Für Elise",
    composer: "Ludwig van Beethoven",
    life: "1770–1827",
    work: "Bagatelle in A minor, WoO 59 (1810)",
    excerpt: "bars 1–8 (with upbeat)",
    level: 5,
    key: "Am",
    time: [3, 8],
    tempo: 48,
    pickup: true,
    character: "Poco moto",
    source: { edition: "Breitkopf & Härtel edition (1888)", typesetter: "Stelios Samelis", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=931" },
    rh: [
      "!clef:treble !pp E5s D#5s",
      "E5s D#5s E5s B4s D5s C5s",
      "A4e rs C4s E4s A4s",
      "B4e rs E4s G#4s B4s",
      "C5e rs E4s E5s D#5s",
      "E5s D#5s E5s B4s D5s C5s",
      "A4e rs C4s E4s A4s",
      "B4e rs E4s C5s B4s",
      "A4e re",
    ],
    lh: [
      "!clef:bass !pp re",
      "rq.",
      "A2s E3s A3s rs re",
      "E2s E3s G#3s rs re",
      "A2s E3s A3s rs re",
      "rq.",
      "A2s E3s A3s rs re",
      "E2s E3s G#3s rs re",
      "A2s E3s A3s rs",
    ],
  },
  {
    id: "clementi-op36-1",
    title: "Sonatina in C",
    composer: "Muzio Clementi",
    life: "1752–1832",
    work: "Sonatina in C major, Op. 36 No. 1, first movement",
    excerpt: "bars 1–8",
    level: 5,
    key: "C",
    time: [2, 2],
    tempo: 56,
    character: "Spiritoso",
    source: { edition: "Schirmer Sonatina Album (1893)", typesetter: "Brian D. Rude", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=804" },
    rh: [
      "!clef:treble C5q E5e C5e G4q G4q",
      "C5q E5e C5e G4q G5q",
      "F5e E5e D5e C5e B4e C5e B4e C5e",
      "D5e C5e B4e A4e G4q rq",
      "C5q E5e C5e G4q G4q",
      "E5q G5e E5e C5q E5e C5e",
      "D5e B4e C5e A4e B4e G4e A4e F#4e",
      "G4e A4e B4e C5e D5e E5e F#5e G5e",
    ],
    lh: [
      "!clef:bass C3q rq rh",
      "C3q rq rh",
      "C3q rq C3q rq",
      "G2q rq G3e F3e E3e D3e",
      "C3q rq rh",
      "C4q rq rq F#3q",
      "G3q C3q D3q D2q",
      "G2q rq rh",
    ],
  },
  {
    id: "kuhlau-op20-1",
    title: "Sonatina in C",
    composer: "Friedrich Kuhlau",
    life: "1786–1832",
    work: "Sonatina in C major, Op. 20 No. 1, first movement",
    excerpt: "bars 1–8",
    level: 6,
    key: "C",
    time: [4, 4],
    tempo: 80,
    character: "Allegro",
    source: { edition: "B. Schott's Söhne edition", typesetter: "Bas Wassink", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=232" },
    rh: [
      "!p C5h E5h",
      "G5h~ G5e G5e G5e G5e",
      "G5q C6q E6q. C6e",
      "C6h( B5q) re B5e",
      "D6h( F5q) re F5e",
      "E5h( G5q) re E5e",
      "C#5e D5e F5e E5e D5e A5e F5e D5e",
      "C5e B4e D5e B4e G4q rq",
    ],
    lh: [
      "!clef:treble C4e G4e E4e G4e C4e G4e E4e G4e",
      "C4e G4e E4e G4e C4e G4e E4e G4e",
      "C4e G4e E4e G4e C4e G4e E4e G4e",
      "D4e G4e F4e G4e D4e G4e F4e G4e",
      "B3e G4e D4e G4e B3e G4e D4e G4e",
      "C4e G4e E4e G4e C4e G4e E4e G4e",
      "F4+A4w",
      "G4q rq re !clef:bass G2e A2e B2e",
    ],
  },
  {
    id: "burgmuller-arabesque",
    title: "L'Arabesque",
    composer: "Friedrich Burgmüller",
    life: "1806–1874",
    work: "25 Études faciles, Op. 100 No. 2",
    excerpt: "bars 1–11",
    level: 7,
    key: "Am",
    time: [2, 4],
    tempo: 76,
    character: "Allegro scherzando",
    source: { edition: "Collection Litolff", typesetter: "Bas Wassink", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=203" },
    rh: [
      "rh",
      "rh",
      "A4s( B4s C5s B4s A4e*) re",
      "A4s( B4s C5s D5s E5e*) re",
      "D5s( E5s F5s G5s A5e*) re",
      "A5s( B5s C6s D6s E6e*) re",
      "re E5e* E5e( F5e",
      "D5e*) re D5q~^",
      "D5e G5e( D5e E5e",
      "C5e*) re !sf E5q",
      "C5q C6e* re",
    ],
    lh: [
      "!p A3+C4+E4q* A3+C4+E4q*",
      "A3+C4+E4q* A3+C4+E4q*",
      "A3+C4+E4q A3+C4+E4q",
      "A3+C4+E4q A3+C4+E4q",
      "!< A3+D4+F4q A3+D4+F4q",
      "A3+C4+E4q A3+C4+E4q",
      "G3+C4+E4q G3+C4+E4q",
      "G3+B3+F4q G3+B3+F4q",
      "G3+B3+F4q G3+B3+F4q",
      "C4+E4e re E4q",
      "C4+E4q. re",
    ],
  },
  {
    id: "bach-invention-8",
    title: "Invention No. 8 in F",
    composer: "Johann Sebastian Bach",
    life: "1685–1750",
    work: "Two-Part Invention No. 8 in F major, BWV 779",
    excerpt: "bars 1–12",
    level: 8,
    key: "F",
    time: [3, 4],
    tempo: 72,
    source: { edition: "Bach-Gesellschaft edition", typesetter: "Allen Garvin", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=61" },
    rh: [
      "re F4e A4e F4e C5e F4e",
      "F5e E5s D5s C5s D5s C5s Bb4s A4s Bb4s A4s G4s",
      "F4e A4e C5e A4e F5e C5e",
      "A5s C6s Bb5s C6s A5s C6s Bb5s C6s A5s C6s Bb5s C6s",
      "F5s A5s G5s A5s F5s A5s G5s A5s F5s A5s G5s A5s",
      "D5s F5s E5s F5s D5s F5s E5s F5s D5s F5s E5s F5s",
      "B4e G4e D5e B4e F5e D5e",
      "G5s A5s G5s F5s E5s F5s E5s D5s C5s D5s C5s Bb4s",
      "A4e D5s C5s B4s C5s B4s A4s G4s A4s G4s F4s",
      "E4s F4s E4s D4s C4e C5s B4s C5e E4e",
      "F4e C5e E4e C5e D4e B4e",
      "C5q rq rq",
    ],
    lh: [
      "!clef:bass rh.",
      "re F3e A3e F3e C4e F3e",
      "F4e E4s D4s C4s D4s C4s Bb3s A3s Bb3s A3s G3s",
      "F3e A3e C4e A3e F4e C4e",
      "!clef:treble A4s C5s Bb4s C5s A4s C5s Bb4s C5s A4s C5s Bb4s C5s",
      "F4s A4s G4s A4s F4s A4s G4s A4s F4s A4s G4s A4s",
      "D4s F4s E4s F4s D4s F4s E4s F4s D4s F4s E4s F4s",
      "!clef:bass B3e G3e C4e G3e E4e C4e",
      "F4s G4s F4s E4s D4s E4s D4s C4s B3s C4s B3s A3s",
      "G3e C4s B3s A3s B3s A3s G3s F3s G3s F3s E3s",
      "D3s E3s D3s C3s G3s F3s E3s F3s G3e G2e",
      "re C3e E3e C3e G3e C3e",
    ],
  },
  {
    id: "chopin-prelude-4",
    title: "Prelude in E minor",
    composer: "Frédéric Chopin",
    life: "1810–1849",
    work: "Prelude in E minor, Op. 28 No. 4",
    collection: "24 Preludes, Op. 28 (1839)",
    excerpt: "bars 1–8 (with upbeat)",
    level: 8,
    key: "Em",
    time: [2, 2],
    tempo: 40,
    pickup: true,
    character: "Largo",
    source: { edition: "Peters edition (1879)", typesetter: "Magnus Lewis-Smith", url: "https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=468" },
    rh: [
      "!clef:treble !p B3e.( B4s",
      "B4h. C5q",
      "B4h. C5q",
      "B4h. C5q",
      "B4h. Bb4q",
      "A4h. B4q",
      "A4h. B4q",
      "A4h. B4e. A4s",
      "A4h.) G#4q^",
    ],
    lh: [
      "!clef:bass rq",
      "G3+B3+E4e( G3+B3+E4e G3+B3+E4e G3+B3+E4e G3+B3+E4e G3+B3+E4e G3+B3+E4e G3+B3+E4e",
      "F#3+A3+E4e F#3+A3+E4e F#3+A3+E4e F#3+A3+E4e F#3+A3+D#4e F#3+A3+D#4e F#3+A3+D#4e F#3+A3+D#4e",
      "F3+A3+D#4e F3+A3+D#4e F3+A3+D#4e F3+A3+D#4e F3+A3+D4e F3+A3+D4e F3+G#3+D4e F3+G#3+D4e",
      "E3+G#3+D4e E3+G#3+D4e E3+G#3+D4e E3+G#3+D4e E3+G3+D4e E3+G3+D4e E3+G3+C#4e E3+G3+C#4e",
      "E3+G3+C4e E3+G3+C4e E3+G3+C4e E3+G3+C4e E3+F#3+C4e E3+F#3+C4e E3+F#3+C4e E3+F#3+C4e",
      "E3+F#3+C4e E3+F#3+C4e E3+F#3+C4e E3+F#3+C4e D#3+F#3+C4e D#3+F#3+C4e D#3+F#3+C4e D#3+F#3+C4e",
      "D3+F#3+C4e D3+F#3+C4e D3+F#3+C4e D3+F#3+C4e D3+F#3+C4e D3+F#3+C4e D3+F#3+C4e D3+F#3+C4e",
      "D3+F3+C4e D3+F3+C4e D3+F3+C4e D3+F3+C4e D3+F3+B3e D3+F3+B3e D3+F3+B3e D3+F3+B3e",
    ],
  },
];

const PITCH = '[A-G](?:##|#|bb|b|n)?-?\\d';
const NOTE = new RegExp(`^(r|x|${PITCH}(?:\\+${PITCH})*)(w|h\\.|h|q\\.|q|e\\.|e|s\\.|s|t|T|S|z|g|M)(~?)([*^_@']*)([()]*)$`);
const pitchOf = (t) => parsePitch(t.replace('n', ''));

// The time signature a bar's text switches to, if any (`!time:3/4`).
const timeIn = (text) => {
  const m = /!time:(\d+)\/(\d+)/.exec(text || '');
  return m ? [Number(m[1]), Number(m[2])] : null;
};

// Parses one bar of one hand. ' | ' separates a second voice on the same staff. `marks`
// collects expression marks with their event index (`v` = which voice). `barTicks` is the
// length of a whole-bar rest (rM).
function parseBar(text, marks = null, barTicks = 0) {
  const meta = {};
  const voices = text.split(' | ').map((voiceText, v) => {
    const events = [];
    let pre = [];
    let grace = [];
    for (const tok of voiceText.trim().split(/\s+/)) {
      if (!tok) continue;
      if (tok.startsWith('!')) {
        if (tok === '!.') {
          if (marks) marks.push({ v, at: events.length - 1, kind: 'end' });
        } else if (tok.startsWith('!time:')) {
          meta.time = timeIn(tok);
        } else if (tok.startsWith('!key:')) {
          meta.key = tok.slice(5);
        } else {
          pre.push(tok.slice(1));
        }
        continue;
      }
      const m = NOTE.exec(tok);
      if (!m) throw new Error(`Bad token "${tok}"`);
      if (m[2] === 'g') {
        // a grace note, played just before the next note
        grace.push(...m[1].split('+').map(pitchOf));
        continue;
      }
      const rest = m[1] === 'r' || m[1] === 'x';
      const ticks = m[2] === 'M' ? barTicks : DUR[m[2]];
      const ev = { ticks, rest, tuplet: m[2] === 't' || m[2] === 'T' || m[2] === 'S', tie: m[3] === '~' };
      if (m[2] === 'M') ev.measureRest = true;
      if (m[1] === 'x') ev.hidden = true;
      if (!rest) {
        const chord = m[1].split('+').map(pitchOf);
        const midis = chord.map(pitchToMidi);
        if (chord.length > 1) {
          ev.chord = chord;
          ev.midis = midis;
        }
        // the top note is the one a melody is heard by
        ev.pitch = chord[chord.length - 1];
        ev.midi = midis[midis.length - 1];
        if (grace.length) ev.grace = grace;
        grace = [];
      } else {
        ev.pitch = null;
        ev.midi = null;
      }
      const at = events.length;
      for (const p of pre) {
        if (p.startsWith('clef:')) ev.clef = p.slice(5);
        else if (!marks) continue;
        else if (p.startsWith('t:') || p.startsWith('b:')) marks.push({ v, at, kind: 'text', pos: p[0] === 't' ? 'above' : 'below', text: p.slice(2).replace(/_/g, ' ') });
        else marks.push({ v, at, kind: p === '<' || p === '>' ? 'hairpin' : 'dyn', mark: p });
      }
      pre = [];
      if (marks && !rest) {
        for (const c of m[4]) marks.push({ v, at, kind: 'artic', mark: MARK[c] });
        for (const c of m[5]) marks.push({ v, at, kind: c === '(' ? 'slurStart' : 'slurEnd' });
      }
      events.push(ev);
    }
    return events;
  });
  return { voices, meta };
}

const ticksOf = (events) => events.reduce((a, e) => a + e.ticks, 0);

// The accompanying hand's chords are stored low to high; its "midi" is the bass note.
function asAccompaniment(events) {
  return events.map((e) => {
    if (e.rest) return e;
    const chord = e.chord || [e.pitch];
    const midis = e.midis || [e.midi];
    return { ...e, chord, midis, pitch: chord[0], midi: midis[0] };
  });
}

// The key is for the student to read from the score, so titles shown while practising leave it
// out ("Minuet in G minor, BWV Anh. 115" -> "Minuet, BWV Anh. 115"); the full title is kept
// for the credits.
export function keyFree(text) {
  return text.replace(/\s+in [A-G](?:♭|♯|b|#| flat| sharp)?(?: major| minor)?(?=[,\s)]|$)/g, '').replace(/\s+,/g, ',');
}

function credit(piece) {
  if (!piece.composer) return { line: piece.credit || '' };
  return {
    line: `${piece.composer} · ${keyFree(piece.work)}`,
    composer: piece.composer,
    life: piece.life,
    note: piece.note || '',
    work: piece.work,
    collection: piece.collection || '',
    excerpt: piece.excerpt || '',
    source: piece.source || null,
  };
}

// voice tags in note refs: [bar, event] is the right hand's (first) voice, [bar, event, 1]
// the left hand's, 2 and 3 the second voice on the right- and left-hand staff
const TAGS = [
  { hand: 'rh', v: 0 },
  { hand: 'lh', v: 0 },
  { hand: 'rh', v: 1 },
  { hand: 'lh', v: 1 },
];
const tagOf = (hand, v) => (hand === 'rh' ? 0 : 1) + 2 * v;
export const voiceEvents = (measure, tag) => {
  if (tag === 1) return measure.acc ? measure.acc.events : null;
  if (tag === 2) return measure.events2 || null;
  if (tag === 3) return measure.acc ? measure.acc.events2 || null : null;
  return measure.events;
};

// sounding spans [start, end) of a bar's notes
function spans(lists) {
  const out = [];
  for (const list of lists) {
    let t = 0;
    for (const e of list || []) {
      if (!e.rest) out.push([t, t + e.ticks]);
      t += e.ticks;
    }
  }
  return out;
}

function buildTwoHands(piece) {
  const expression = { character: piece.character || null, dynamics: [], hairpins: [], slurs: [], artics: [], texts: [] };
  const open = [null, null, null, null]; // a hairpin waiting for its end, per voice tag
  let meterNow = meterInfo(piece.time);
  const parsed = piece.rh.map((rhText, i) => {
    const t = timeIn(rhText) || timeIn(piece.lh[i]);
    if (t) meterNow = meterInfo(t);
    const isPickup = !!piece.pickup && i === 0;
    const barTicks = meterNow.barTicks;
    const marks = { rh: [], lh: [] };
    const rh = parseBar(rhText, marks.rh, barTicks);
    const lh = parseBar(piece.lh[i], marks.lh, barTicks);
    return { i, t, isPickup, rh, lh, marks, key: rh.meta.key || lh.meta.key || null };
  });
  const measures = parsed.map(({ i, t, isPickup, rh, lh, marks, key }) => {
    const events = rh.voices[0];
    const acc = asAccompaniment(lh.voices[0]);
    const ticks = ticksOf(events);
    const check = (list, what) => {
      if (list && ticksOf(list) !== ticks) throw new Error(`${piece.id}: bar ${i + 1} ${what} is ${ticksOf(list)} ticks, not ${ticks}`);
    };
    check(acc, 'left hand');
    check(rh.voices[1], 'right hand voice 2');
    check(lh.voices[1], 'left hand voice 2');
    for (const hand of ['rh', 'lh']) {
      for (const mk of marks[hand]) {
        const tag = tagOf(hand, mk.v);
        const ref = (at) => (tag ? [i, at, tag] : [i, at]);
        if (mk.kind === 'dyn') expression.dynamics.push({ ref: ref(mk.at), mark: mk.mark });
        else if (mk.kind === 'artic') expression.artics.push({ ref: ref(mk.at), type: mk.mark });
        else if (mk.kind === 'text') expression.texts.push({ ref: ref(mk.at), text: mk.text, pos: mk.pos });
        else if (mk.kind === 'hairpin') open[tag] = { type: mk.mark === '<' ? 'cresc' : 'dim', from: ref(mk.at) };
        else if (mk.kind === 'end' && open[tag] && mk.at >= 0) {
          const h = open[tag];
          const to = ref(mk.at);
          if (to[0] > h.from[0] || to[1] > h.from[1]) expression.hairpins.push({ ...h, to });
          open[tag] = null;
        }
      }
    }
    const measure = { hand: 'R', ticks, pickup: isPickup, events, acc: { hand: 'L', events: acc } };
    if (rh.voices[1]) measure.events2 = rh.voices[1];
    if (lh.voices[1]) measure.acc.events2 = asAccompaniment(lh.voices[1]);
    if (t) measure.time = t;
    if (key) measure.key = key;
    // a bar in which the hands never sound together is read one hand at a time
    const a = spans([events, rh.voices[1]]);
    const b = spans([acc, lh.voices[1]]);
    if (a.length && b.length && !a.some(([s0, e0]) => b.some(([s1, e1]) => s0 < e1 && s1 < e0))) measure.acc.handover = true;
    if (!a.length && b.length) measure.acc.handover = true;
    return measure;
  });
  // slurs: every note of that voice from the one that starts the slur to the one that ends it
  for (let tag = 0; tag < 4; tag++) {
    const { hand, v } = TAGS[tag];
    const noteRefs = [];
    measures.forEach((m, mi) => (voiceEvents(m, tag) || []).forEach((e, ei) => {
      if (!e.rest) noteRefs.push(tag ? [mi, ei, tag] : [mi, ei]);
    }));
    const key = (r) => `${r[0]}:${r[1]}`;
    const order = new Map(noteRefs.map((r, k) => [key(r), k]));
    let start = null;
    parsed.forEach(({ marks }, mi) => {
      for (const mk of marks[hand]) {
        if (mk.v !== v) continue;
        if (mk.kind === 'slurStart') start = [mi, mk.at];
        else if (mk.kind === 'slurEnd' && start) {
          const a = order.get(key(start));
          const b = order.get(key([mi, mk.at]));
          if (a !== undefined && b !== undefined && b > a) expression.slurs.push({ notes: noteRefs.slice(a, b + 1) });
          start = null;
        }
      }
    });
  }
  // a dynamic marked in both staves at the same moment is printed once
  const tickOf = (ref) => {
    const list = voiceEvents(measures[ref[0]], ref[2] || 0) || [];
    return `${ref[0]}:${ticksOf(list.slice(0, ref[1]))}`;
  };
  const seen = new Set();
  expression.dynamics = expression.dynamics.filter((d) => {
    const k = `${tickOf(d.ref)}:${d.mark}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const pickupTicks = piece.pickup ? measures[0].ticks : 0;
  return { measures, pickupTicks, expression };
}

function build(piece) {
  const meter = meterInfo(piece.time);
  let measures;
  let pickupTicks;
  let expression = null;
  if (piece.rh) {
    ({ measures, pickupTicks, expression } = buildTwoHands(piece));
  } else {
    measures = piece.bars.map((text, i) => {
      const events = parseBar(text, null, meter.barTicks).voices[0];
      const isPickup = !!piece.pickup && i === 0;
      return { hand: piece.hands ? piece.hands[piece.pickup ? Math.max(0, i - 1) : i] : piece.hand, ticks: ticksOf(events), pickup: isPickup, events };
    });
    pickupTicks = piece.pickup ? measures[0].ticks : 0;
  }
  const book = piece.grade !== undefined;
  const c = book ? { line: BOOK_CREDIT } : credit(piece);
  const timeSymbol = piece.common ? 'C' : piece.time[0] === 2 && piece.time[1] === 2 ? 'C|' : null;
  return {
    id: book ? `book-${piece.grade}-${piece.no}` : `lib-${piece.id}`,
    source: book ? 'book' : 'library',
    levelId: book ? piece.grade : piece.level,
    title: book ? `${piece.grade ? `Grade ${piece.grade}` : 'Preliminary'} · No. ${piece.no}${piece.title ? ` — ${piece.title}` : ''}` : keyFree(piece.title),
    subtitle: c.line,
    credit: c,
    key: piece.key,
    time: piece.time,
    ...(timeSymbol ? { timeSymbol } : {}),
    tempo: piece.tempo,
    pickupTicks,
    measures,
    barTicks: meter.barTicks,
    ...(book ? { book: { grade: piece.grade, no: piece.no, title: piece.title || null } } : {}),
    ...(expression ? { expression } : {}),
  };
}

export const LIBRARY = [...PIECES, ...COMPOSER_PIECES].map(build).sort((a, b) => a.levelId - b.levelId);

// The AMEB sight-reading book (private copy for the owner's own teaching): Preliminary to
// Grade 8, in book order.
const BOOK_CREDIT = 'AMEB Sight Reading · Rosalie Bonighton';
export const BOOK = BOOK_SRC.map((p) => {
  try {
    return build(p);
  } catch (e) {
    (globalThis.console ? console.error : globalThis.print)(`Book grade ${p.grade} no. ${p.no}: ${e.message}`);
    return null;
  }
}).filter(Boolean);
export const ALL_PIECES = [...LIBRARY, ...BOOK];

export function libraryPiece(id) {
  return ALL_PIECES.find((p) => p.id === id) || null;
}
