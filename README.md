# Prima Vista — piano sight-reading studio

A web app that helps piano students practise sight-reading. It writes an unlimited supply of
graded pieces, listens through the microphone, and gives separate feedback on **rhythm** and
**pitch**.

No build step, no server code: plain HTML, CSS and ES modules. Audio is analysed in the
browser and never leaves the device.

## What it does

- **Nine levels** — Foundation (AMEB Preliminary), then Grades 1–8, calibrated against the
  AMEB *Sight Reading* book for piano (Bonighton, Preliminary–Grade 8): its teaching notes and
  the statistics of its exercises set each level's keys (majors only at Grade 1, up to two
  sharps or flats to Grade 4, three at Grades 5–6, four at Grade 7, five at Grade 8, mostly
  the nearer keys), metres (mostly 4/4 and 3/4; 6/8 and 2/2 from Grade 4, 3/8 from Grade 5,
  3/2 from Grade 6, 5/4 and 9/8 from Grade 7, 5/8 at Grade 8), length and rhythm (quavers
  rare before Grade 3; dotted crotchets, semiquavers and triplets from Grade 4; rests and
  breaths between phrases throughout).
- **Hands together and expression, as in the book** — hands take turns to Grade 2 and are
  mostly together from Grade 3: a melody over held notes, chords with rests, waltz and
  oom-pah basses, then broken-chord and Alberti figures (Grade 5), walking basses, the tune in
  the left hand and two voices in one hand — a held bass under off-beat chords (Grade 6). The
  right hand gains two notes to a stem from Grade 3. The chords are chosen to fit the melody,
  with I/V phrase endings and a V–I close. Pieces carry a character word, dynamics, hairpins
  or cresc./dim., slurs from Grade 1, staccato from Grade 2, articulation in both hands from
  Grade 3, accents from Grade 5, and chromatic colour that grows to Grade 8.
- **New pieces on demand** — a rule-based composer (`js/generator.js`) builds each piece from
  phrases, a recurring rhythmic motif, stepwise melody with recovered leaps, a raised leading
  note in minor keys and a proper cadence.
- **A library of existing music** (`js/library.js`), graded: traditional tunes, famous themes
  (Beethoven, Haydn), and short two-hand excerpts by Petzold, Mozart, Burgmüller, Beethoven,
  Clementi, Kuhlau, J. S. Bach and Chopin, placed at the grade whose demands they match. Each
  excerpt keeps the composer's notes and markings and was transcribed from a public-domain
  Mutopia Project edition (only files the typesetter placed in the public domain); each
  excerpt's composer, work and source edition are recorded with it in `js/library.js`.
- **The AMEB *Sight Reading* book** (`js/book/`) — all of its exercises but one (Grade 8
  no. 9, whose continuation page is missing from the scan), transcribed for personal practice.
  The book is under copyright: **keep this copy private** — do not publish the repository
  or the deployment. Where the scan cut the score off, the missing notes are inferred, and
  each such passage is noted in a comment beside the exercise.
- **Grades 1–2 follow AMEB's hands-separate reading** — hands take turns, and from Grade 2 they
  change over mid-bar without a rest.
- **Three practice steps per piece**, after the staged approach used in tutor books:
  1. **Rhythm** — tap, clap or play; only timing is judged (onset detection).
  2. **Pitch** — no beat; the cursor waits for each right note (pitch detection).
  3. **Perform** — both together, in time, once through.
- **Feedback on the score** — notes are coloured, early/late/missed/wrong notes are marked,
  and a short comment says what to look for next time.
- **Progress** — saved in the browser; a level is "secure" after three recent Perform
  attempts averaging 85%.

The staging follows the research on sight-reading (rhythm before pitch, reading in patterns,
looking ahead) and the order of tutor books such as Paul Harris's *Improve Your
Sight-Reading!*.

- **One-screen practice** — the score fills the window; levels sit in the top bar, results
  appear in a slim bar under the score so the coloured notes stay in view, and Settings
  holds the microphone choice (with a level test) and the practice options.

## Limits you should know about

