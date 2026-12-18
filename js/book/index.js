// The AMEB sight-reading book for piano by Rosalie Bonighton, transcribed bar by bar for this
// private copy of Prima Vista (the owner's own teaching). Notation as in js/library.js, plus:
//   rM            a whole-bar rest
//   x<dur>        an invisible rest that only holds a voice's place
//   ' | '         separates a second voice on the same staff (stems up / stems down)
//   @             fermata          <pitch>g   a grace note before the next note
//   '             staccatissimo
//   T, S          triplet crotchet, triplet semiquaver;  s. dotted semiquaver;  z demisemiquaver
//   !t:words / !b:words   italic text above / below that note's staff (_ for spaces)
//   !time:3/4  !key:Eb    the time or key signature changes at this bar
// Bars cut off in the photocopy were completed from the surrounding music.
import g0 from './g0.js';
import g1 from './g1.js';
import g2 from './g2.js';
import g3 from './g3.js';
import g4 from './g4.js';
import g5 from './g5.js';
import g6 from './g6.js';
import g7 from './g7.js';
import g8 from './g8.js';

export const BOOK_SRC = [...g0, ...g1, ...g2, ...g3, ...g4, ...g5, ...g6, ...g7, ...g8];
