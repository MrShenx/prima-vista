// A small library of existing melodies for reading practice.
//
// Every piece here is in the public domain (traditional tunes and composers who died well
// over a century ago). Published exam sight-reading books (AMEB, ABRSM, Trinity ...) are
// copyright and are deliberately NOT reproduced; the generator produces fresh material to
// the same parameters instead.
//
// Notation: one string per bar. Tokens are <pitch><duration>[~]
//   pitch    C4, F#4, Bb3 ... or r for a rest
//   duration w h. h q. q e. e s  (semibreve ... semiquaver)
//   ~        tie to the next note

import { parsePitch, pitchToMidi, meterInfo } from './theory.js';

const DUR = { w: 192, 'h.': 144, h: 96, 'q.': 72, q: 48, 'e.': 36, e: 24, s: 12 };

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
    id: 'ode-to-joy', title: 'Ode to Joy', credit: 'L. van Beethoven, Symphony No. 9', level: 2,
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
    id: 'surprise', title: 'Theme from the “Surprise” Symphony', credit: 'J. Haydn, Symphony No. 94', level: 3,
    key: 'C', time: [2, 4], tempo: 63, hand: 'R',
    bars: ['C4e C4e E4e E4e', 'G4e G4e E4q', 'F4e F4e D4e D4e', 'B3e B3e G3q', 'C4e C4e E4e E4e', 'G4e G4e E4q', 'C5e C5e F#4e F#4e', 'G4q rq'],
  },
  {
    id: 'amazing-grace', title: 'Amazing Grace', credit: 'Tune “New Britain”, American traditional', level: 4,
    key: 'G', time: [3, 4], tempo: 76, hand: 'R', pickup: true,
    bars: ['D4q', 'G4h B4e G4e', 'B4h A4q', 'G4h E4q', 'D4h D4q', 'G4h B4e G4e', 'B4h A4q', 'D5h.~', 'D5h B4q', 'D5q. B4e D5e B4e', 'G4h D4q', 'E4q. G4e G4e E4e', 'D4h D4q', 'G4h B4e G4e', 'B4h A4q', 'G4h.~', 'G4h'],
  },
  {
    id: 'minuet-g', title: 'Minuet in G', credit: 'C. Petzold, from the Anna Magdalena Notebook', level: 4,
    key: 'G', time: [3, 4], tempo: 88, hand: 'R',
    bars: ['D5q G4e A4e B4e C5e', 'D5q G4q G4q', 'E5q C5e D5e E5e F#5e', 'G5q G4q G4q', 'C5q D5e C5e B4e A4e', 'B4q C5e B4e A4e G4e', 'F#4q G4e A4e B4e G4e', 'A4h.'],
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

function parseBar(text) {
  return text.trim().split(/\s+/).map((tok) => {
    const m = /^(r|[A-G](?:##|#|bb|b)?-?\d)(w|h\.|h|q\.|q|e\.|e|s)(~?)$/.exec(tok);
    if (!m) throw new Error(`Bad token "${tok}"`);
    const rest = m[1] === 'r';
    const pitch = rest ? null : parsePitch(m[1]);
    return { ticks: DUR[m[2]], rest, tuplet: false, tie: m[3] === '~', pitch, midi: rest ? null : pitchToMidi(pitch) };
  });
}

function build(piece) {
  const meter = meterInfo(piece.time);
  const measures = piece.bars.map((text, i) => {
    const events = parseBar(text);
    const ticks = events.reduce((a, e) => a + e.ticks, 0);
    const isPickup = !!piece.pickup && i === 0;
    return { hand: piece.hands ? piece.hands[piece.pickup ? Math.max(0, i - 1) : i] : piece.hand, ticks, pickup: isPickup, events };
  });
  return {
    id: `lib-${piece.id}`,
    source: 'library',
    levelId: piece.level,
    title: piece.title,
    subtitle: piece.credit,
    key: piece.key,
    time: piece.time,
    tempo: piece.tempo,
    pickupTicks: piece.pickup ? measures[0].ticks : 0,
    measures,
    barTicks: meter.barTicks,
  };
}

export const LIBRARY = PIECES.map(build);

export function libraryPiece(id) {
  return LIBRARY.find((p) => p.id === id) || null;
}
