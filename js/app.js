// Prima Vista - application controller.

import { LEVELS, levelById } from './levels.js';
import { generateScore, flattenScore } from './generator.js';
import { LIBRARY, BOOK, ALL_PIECES } from './library.js';
import { keyInfo, meterInfo, midiName, pitchLabel, LETTERS } from './theory.js';
import { renderScore } from './notation.js';
import { AudioEngine } from './audio.js';
import { PitchStream, NoteSegmenter, isVoiced } from './pitch.js';
import { OnsetDetector } from './onset.js';
import { SpectrumStream, estimateTuning } from './chord.js';
import { PitchFollower, ChordFollower, assessPerformance, assessRhythm, expectedNotes, buildFeedback, usesChordCheck } from './assess.js';
import { store, levelStats, overall } from './storage.js';

const $ = (id) => document.getElementById(id);
const engine = new AudioEngine();
const params = new URLSearchParams(location.search);

const state = {
  levelId: 1,
  mode: 'rhythm',
  score: null,
  tempo: 66,
  handle: null, // notation handle
  run: null, // active attempt
  result: null, // { kind, paint() }
  stepsDone: {},
  prepDone: {},
  opts: { prep: false, click: false, ahead: false, tap: false },
  sim: params.has('sim') ? {} : null, // simulated performance instead of the microphone (self-test)
  listening: false,
};

const HOW = {
  rhythm: ['Step 1 · Rhythm', 'After the count-in, <strong>tap, clap or play the rhythm</strong> — any notes will do. Only your timing is judged, against your own steady pulse, so keep going whatever happens.'],
  pitch: ['Step 2 · Pitch', 'No beat this time. <strong>Play each note in order</strong>; the highlighted note waits for you. A note found first time turns green. Take as long as you need.'],
  perform: ['Step 3 · Perform', 'After the count-in, <strong>play the piece once through, in time</strong>. Pitch and rhythm are both judged. Do not stop to correct — that is the exam habit to build.'],
};

// ------------------------------------------------------------------ helpers

function toast(text, ms = 4200) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

function setStatus(text, bad = false) {
  const el = $('status');
  el.textContent = text || '';
  el.classList.toggle('is-bad', !!bad);
}

function pct(x) {
  return Math.round(x * 100);
}

// The note value the metronome mark counts, drawn as a small picture (text note symbols
// come out at unpredictable sizes from one browser's fallback font to the next).
function noteGlyph(meter) {
  const flag = meter.tempoUnit === 24 ? '<path d="M9.4 1.2c.4 3.2 4.2 3.6 3.6 8.2 -.6-2.6-2.2-3.4-3.6-3.8z"/>' : '';
  const dot = meter.tempoUnit === 72 ? '<circle cx="13.2" cy="15.6" r="1.5"/>' : '';
  // a minim (cut time) has an open head
  const head = meter.tempoUnit === 96
    ? '<ellipse cx="5.6" cy="15.6" rx="4.2" ry="3" transform="rotate(-22 5.6 15.6)" fill="none" stroke="currentColor" stroke-width="1.4"/>'
    : '<ellipse cx="5.6" cy="15.6" rx="4.2" ry="3" transform="rotate(-22 5.6 15.6)"/>';
  return `<svg class="note-glyph" viewBox="0 0 16 20" aria-hidden="true">${head}<rect x="8.6" y="1.2" width="1.2" height="14.2"/>${flag}${dot}</svg>`;
}

function preferFlats() {
  return keyInfo(state.score.key).prefersFlats;
}

// ------------------------------------------------------------------ piece + score