- The pitch detector hears **one note at a time**, so it is used for single lines only.
  Wherever notes sound together (chords, hands together) `js/chord.js` checks **every written
  note on its own** against the spectral peaks after each attack: a note a semitone or tone
  away that was struck instead is named ("played F2, written F♯2, left hand") and that
  notehead is marked. A wrong note that lands exactly on the harmonics of another written note
  (a G4 played over a G2 bass where F♯4 is written, say) can only be reported as "not heard",
  and a note doubled at the octave by another written note cannot be checked on its own.
- Dynamics and articulation are shown in the score but not assessed.
- Play **without the sustain pedal**, with the device near the piano, in a quiet room.
- Leave "Click while playing" off unless you use headphones, or the microphone hears the click.
- Detection has been verified with synthesised piano tone (see below), not yet against a
  large set of real-piano recordings.

## Run it locally

Any static file server works, for example:

```bash
python3 -m http.server 8770
```

Then open <http://localhost:8770>. Microphone access needs `https://` or `localhost`.

## Tests

**Unit suite** — 86 tests cover the theory helpers, the generator's rules at every level
(400 pieces per level), the library and every exercise of the book (each played accurately
through the full audio round trip), pitch detection on every piano note C2–C7, onset
detection, rhythm scoring, the chord check on random chords (with a stretched, inharmonic,
out-of-tune piano), sharps and flats played as naturals in single lines, in the bass and
inside chords, the untimed Pitch step played chord by chord (including recovery from an attack the onset
detector missed), and full round trips (score →
synthesised piano audio → detectors → assessment) including deliberate wrong notes, late
notes, skipped notes, tempo changes, legato and dropped audio blocks.

- In a browser: open `/tests/`.
- On macOS, from a terminal (no Node needed):

```bash
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m tests/cli.js
```

**Browser end-to-end checks** — `/tests/e2e.html` drives the real app in a frame: it checks
that the Practice view fits one screen with nothing scrolling at five screen sizes, opens the
real microphone through `getUserMedia` (skipped if the profile has no permission), and it plays simulated performances through the live Web Audio
capture path in all three steps. It has been run in Firefox and Chromium. To run it headless
(for example in Firefox) and collect the result:

```bash
python3 tests/report_server.py 8771 /tmp/e2e-report.json
```

then open `http://localhost:8771/tests/e2e.html` in a browser profile that allows audio
without a click (Firefox: `media.autoplay.default = 0`; add `media.navigator.streams.fake =
true` and `media.navigator.permission.disabled = true` to exercise the microphone path).

**Engraving gallery** — `/tests/gallery.html` draws many scores on one page for checking the
notation by eye: `?levels=3,5,8&seeds=1,2&w=1600&z=1.6` (generated pieces) or
`?pieces=lib-kuhlau-op20-1,book-8-10` (library and book pieces). The app opens a given piece
with `?piece=book-5-3`, or a generated one with `?level=6&seed=7`.

Add `?sim=1` to the app URL to replace the microphone with a synthesised performance routed
through the same audio-capture path — useful for checking a deployment end to end.

## Layout

| Path | Purpose |
| --- | --- |
| `index.html`, `css/styles.css` | Page and styling |
| `js/theory.js` | Pitches, keys, durations, metres |
| `js/levels.js` | The graded curriculum |
| `js/generator.js` | Piece generator |
| `js/library.js` | Public-domain pieces, and the parser for the book's notation |
| `js/book/` | The AMEB *Sight Reading* book, one file per grade (private use) |
| `js/notation.js` | Engraving (VexFlow, loaded from a CDN) |
| `js/pitch.js` | **Pitch detection** (McLeod pitch method) and note segmentation |
| `js/chord.js` | **Chord-aware pitch check**: every written note of a chord judged on its own (score-informed) |
| `js/onset.js` | **Rhythm detection** (spectral-flux onsets) and rhythm scoring |
| `js/assess.js` | Turns detector output into feedback |
| `js/audio.js`, `js/capture-worklet.js` | Microphone capture, metronome, playback |
| `js/app.js`, `js/storage.js` | Interface and saved progress |
| `tests/` | Unit suite, browser end-to-end checks and piano-tone synthesiser |

## Deploying

It is a static site: on Vercel choose the "Other" framework preset with no build command and
the repository root as the output directory.

Prima Vista is an independent practice tool and is not affiliated with AMEB, ABRSM or Trinity.
