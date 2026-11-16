# Prima Vista — piano sight-reading studio

A web app that helps piano students practise sight-reading. It writes an unlimited supply of
graded pieces, listens through the microphone, and gives separate feedback on **rhythm** and
**pitch**.

No build step, no server code: plain HTML, CSS and ES modules. Audio is analysed in the
browser and never leaves the device.

## What it does

- **Nine levels** — Foundation, then Grades 1–8. Each level's keys, time signatures, length,
  hand position and rhythmic vocabulary follow the cumulative sight-reading parameters ABRSM
  publishes, mapped to the AMEB grade of the same number (AMEB sets its tests "within the
  limits of the technical standard of the grade" and has no test at Preliminary).
- **Hands together and expression, as in AMEB-style material** — from Grade 3 some phrases,
  and from Grade 4 most of the piece, put a melody over an accompaniment in the other hand
  (held notes and dyads, waltz and oom-pah basses; broken-chord and Alberti figures from
  Grade 5; walking basses and the tune in the left hand from Grade 6). The chords are chosen
  to fit the melody, with I/V phrase endings and a V–I close. Pieces carry a character word,
  dynamics, hairpins, slurs, staccato, and from Grade 5 accents.
- **New pieces on demand** — a rule-based composer (`js/generator.js`) builds each piece from
  phrases, a recurring rhythmic motif, stepwise melody with recovered leaps, a raised leading
  note in minor keys and a proper cadence.
- **A library of existing music** (`js/library.js`), graded: traditional tunes, famous themes
  (Beethoven, Haydn), and short two-hand excerpts by Petzold, Mozart, Burgmüller, Beethoven,
  Clementi, Kuhlau, J. S. Bach and Chopin, placed at the grade whose demands they match. Each
  excerpt keeps the composer's notes and markings and was transcribed from a public-domain
  Mutopia Project edition (only files the typesetter placed in the public domain); credits,
  with links, are listed on the Method page. Copyright exam books are not reproduced.
- **Grades 1–2 follow AMEB's hands-separate reading** — hands take turns, and from Grade 2 they
  change over mid-bar without a rest; dynamics from Foundation, slurs and staccato from Grade 2.
- **Three practice steps per piece**, after the staged approach used in tutor books:
  1. **Rhythm** — tap, clap or play; only timing is judged (onset detection).
  2. **Pitch** — no beat; the cursor waits for each right note (pitch detection).
  3. **Perform** — both together, in time, once through.
- **Feedback on the score** — notes are coloured, early/late/missed/wrong notes are marked,
  and a short comment says what to look for next time.
- **Progress** — saved in the browser; a level is "secure" after three recent Perform
  attempts averaging 85%.

The research and teaching sources behind these choices are listed on the app's **Method** page.

## Limits you should know about

- Pitch detection hears **one note at a time**. For hands-together pieces (`js/chord.js`) each
  attack is instead checked against the score: the written melody note (or the bass, where
  only the accompaniment moves) must explain the new sound better than its neighbours. The
  other notes of a chord are not marked individually, and an octave-below slip passes.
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

**Unit suite** — 76 tests cover the theory helpers, the generator's rules at every level
(400 pieces per level), the library, pitch detection on every piano note C2–C7, onset
detection, rhythm scoring, and full round trips (score → synthesised piano audio → detectors
→ assessment) including deliberate wrong notes, late notes, skipped notes, tempo changes,
legato and dropped audio blocks.

- In a browser: open `/tests/`.
- On macOS, from a terminal (no Node needed):

```bash
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m tests/cli.js
```

**Browser end-to-end checks** — `/tests/e2e.html` drives the real app in a frame: it checks
that the Practice view fits one screen with nothing scrolling at five screen sizes, that the
scan answers stay hidden, and it plays simulated performances through the live Web Audio
capture path in all three steps. It has been run in Firefox and Chromium. To run it headless
(for example in Firefox) and collect the result:

```bash
python3 tests/report_server.py 8771 /tmp/e2e-report.json
```

then open `http://localhost:8771/tests/e2e.html` in a browser profile that allows audio
without a click (Firefox: `media.autoplay.default = 0`).

**Engraving gallery** — `/tests/gallery.html` draws many scores on one page for checking the
notation by eye: `?levels=3,5,8&seeds=1,2&w=1600&z=1.6` (generated pieces) or
`?pieces=lib-kuhlau-op20-1,lib-chopin-prelude-4` (library pieces).

Add `?sim=1` to the app URL to replace the microphone with a synthesised performance routed
through the same audio-capture path — useful for checking a deployment end to end.

## Layout

| Path | Purpose |
| --- | --- |
| `index.html`, `css/styles.css` | Page and styling |
| `js/theory.js` | Pitches, keys, durations, metres |
| `js/levels.js` | The graded curriculum |
| `js/generator.js` | Piece generator |
| `js/library.js` | Public-domain melodies |
| `js/notation.js` | Engraving (VexFlow, loaded from a CDN) |
| `js/pitch.js` | **Pitch detection** (McLeod pitch method) and note segmentation |
| `js/chord.js` | **Chord-aware pitch check** for hands-together pieces (score-informed) |
| `js/onset.js` | **Rhythm detection** (spectral-flux onsets) and rhythm scoring |
| `js/assess.js` | Turns detector output into feedback |
| `js/audio.js`, `js/capture-worklet.js` | Microphone capture, metronome, playback |
| `js/app.js`, `js/storage.js` | Interface and saved progress |
| `tests/` | Unit suite, browser end-to-end checks and piano-tone synthesiser |

## Deploying

It is a static site: on Vercel choose the "Other" framework preset with no build command and
the repository root as the output directory.

Prima Vista is an independent practice tool and is not affiliated with AMEB, ABRSM or Trinity.