function describeSignature(key) {
  if (key.fifths === 0) return 'no sharps or flats';
  const sharps = ['F♯', 'C♯', 'G♯', 'D♯', 'A♯', 'E♯'];
  const flats = ['B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'C♭'];
  return (key.fifths > 0 ? sharps.slice(0, key.fifths) : flats.slice(0, -key.fifths)).join(' ');
}

const COUNTING = {
  '2/4': 'count 1 2', '3/4': 'count 1 2 3', '4/4': 'count 1 2 3 4', '5/4': 'count 1 2 3 · 1 2',
  '2/2': 'cut time: two minim beats, 1 and 2 and', '3/2': 'three minim beats: 1 and 2 and 3 and', '3/8': 'one beat in a bar: 1-and-a', '6/8': 'two beats: 1-and-a 2-and-a', '9/8': 'three beats: 1-and-a 2-and-a 3-and-a',
  '12/8': 'four beats of three quavers', '5/8': 'quavers grouped 3 + 2', '7/8': 'quavers grouped 2 + 2 + 3',
};

// both hands sounding together (a mid-bar change of hands is still one line)
const DYNAMIC_WORDS = { pp: 'very soft', p: 'soft', mp: 'moderately soft', mf: 'moderately loud', f: 'loud', ff: 'very loud' };

// The scan checklist asks questions; each answer stays hidden until the student asks for it.
function buildScan(score) {
  const key = keyInfo(score.key);
  const meter = meterInfo(score.time);
  const { notes: all } = flattenScore(score);
  const notes = all.filter((n) => n.melodic);
  const events = score.measures.flatMap((m) => m.events);
  const accEvents = score.measures.flatMap((m) => (m.acc ? m.acc.events : []));
  const items = [];
  items.push(['What key is it in? Which notes does the key signature change?', `<strong>${key.label}</strong> — ${describeSignature(key)}${key.mode === 'minor' ? '; expect a raised 7th' : ''}.`]);
  items.push(['What is the time signature? How will you count it?', `<strong>${meter.key}</strong> — ${COUNTING[meter.key]}${score.pickupTicks ? '. It starts on an upbeat' : ''}.`]);

  const hands = [];
  const sounding = [];
  for (const m of score.measures) {
    for (const e of m.events) if (!e.rest) sounding.push({ hand: m.hand, midi: e.midi, pitch: e.pitch });
    for (const e of m.acc ? m.acc.events : []) if (!e.rest) e.chord.forEach((p, i) => sounding.push({ hand: m.acc.hand, midi: e.midis[i], pitch: p }));
  }
  for (const hand of ['R', 'L']) {
    const mine = sounding.filter((n) => n.hand === hand);
    if (!mine.length) continue;
    const lo = mine.reduce((a, b) => (b.midi < a.midi ? b : a));
    const hi = mine.reduce((a, b) => (b.midi > a.midi ? b : a));
    const name = hand === 'R' ? 'Right hand' : 'Left hand';
    if (score.handPosition) {
      hands.push(`${name}: ${hand === 'R' ? 'thumb' : 'little finger'} on ${pitchLabel(score.handPosition[hand])}`);
    } else {
      hands.push(`${name}: ${pitchLabel(lo.pitch)} to ${pitchLabel(hi.pitch)}`);
    }
  }
  const first = notes[0];
  const barNo = (mi) => mi + (score.pickupTicks ? 0 : 1);
  const together = score.measures.map((m, i) => (m.acc && !m.acc.handover ? barNo(i) : null)).filter((x) => x !== null);
  let togetherText = '';
  if (together.length) {
    const throughout = together.length === score.measures.filter((m) => !m.pickup).length;
    const runs = [];
    for (const b of together) {
      const r = runs[runs.length - 1];
      if (r && b === r[1] + 1) r[1] = b;
      else runs.push([b, b]);
    }
    const lhMelody = score.measures.some((m) => m.acc && !m.acc.handover && m.acc.hand === 'R');
    togetherText = ` ${throughout ? 'Both hands play throughout' : `Both hands play in bars ${runs.map(([a, z]) => (a === z ? a : `${a}–${z}`)).join(', ')}`}${lhMelody ? '; in places the tune moves to the left hand under right-hand chords' : ''}.`;
  }
  items.push(['Which hand starts, and on which note? Where does each hand sit?', `The <strong>${first.hand === 'R' ? 'right' : 'left'} hand</strong> starts on ${pitchLabel(first.pitch)}. ${hands.join('; ')}.${togetherText}`]);

  const watch = [];
  const accidentals = events.filter((e) => !e.rest && e.pitch.a !== key.sig[e.pitch.l]).length + accEvents.filter((e) => !e.rest && e.chord.some((p) => p.a !== key.sig[p.l])).length;
  if (accidentals) watch.push(`${accidentals} accidental${accidentals > 1 ? 's' : ''}`);
  if (events.some((e) => e.tie)) watch.push('ties');
  if (events.some((e) => e.ticks === 72 || e.ticks === 36) && !meter.compound) watch.push('dotted rhythms');
  if (events.some((e) => e.rest)) watch.push('rests');
  if (events.some((e) => e.ticks === 12)) watch.push('semiquavers');
  if (events.some((e) => e.tuplet)) watch.push('triplets');
  let leaps = 0;
  for (let i = 1; i < notes.length; i++) if (notes[i].hand === notes[i - 1].hand && Math.abs(notes[i].midi - notes[i - 1].midi) >= 5) leaps++;
  if (leaps) watch.push(`${leaps} leap${leaps > 1 ? 's' : ''} of a fourth or more`);
  const shapeAnswer = watch.length ? `Watch for ${watch.join(', ')}.` : 'Nothing unusual — steps, small skips and repeated notes.';

  const ex = score.expression;
  if (ex && (ex.character || ex.dynamics.length > 1 || ex.hairpins.length || ex.slurs.length || ex.artics.length)) {
    const parts = [];
    if (ex.character) parts.push(`<strong>${ex.character}</strong>`);
    const marks = ex.dynamics.map((d) => d.mark);
    if (marks.length) parts.push(`starts <em>${marks[0]}</em> (${DYNAMIC_WORDS[marks[0]]})${marks.length > 1 ? `, then ${marks.slice(1).map((m) => `<em>${m}</em>`).join(', ')}` : ''}`);
    const cresc = ex.hairpins.filter((h) => h.type === 'cresc').length;
    const dim = ex.hairpins.length - cresc;
    if (cresc || dim) parts.push([cresc ? `${cresc} crescendo${cresc > 1 ? 's' : ''}` : '', dim ? `${dim} diminuendo${dim > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and '));
    const kinds = new Set(ex.artics.map((a) => a.type));
    const art = [ex.slurs.length ? 'slurs' : '', kinds.has('a.') ? 'staccato' : '', kinds.has('a>') ? 'accents' : '', kinds.has('a-') ? 'tenuto' : ''].filter(Boolean);
    if (art.length) parts.push(art.join(', '));
    items.push(['Trace the shape, then read the markings. What must you watch for?', `${shapeAnswer} Markings: ${parts.join('; ')}.`]);
  } else {
    items.push(['Trace the shape: steps, skips, repeats. What else must you watch for?', shapeAnswer]);
  }

  let busiest = 0;
  const busy = (m) => m.events.length + (m.acc ? m.acc.events.length : 0);
  score.measures.forEach((m, i) => {
    if (busy(m) > busy(score.measures[busiest])) busiest = i;
  });
  items.push(['Which bar looks hardest? Hear its rhythm in your head and choose a tempo you can keep.', `Bar ${Math.max(1, barNo(busiest))} is the busiest.`]);
  $('scanList').innerHTML = items.map(([q, a]) => `<li><span class="q">${q}</span><button class="reveal" type="button" aria-expanded="false">Check</button><span class="a" hidden>${a}</span></li>`).join('');
}

// Draw the piece to fit the stage. Only if it cannot fit at a readable size does the stage
// (never the page) scroll; a second pass then leaves room for the scrollbar.
function drawScore() {
  if (!state.score) return;
  const pane = $('stageScroll');
  const availWidth = pane.clientWidth - 18;
  const availHeight = pane.clientHeight - 10;
  if (availWidth < 50 || availHeight < 50) return;
  const opts = { tempo: state.tempo, availWidth, availHeight, minZoom: availWidth >= 700 ? 0.62 : 0.7 };
  state.handle = renderScore($('score'), state.score, opts);
  if (state.handle && !state.handle.fits) state.handle = renderScore($('score'), state.score, { ...opts, availWidth: availWidth - 14 });
  pane.scrollTop = 0;
  state.followed = -1;
  if (state.result && state.handle) state.result.paint();
}

// Keep the system being played in view when a long piece scrolls inside the stage.
function follow(measureIndex) {
  const h = state.handle;
  if (!h || h.fits) return;
  const sys = h.systemIndex(measureIndex);
  if (sys === state.followed) return;
  state.followed = sys;
  $('stageScroll').scrollTo({ top: h.systemTop(measureIndex) });
}

function openSheet(open) {
  $('sideCol').classList.toggle('is-open', open);
}

function setPiece(score) {
  cancelRun();
  stopListening();
  state.score = score;
  state.tempo = score.tempo;
  // a library or book piece from another grade moves the level rail (and New piece) with it
  if (score.levelId !== undefined && score.levelId !== state.levelId && LEVELS[score.levelId]) {
    state.levelId = score.levelId;
    store.saveSettings({ levelId: score.levelId });
    renderLevels();
  }
  state.result = null;
  $('resultPanel').hidden = true;
  const meter = meterInfo(score.time);
  $('pieceTitle').textContent = score.title;
  const bars = score.measures.filter((m) => !m.pickup).length;
  // (the key and time signature are for the student to read from the score, so are not named here)
  const excerpt = score.credit && score.credit.excerpt;
  $('pieceMeta').textContent = `${score.subtitle ? `${score.subtitle} · ` : ''}${levelById(score.levelId).name} · ${excerpt || `${bars} bars`}`;
  openSheet(false);
  $('tempoGlyph').innerHTML = noteGlyph(meter);
  $('tempoVal').textContent = state.tempo;
  buildScan(score);
  drawScore();
  updateSteps();
  setStatus('');
  renderBeats();
}

function newPiece() {
  setPiece(generateScore(state.levelId));
}

// ------------------------------------------------------------------ level rail, steps, options

function renderLevels() {
  const attempts = store.attempts;
  $('levelRail').innerHTML = LEVELS.map((l) => {
    const secure = levelStats(attempts, l.id).secure;
    return `<button class="level-chip${l.id === state.levelId ? ' is-active' : ''}${secure ? ' is-secure' : ''}" role="tab" aria-selected="${l.id === state.levelId}" data-level="${l.id}">${l.name}<span class="tick" aria-label="secure">✓</span></button>`;
  }).join('');
  const level = levelById(state.levelId);
  $('levelNote').innerHTML = `<strong>${level.name}.</strong> ${level.summary}`;
}

function setLevel(id) {
  state.levelId = id;
  store.saveSettings({ levelId: id });
  renderLevels();
  newPiece();
}

function updateSteps() {
  const done = (state.score && state.stepsDone[state.score.id]) || {};
  document.querySelectorAll('.step').forEach((el) => {
    const mode = el.dataset.mode;
    el.classList.toggle('is-active', mode === state.mode);
    el.classList.toggle('is-done', !!done[mode]);
    el.setAttribute('aria-selected', mode === state.mode);
  });
  $('howTitle').textContent = HOW[state.mode][0];
  $('howText').innerHTML = HOW[state.mode][1];
  $('tempoBox').classList.toggle('is-off', state.mode === 'pitch');
  $('heardBox').classList.toggle('is-off', state.mode === 'rhythm');
  $('tapBtn').hidden = !(state.mode === 'rhythm' && state.opts.tap);
  $('beats').style.visibility = state.mode === 'pitch' ? 'hidden' : 'visible';
}

function setMode(mode) {
  if (state.run) cancelRun();
  state.mode = mode;
  store.saveSettings({ mode });
  if (state.result && state.result.kind !== mode) {
    state.result = null;
    $('resultPanel').hidden = true;
    if (state.handle) state.handle.clear();
  }
  updateSteps();
  setStatus('');
}

function renderBeats() {
  if (!state.score) return;
  const meter = meterInfo(state.score.time);
  $('beats').innerHTML = meter.beats.map((_, i) => `<span class="beat${i === 0 ? ' is-first' : ''}"></span>`).join('');
}

// ------------------------------------------------------------------ microphone

function updateMicChip(error) {
  const chip = $('micBtn');
  chip.classList.toggle('is-on', engine.micOn);
  chip.classList.toggle('is-error', !!error);
  $('micLabel').textContent = error ? 'Microphone blocked' : engine.micOn ? 'Microphone on' : 'Enable microphone';
}

async function ensureMic() {
  if (state.sim || engine.micOn) return true;
  try {
    setStatus('Waiting for microphone permission…');
    await engine.enableMic();
    updateMicChip();
    setStatus('');
    return true;
  } catch (e) {
    updateMicChip(true);
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    setStatus(denied
      ? 'The microphone is blocked. Allow it in your browser’s site settings, then press Start again — or switch on “Tap the rhythm” for the Rhythm step.'
      : `No microphone could be opened (${e && e.message ? e.message : 'unknown error'}).`, true);
    return false;
  }
}

function levelFromSamples(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const db = 10 * Math.log10(sum / samples.length + 1e-12);
  return Math.max(0, Math.min(1, (db + 62) / 56));
}

// ------------------------------------------------------------------ overlay

function showOverlay(kicker, big) {
  $('overlay').hidden = false;
  $('overlayKicker').textContent = kicker || '';
  $('overlayBig').textContent = big || '';
}

function hideOverlay() {
  $('overlay').hidden = true;
}

// ------------------------------------------------------------------ run control

function setRunning(on) {
  const btn = $('startBtn');
  btn.textContent = on ? 'Stop' : 'Start';
  btn.classList.toggle('is-stop', on);
  $('newBtn').disabled = on;
  $('libraryBtn').disabled = on;
  $('optionsBtn').disabled = on;
  $('listenBtn').disabled = on;
}

function cancelRun() {
  const run = state.run;
  if (!run) return;
  state.run = null;
  run.cancelled = true;
  if (run.unsub) run.unsub();
  if (run.raf) cancelAnimationFrame(run.raf);
  if (run.timer) clearTimeout(run.timer);
  if (run.interval) clearInterval(run.interval);
  engine.stopAll();
  hideOverlay();
  setRunning(false);
  $('meterFill').style.width = '0%';
  $('heardNote').textContent = '—';
  document.querySelectorAll('.beat').forEach((b) => b.classList.remove('is-on'));
  if (state.handle) {
    state.handle.setBar(null);
    state.handle.setCurrent(null);
    if (!state.result) state.handle.clear();
  }
}

async function start() {
  if (state.run) {
    const run = state.run;
    if (run.kind === 'pitch' && run.finish) run.finish(); // Stop in the Pitch step still gives a result
    else {
      cancelRun();
      setStatus('Stopped.');
    }
    return;
  }
  stopListening();
  state.result = null;
  $('resultPanel').hidden = true;
  if (state.handle) state.handle.clear();
  if (state.mode === 'pitch') await startPitch();
  else await startTimed(state.mode);
}

function simulatedNotes(exp) {
  const sim = state.sim || {};
  const ratio = sim.ratio || 1;
  const out = [];
  exp.notes.forEach((n, i) => {
    if (sim.skip && sim.skip.includes(i)) return;
    const shift = (sim.shift && sim.shift[i]) || 0;
    const next = exp.notes[i + 1];
    const gap = next ? next.start - n.start : n.dur;
    const midi = sim.wrong && sim.wrong[i] !== undefined ? sim.wrong[i] : n.midi;
    // sim.swap { 'moment:writtenMidi': midi } changes any written note (an inner chord note ...)
    const swapped = (m) => (sim.swap && sim.swap[`${i}:${m}`] !== undefined ? sim.swap[`${i}:${m}`] : m);
    // the melody note is released before the next one; accompanying notes are held
    const parts = (n.parts || [n]).map((p) => (p.midi === n.midi ? { midi: swapped(midi), dur: Math.min(p.dur, gap) * ratio } : { midi: swapped(p.midi), dur: p.dur * ratio }));
    out.push({ midi, start: n.start * ratio + shift, dur: Math.min(n.dur, gap) * ratio, parts });
  });
  return out;
}

async function previewCountdown(run, seconds) {
  return new Promise((resolve) => {
    let left = seconds;
    showOverlay('Look through', String(left));
    setStatus('Preview: find the key, the time, the patterns and the hardest bar. Press Start again to skip.');
    run.skipPrep = () => {
      clearInterval(run.interval);
      run.interval = null;
      resolve();
    };
    run.interval = setInterval(() => {
      left--;
      if (left <= 0 || run.cancelled) {
        clearInterval(run.interval);
        run.interval = null;
        resolve();
      } else {
        $('overlayBig').textContent = String(left);
      }
    }, 1000);
  });
}

// ------------------------------------------------------------------ Rhythm + Perform (timed)

async function startTimed(kind) {
  const score = state.score;
  const useTap = kind === 'rhythm' && state.opts.tap && !state.sim;
  try {
    await engine.ensure();
  } catch (e) {
    setStatus(e.message, true);
    return;
  }
  if (!useTap && !(await ensureMic())) return;

  engine.master.gain.value = state.sim && state.sim.silent ? 0 : 0.9;
  const run = { kind, cancelled: false, onsets: [], frames: [], tap: useTap };
  state.run = run;
  setRunning(true);

  if (state.opts.prep && !state.prepDone[score.id] && !state.sim) {
    await previewCountdown(run, 30);
    if (run.cancelled) return;
    state.prepDone[score.id] = true;
  }
  run.skipPrep = null;

  const exp = expectedNotes(score, state.tempo);
  const meter = exp.meter;
  const barSec = meter.barTicks * exp.secondsPerTick;
  const countBars = barSec < 1.8 ? 2 : 1;
  const t0 = engine.now() + 0.4;
  const zero = t0 + (countBars + (score.pickupTicks ? 1 : 0)) * barSec; // first full barline
  const firstNote = zero + exp.notes[0].start;
  const endTime = zero + exp.totalSec + Math.min(1.2, exp.beatSec);
  const listenFrom = firstNote - Math.min(0.25, 0.3 * exp.beatSec);
  run.zero = zero;
  run.exp = exp;

  // beat schedule (count-in always clicks; afterwards only if the option is on)
  const beats = [];
  for (let bar = 0, t = t0; t < endTime - 0.05; bar++, t += barSec) {
    meter.beatStarts.forEach((ticks, b) => {
      const time = t + ticks * exp.secondsPerTick;
      if (time < endTime - 0.05) beats.push({ time, b, countIn: time < firstNote - 0.02 });
    });
  }
  for (const beat of beats) if (beat.countIn || state.opts.click) engine.click(beat.time, beat.b === 0);

  // analysis: the two detectors are fed the same audio but work independently
  const sr = engine.sampleRate;
  const onset = new OnsetDetector(sr);
  const pitch = kind === 'perform' ? new PitchStream(sr) : null;
  // where notes sound together, pitch is judged note by note by the chord-aware check (chord.js)
  const spec = kind === 'perform' && usesChordCheck(exp.notes) ? new SpectrumStream(sr) : null;
  run.spectra = spec ? [] : null;
  if (!useTap) {
    await engine.ensureCapture();
    run.unsub = engine.onAudio((samples, start) => {
      $('meterFill').style.width = `${pct(levelFromSamples(samples))}%`;
      for (const o of onset.push(samples, start)) if (o.t >= listenFrom) run.onsets.push(o.t);
      if (pitch) {
        for (const f of pitch.push(samples, start)) {
          run.frames.push(f);
          if (f.t >= listenFrom) $('heardNote').textContent = isVoiced(f) ? midiName(f.note, preferFlats()) : '—';
        }
      }
      if (spec) for (const f of spec.push(samples, start)) if (f.end >= listenFrom - 0.3) run.spectra.push(f);
    });
  }
  run.tapNow = () => {
    const t = engine.now();
    if (t >= listenFrom) run.onsets.push(t);
  };

  if (state.sim) await engine.playNotes(simulatedNotes(exp), zero, { intoCapture: true, audible: !state.sim.silent });

  setStatus(useTap ? 'Tap the space bar (or the Tap button) in rhythm after the count-in.' : kind === 'rhythm' ? 'Clap, tap or play the rhythm after the count-in.' : 'Play after the count-in. Keep going!');
  showOverlay('Count-in', '');

  let lastBeat = -1;
  let lastBar = -1;
  const dots = Array.from(document.querySelectorAll('.beat'));
  const barStarts = exp.barStarts;
  const tick = () => {
    if (run.cancelled) return;
    const now = engine.now();
    // beat lights + count-in numbers
    let bi = -1;
    for (let i = 0; i < beats.length && beats[i].time <= now + 0.01; i++) bi = i;
    if (bi !== lastBeat && bi >= 0) {
      lastBeat = bi;
      dots.forEach((d, i) => d.classList.toggle('is-on', i === beats[bi].b));
      setTimeout(() => dots.forEach((d) => d.classList.remove('is-on')), 110);
      if (beats[bi].countIn) {
        showOverlay('Count-in', String(beats[bi].b + 1));
      }
    }
    if (now >= firstNote - 0.03 && $('overlayKicker').textContent === 'Count-in') showOverlay('', useTap ? 'Tap' : 'Listening');
    // current bar
    const t = now - zero;
    let mi = -1;
    for (let i = 0; i < barStarts.length && barStarts[i] <= t + 0.02; i++) mi = i;
    if (now >= firstNote - 0.03 && mi !== lastBar && mi >= 0) {
      if (state.opts.ahead && lastBar >= 0) state.handle.fadeMeasure(lastBar, false);
      lastBar = mi;
      state.handle.setBar(mi);
      follow(mi);
      if (state.opts.ahead && mi < barStarts.length - 1) state.handle.fadeMeasure(mi, true);
    }
    if (now >= endTime) {
      finish();
      return;
    }
    run.raf = requestAnimationFrame(tick);
  };

  const finish = () => {
    if (run.cancelled) return;
    const onsets = run.onsets.slice();
    const frames = run.frames;
    cancelRun();
    if (state.opts.ahead) state.score.measures.forEach((_, i) => state.handle.fadeMeasure(i, false));
    let result;
    if (kind === 'rhythm') {
      result = assessRhythm(exp.notes.map((n) => n.start), onsets.map((t) => t - zero), { beatSec: exp.beatSec, anchor: exp.notes[0].start });
    } else {
      result = assessPerformance(exp.notes, onsets, frames, { beatSec: exp.beatSec, anchor: zero, spectra: run.spectra });
    }
    showResult(kind, exp, result);
  };
  run.finish = finish;
  run.raf = requestAnimationFrame(tick);
  // rAF pauses in background tabs; make sure the attempt still ends
  run.timer = setTimeout(() => finish(), Math.max(0, (endTime - engine.now()) * 1000 + 400));
}

// ------------------------------------------------------------------ Pitch (untimed)

async function startPitch() {
  const score = state.score;
  try {
    await engine.ensure();
  } catch (e) {
    setStatus(e.message, true);
    return;
  }
  if (!(await ensureMic())) return;
  const exp = expectedNotes(score, state.tempo);
  engine.master.gain.value = state.sim && state.sim.silent ? 0 : 0.9;
  const run = { kind: 'pitch', cancelled: false };
  state.run = run;
  setRunning(true);
  await engine.ensureCapture();

  const pitch = new PitchStream(engine.sampleRate);
  const seg = new NoteSegmenter();
  // notes together: onsets + the chord-aware check instead of following a single pitch
  const both = usesChordCheck(exp.notes);
  const follower = both ? new ChordFollower(exp.notes) : new PitchFollower(exp.notes);
  const onset = both ? new OnsetDetector(engine.sampleRate) : null;
  const spec = both ? new SpectrumStream(engine.sampleRate) : null;
  const spectra = [];
  const queue = [];
  const handle = state.handle;
  handle.setCurrent(exp.notes[0].refs);
  showOverlay('', 'Listening');
  setStatus('Play the highlighted note. It moves on when it hears the right pitch.');

  const finish = () => {
    if (run.cancelled) return;
    cancelRun();
    showResult('pitch', exp, follower.summary());
  };
  run.finish = finish;

  const written = (index, midi) => {
    const part = exp.notes[index].parts.find((p) => p.midi === midi);
    return part && part.pitch ? pitchLabel(part.pitch) : midiName(midi, preferFlats());
  };
  const react = (res) => {
    if (!res) return;
    if (res.type === 'correct') {
      handle.setState(exp.notes[res.index].refs, res.firstTry ? 'n-ok' : 'n-warn');
      setStatus(res.firstTry ? '' : 'Found it — keep going.');
    } else if (res.type === 'resync') {
      for (let m = res.from; m < res.from + res.skipped; m++) handle.setState(exp.notes[m].refs, 'n-bad');
      handle.setState(exp.notes[res.index - 1].refs, 'n-ok');
      handle.setState(exp.notes[res.index].refs, 'n-ok');
      setStatus('Carrying on from where you are.');
    } else if (res.type === 'wrong') {
      const w = res.written !== undefined ? res.written : exp.notes[res.index].midi;
      setStatus(`Heard ${midiName(res.midi, preferFlats())}, not ${written(res.index, w)} — look again at the highlighted note${exp.notes[res.index].midis.length > 1 ? 's' : ''}.`, true);
    } else if (res.type === 'partial') {
      setStatus(`Not every note was heard — play ${res.missing.length > 1 ? 'all the highlighted notes' : `the ${written(res.index, res.missing[0])} too`}.`);
      return;
    }
    if (follower.done) {
      handle.setCurrent(null);
      run.timer = setTimeout(finish, 500);
    } else {
      handle.setCurrent(exp.notes[follower.index].refs);
      follow(exp.notes[follower.index].measure);
    }
  };

  run.unsub = engine.onAudio((samples, start) => {
    $('meterFill').style.width = `${pct(levelFromSamples(samples))}%`;
    for (const f of pitch.push(samples, start)) {
      $('heardNote').textContent = isVoiced(f) ? midiName(f.note, preferFlats()) : '—';
      if (!both) for (const ev of seg.push(f)) react(follower.onEvent(ev));
    }
    if (!both) return;
    for (const o of onset.push(samples, start)) queue.push(o.t);
    for (const f of spec.push(samples, start)) spectra.push(f);
    if (!spectra.length) return;
    const last = spectra[spectra.length - 1].end;
    while (spectra.length && spectra[0].end < last - 3) spectra.shift();
    // judge each attack once enough sound after it has been analysed
    while (queue.length && !follower.done) {
      if (last < queue[0] + follower.settle(spectra)) break;
      const t = queue.shift();
      react(follower.onAttack(spectra, t, queue.length ? queue[0] : Infinity, estimateTuning(spectra)));
    }
  });

  if (state.sim) {
    // a steady simulated read-through, one note every 0.6 s
    const notes = simulatedNotes(exp).map((n, i) => ({ ...n, start: i * 0.6, dur: 0.5, parts: n.parts.map((p) => ({ ...p, dur: 0.5 })) }));
    await engine.playNotes(notes, engine.now() + 0.3, { intoCapture: true, audible: !state.sim.silent });
  }
}

// ------------------------------------------------------------------ results

function ring(label, value) {
  const c = 2 * Math.PI * 46;
  const cls = value >= 0.85 ? 'good' : value >= 0.6 ? 'mid' : 'low';
  return `<div class="ring ${cls}"><svg viewBox="0 0 112 112" aria-hidden="true"><circle class="track" cx="56" cy="56" r="46"/><circle class="fill" cx="56" cy="56" r="46" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - value)).toFixed(1)}"/></svg><div class="ring-num">${pct(value)}<small>%</small></div><div class="ring-label">${label}</div></div>`;
}

function stat(label, n, cls = '') {
  return n ? `<li class="${cls}"><strong>${n}</strong> ${label}</li>` : '';
}

function showResult(kind, exp, result) {
  const score = state.score;
  const notes = exp.notes;
  const handle = () => state.handle;
  let rings = '';
  let stats = '';
  let headline;
  let saved;

  if (kind === 'rhythm') {
    const c = result.counts;
    rings = ring('Rhythm', result.score);
    stats = stat('on time', c.ok, 'ok') + stat('early', c.early, 'warn') + stat('late', c.late - c.hesitations, 'warn') + stat(c.hesitations === 1 ? 'hesitation' : 'hesitations', c.hesitations, 'warn') + stat('missed', c.missed, 'bad') + stat('extra', c.extra, '');
    const hit = c.ok + c.early + c.late;
    if (hit >= 2) stats += `<li>Your tempo: <strong>${noteGlyph(meterInfo(score.time))} = ${Math.round(state.tempo / result.ratio)}</strong></li>`;
    headline = 'Rhythm result';
    saved = result.score;
  } else if (kind === 'pitch') {
    rings = ring('Pitch', result.score);
    stats = stat('first time', result.correct, 'ok') + stat('found after a slip', result.corrected, 'warn') + stat('skipped', result.skipped, 'bad') + stat('not reached', result.unplayed, '');
    headline = 'Pitch result';
    saved = result.score;
  } else {
    const c = result.counts;
    rings = ring('Pitch', result.pitchScore) + ring('Rhythm', result.rhythmScore);
    stats = stat('right notes', c.pitchCorrect, 'ok') + stat('wrong notes', c.pitchWrong, 'bad') + stat('not heard', c.pitchUnclear, '') + stat('on time', c.ok, 'ok') + stat('early', c.early, 'warn') + stat('late', c.late - c.hesitations, 'warn') + stat(c.hesitations === 1 ? 'hesitation' : 'hesitations', c.hesitations, 'warn') + stat('missed', c.missed, 'bad');
    const hit = c.ok + c.early + c.late;
    if (hit >= 2) stats += `<li>Your tempo: <strong>${noteGlyph(meterInfo(score.time))} = ${Math.round(state.tempo / result.rhythm.ratio)}</strong></li>`;
    headline = 'Performance result';
    saved = result.score;
  }

  const paint = () => {
    const h = handle();
    if (!h) return;
    h.clear();
    if (kind === 'rhythm') {
      for (const n of result.notes) {
        const refs = notes[n.index].refs;
        h.setState(refs, n.status === 'ok' ? 'n-ok' : n.status === 'missed' ? 'n-bad' : 'n-warn');
        if (n.status === 'early') h.mark(refs, '‹ early', 'warn');
        else if (n.hesitation) h.mark(refs, 'pause', 'warn');
        else if (n.status === 'late') h.mark(refs, 'late ›', 'warn');
        else if (n.status === 'missed') h.mark(refs, '—', 'bad');
      }
    } else if (kind === 'pitch') {
      for (const n of result.notes) {
        const refs = notes[n.index].refs;
        h.setState(refs, n.status === 'correct' ? 'n-ok' : n.status === 'corrected' ? 'n-warn' : n.status === 'skipped' ? 'n-bad' : 'n-dim');
        // in a chord, the noteheads that were played wrongly first
        if (n.status === 'corrected') for (const sl of n.slips || []) for (const p of notes[n.index].parts) if (p.midi === sl.written) h.setHead(p.refs, p.head, 'h-warn');
        if (n.status === 'corrected') h.mark(refs, [...new Set(n.wrong)].map((m) => midiName(m, preferFlats())).join(' '), 'warn');
        else if (n.status === 'skipped') h.mark(refs, '—', 'bad');
      }
    } else {
      for (const n of result.notes) {
        const refs = notes[n.index].refs;
        const pitchBad = n.pitch === 'wrong' || n.pitch === 'missed';
        const rhythmOff = n.rhythm !== 'ok';
        const parts = notes[n.index].parts;
        if (n.parts.length > 1 || parts.length > 1) {
          // notes struck together: each hand's chord is coloured by its own notes (stems and
          // beams), and each notehead green, red (wrong) or amber (not heard)
          h.setState(refs, n.pitch === 'missed' ? 'n-bad' : rhythmOff ? 'n-warn' : 'n-ok');
          for (const r of n.parts) {
            const mine = parts.filter((p) => p.midi === r.midi);
            if (r.status === 'wrong') for (const p of mine) h.setState(p.refs, 'n-bad');
            else if (r.status === 'unheard') for (const p of mine) if (!n.parts.some((o) => o.status === 'wrong' && parts.some((q) => q.midi === o.midi && q.refs === p.refs))) h.setState(p.refs, 'n-warn');
          }
          for (const r of n.parts) {
            const cls = r.status === 'correct' ? 'h-ok' : r.status === 'wrong' ? 'h-bad' : r.status === 'unheard' ? 'h-warn' : null;
            if (cls) for (const p of parts) if (p.midi === r.midi) h.setHead(p.refs, p.head, cls);
          }
        } else {
          h.setState(refs, pitchBad ? 'n-bad' : rhythmOff || n.pitch === 'unclear' ? 'n-warn' : 'n-ok');
        }
        if (n.pitch === 'wrong') h.mark(refs, n.parts.filter((p) => p.status === 'wrong').map((p) => midiName(p.heard, preferFlats())).join(' '), 'bad');
        else if (n.rhythm === 'missed') h.mark(refs, '—', 'bad');
        else if (n.rhythm === 'early') h.mark(refs, '‹', 'warn');
        else if (n.hesitation) h.mark(refs, 'pause', 'warn');
        else if (n.rhythm === 'late') h.mark(refs, '›', 'warn');
      }
    }
  };

  state.result = { kind, paint, data: result };
  paint();

  const fb = buildFeedback(kind, score, notes, result);
  $('resultTitle').textContent = headline;
  $('rings').innerHTML = rings;
  $('stats').innerHTML = stats;
  $('tips').innerHTML = fb.tips.map((t) => `<li>${t}</li>`).join('');
  $('slips').innerHTML = fb.slips.map((s) => `<li>${s.text}</li>`).join('');

  if (!state.sim || state.sim.record) {
    store.addAttempt({ level: score.levelId, mode: kind, score: saved, piece: score.id, source: score.source, title: score.title, pitch: kind === 'perform' ? result.pitchScore : undefined, rhythm: kind === 'perform' ? result.rhythmScore : undefined });
  }
  if (saved >= 0.8) {
    state.stepsDone[score.id] = { ...(state.stepsDone[score.id] || {}), [kind]: true };
  }
  updateSteps();
  renderLevels();

  const nextMode = kind === 'rhythm' ? 'pitch' : kind === 'pitch' ? 'perform' : null;
  const nextBtn = $('nextBtn');
  nextBtn.textContent = nextMode ? `Next: ${nextMode === 'pitch' ? 'Pitch' : 'Perform'}` : 'Next piece';
  nextBtn.onclick = () => {
    openSheet(false);
    if (nextMode) {
      setMode(nextMode);
    } else {
      newPiece();
      setMode('rhythm');
    }
  };

  // suggest moving up once the level is secure
  const adv = $('advance');
  const stats2 = levelStats(store.attempts, score.levelId);
  if (kind === 'perform' && stats2.secure && score.levelId === state.levelId && state.levelId < LEVELS.length - 1) {
    const up = LEVELS[state.levelId + 1];
    adv.hidden = false;
    adv.innerHTML = `<span><strong>${levelById(state.levelId).name} looks secure.</strong> Your recent performances average 85% or more.</span><button class="btn primary small" type="button" id="advanceBtn">Move up to ${up.name}</button>`;
    $('advanceBtn').onclick = () => {
      setLevel(up.id);
      setMode('rhythm');
    };
  } else {
    adv.hidden = true;
  }

  $('resultPanel').hidden = false;
  setStatus(kind === 'pitch' && result.unplayed ? 'Stopped before the end.' : '');
  $('sideCol').scrollTop = 0;
  $('stageScroll').scrollTop = 0;
  openSheet(true);
  window.dispatchEvent(new CustomEvent('pv:result', { detail: { kind, result } }));
}

// ------------------------------------------------------------------ listen

function stopListening() {
  if (!state.listening) return;
  state.listening = false;
  clearTimeout(stopListening.timer);
  engine.stopAll();
  $('listenBtn').textContent = 'Listen';
}

async function listen() {
  if (state.listening) {
    stopListening();
    return;
  }
  try {
    await engine.ensure();
  } catch (e) {
    setStatus(e.message, true);
    return;
  }
  const exp = expectedNotes(state.score, state.tempo);
  const zero = engine.now() + 0.25 + exp.pickupSec;
  await engine.playNotes(exp.notes, zero, {});
  state.listening = true;
  $('listenBtn').textContent = 'Stop';
  stopListening.timer = setTimeout(stopListening, (exp.pickupSec + exp.totalSec + 0.8) * 1000);
}

// ------------------------------------------------------------------ progress page

function fmtDate(ms) {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function cell(v) {
  if (v === null || v === undefined) return '<td class="num">—</td>';
  return `<td class="num"><span class="bar"><i style="width:${pct(v)}%"></i></span>${pct(v)}%</td>`;
}

function renderProgress() {
  const attempts = store.attempts;
  const o = overall(attempts);
  $('summaryRow').innerHTML = [
    [o.attempts, 'attempts'], [o.pieces, 'different pieces read'], [o.days, 'days practised'], [o.streak, o.streak === 1 ? 'day streak' : 'day streak'],
  ].map(([n, label]) => `<div class="card summary"><b>${n}</b><span>${label}</span></div>`).join('');
  $('levelsBody').innerHTML = LEVELS.map((l) => {
    const s = levelStats(attempts, l.id);
    const status = s.secure ? '<span class="pill ok">Secure</span>' : s.count ? `<span class="pill gold">In progress${s.performCount ? ` · ${s.performCount}/3 performances` : ''}</span>` : '<span class="pill">Not started</span>';
    return `<tr><td><strong>${l.name}</strong></td><td class="num">${s.count}</td>${cell(s.rhythm)}${cell(s.pitch)}${cell(s.perform)}<td>${status}</td></tr>`;
  }).join('');
  const recent = attempts.slice(-12).reverse();
  $('history').innerHTML = recent.length
    ? recent.map((a) => `<li><span>${fmtDate(a.at)} · ${a.mode[0].toUpperCase()}${a.mode.slice(1)}</span><span>${levelById(a.level).name} — ${a.title || ''}</span><b>${pct(a.score)}%</b></li>`).join('')
    : '<li class="empty">Nothing yet. Your first attempt will appear here.</li>';
}

// ------------------------------------------------------------------ method page + library

function renderSpec() {
  $('specBody').innerHTML = LEVELS.map((l) => `<tr><td>${l.name}</td><td>${l.features.join(' · ')}</td></tr>`).join('');
}

function renderLibrary() {
  renderCredits();
  $('libList').innerHTML = LIBRARY.map((p) => `<li><button class="lib-item" type="button" data-piece="${p.id}"><strong>${p.title}</strong><small>${p.subtitle}</small><span class="pill">${levelById(p.levelId).name}</span></button></li>`).join('');
  renderBook();
}

// The sight-reading book, by grade; the current level's grade opens.
function renderBook() {
  const el = $('bookList');
  if (!el) return;
  const grades = [...new Set(BOOK.map((p) => p.book.grade))];
  el.innerHTML = grades.map((g) => {
    const items = BOOK.filter((p) => p.book.grade === g).map((p) => `<li><button class="book-item" type="button" data-piece="${p.id}" title="${p.book.title ? escapeHtml(p.book.title) : `No. ${p.book.no}`}"><b>${p.book.no}</b>${p.book.title ? `<small>${escapeHtml(p.book.title)}</small>` : ''}</button></li>`).join('');
    return `<details class="book-grade" data-grade="${g}"${g === state.levelId ? ' open' : ''}><summary>${g ? `Grade ${g}` : 'Preliminary'} <span>${BOOK.filter((p) => p.book.grade === g).length}</span></summary><ul class="book-nums">${items}</ul></details>`;
  }).join('');
}

// ------------------------------------------------------------------ navigation + wiring

function showView(name) {
  if (state.run) cancelRun();
  stopListening();
  document.querySelectorAll('.view').forEach((v) => {
    v.hidden = v.id !== `view-${name}`;
  });
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset.view === name));
  document.body.dataset.view = name;
  openSheet(false);
  if (name === 'progress') renderProgress();
  if (name === 'practice') drawScore();
  window.scrollTo({ top: 0 });
}

const escapeHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Method page: who wrote the library's music, and where each excerpt was transcribed from.
function renderCredits() {
  const el = $('musicCredits');
  if (!el) return;
  el.innerHTML = LIBRARY.filter((p) => p.credit && p.credit.composer).map((p) => {
    const c = p.credit;
    const src = c.source
      ? ` Transcribed from the ${escapeHtml(c.source.edition)}, typeset by ${escapeHtml(c.source.typesetter)} for the <a href="${escapeHtml(c.source.url)}" target="_blank" rel="noopener">Mutopia Project</a> (public domain).`
      : '';
    return `<li><strong>${escapeHtml(c.composer)}</strong> (${escapeHtml(c.life)}) — <cite>${escapeHtml(c.work)}</cite>${c.collection ? `, from the ${escapeHtml(c.collection)}` : ''}${c.note ? ` (${escapeHtml(c.note)})` : ''}; ${escapeHtml(c.excerpt)}. ${escapeHtml(levelById(p.levelId).name)}.${src}</li>`;
  }).join('');
}

function changeTempo(delta) {
  const meter = meterInfo(state.score.time);
  const step = meter.tempoUnit === 24 ? 8 : 4;
  const [min, max] = meter.tempoUnit === 24 ? [80, 240] : [36, 160];
  state.tempo = Math.max(min, Math.min(max, state.tempo + delta * step));
  $('tempoVal').textContent = state.tempo;
  drawScore();
}

function init() {
  const s = store.settings;
  if (Number.isInteger(s.levelId) && LEVELS[s.levelId]) state.levelId = s.levelId;
  if (['rhythm', 'pitch', 'perform'].includes(s.mode)) state.mode = s.mode;
  state.opts = { ...state.opts, ...(s.opts || {}) };
  if (params.has('level') && LEVELS[Number(params.get('level'))]) state.levelId = Number(params.get('level'));
  if (params.has('mode') && HOW[params.get('mode')]) state.mode = params.get('mode');

  renderLevels();
  renderSpec();
  renderLibrary();

  for (const [id, key] of [['optPrep', 'prep'], ['optClick', 'click'], ['optAhead', 'ahead'], ['optTap', 'tap']]) {
    const box = $(id);
    box.checked = !!state.opts[key];
    box.addEventListener('change', () => {
      state.opts[key] = box.checked;
      store.saveSettings({ opts: state.opts });
      updateSteps();
    });
  }

  $('levelRail').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-level]');
    if (chip) setLevel(Number(chip.dataset.level));
  });
  document.querySelectorAll('.step').forEach((el) => el.addEventListener('click', () => setMode(el.dataset.mode)));
  document.querySelectorAll('.tab').forEach((el) => el.addEventListener('click', () => showView(el.dataset.view)));
  document.body.dataset.view = 'practice';
  $('newBtn').addEventListener('click', newPiece);
  $('startBtn').addEventListener('click', () => {
    if (state.run && state.run.skipPrep) state.run.skipPrep();
    else start();
  });
  $('listenBtn').addEventListener('click', listen);
  $('againBtn').addEventListener('click', () => {
    openSheet(false);
    start();
  });
  $('tempoDown').addEventListener('click', () => changeTempo(-1));
  $('tempoUp').addEventListener('click', () => changeTempo(1));
  $('micBtn').addEventListener('click', async () => {
    if (engine.micOn) {
      if (state.run) cancelRun();
      engine.disableMic();
      updateMicChip();
    } else {
      await ensureMic();
    }
  });
  $('tapBtn').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (state.run && state.run.tap) state.run.tapNow();
  });
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat) return;
    if (state.run && state.run.tap) {
      e.preventDefault();
      state.run.tapNow();
    }
  });

  window.addEventListener('keyup', (e) => {
    // Firefox activates a focused button on key-up; keep Space for tapping only
    if (e.code === 'Space' && state.run && state.run.tap) e.preventDefault();
  });
  $('scanList').addEventListener('click', (e) => {
    const btn = e.target.closest('.reveal');
    if (!btn) return;
    const answer = btn.parentElement.querySelector('.a');
    answer.hidden = !answer.hidden;
    btn.textContent = answer.hidden ? 'Check' : 'Hide';
    btn.setAttribute('aria-expanded', String(!answer.hidden));
  });
  const optDialog = $('optionsDialog');
  $('optionsBtn').addEventListener('click', () => optDialog.showModal());
  $('optClose').addEventListener('click', () => optDialog.close());
  optDialog.addEventListener('click', (e) => {
    if (e.target === optDialog) optDialog.close();
  });
  $('guideBtn').addEventListener('click', () => openSheet(!$('sideCol').classList.contains('is-open')));
  $('sheetClose').addEventListener('click', () => openSheet(false));

  const dialog = $('libraryDialog');
  $('libraryBtn').addEventListener('click', () => {
    document.querySelectorAll('.book-grade').forEach((d) => {
      d.open = Number(d.dataset.grade) === state.levelId;
    });
    dialog.showModal();
  });
  $('libClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
    const item = e.target.closest('[data-piece]');
    if (item) {
      const piece = ALL_PIECES.find((p) => p.id === item.dataset.piece);
      dialog.close();
      setPiece(piece);
    }
  });
  $('resetBtn').addEventListener('click', () => {
    if (window.confirm('Clear all saved attempts on this device?')) {
      store.reset();
      renderProgress();
      renderLevels();
    }
  });

  let resizeTimer = null;
  let lastSize = [0, 0];
  new ResizeObserver(() => {
    const w = $('stage').clientWidth;
    const h = $('stage').clientHeight;
    if (!w || (Math.abs(w - lastSize[0]) < 6 && Math.abs(h - lastSize[1]) < 6)) return;
    lastSize = [w, h];
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state.run) drawScore();
    }, 120);
  }).observe($('stage'));

  if (params.has('seed')) setPiece(generateScore(state.levelId, { seed: Number(params.get('seed')) }));
  else if (params.has('piece') && ALL_PIECES.find((p) => p.id === params.get('piece'))) setPiece(ALL_PIECES.find((p) => p.id === params.get('piece')));
  else newPiece();
  updateSteps();
  updateMicChip();
  if (state.sim) toast('Simulation mode: a synthesised performance stands in for the microphone.');

  // hooks for automated browser tests
  window.__pv = { state, engine, store, start, setMode, setLevel, setPiece, generateScore, LIBRARY, BOOK, LETTERS };
}

function boot() {
  if (window.Vex && window.Vex.Flow) init();
  else {
    // the notation engine is a deferred classic script; module scripts can run first
    let tries = 0;
    const wait = setInterval(() => {
      if ((window.Vex && window.Vex.Flow) || ++tries > 100) {
        clearInterval(wait);
        init();
      }
    }, 50);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
