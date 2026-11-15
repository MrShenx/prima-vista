// Engraving: draws a score on a grand staff with VexFlow (loaded as the global `Vex`)
// and returns handles for highlighting individual notes.

import { DURATIONS, keyInfo, meterInfo, pitchVex } from './theory.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function eventWidth(ev) {
  const t = ev.ticks;
  const base = t >= 96 ? 40 : t >= 72 ? 36 : t >= 48 ? 30 : t >= 36 ? 28 : t >= 24 ? 24 : t >= 16 ? 20 : 19;
  return base + (ev.chromatic ? 8 : 0);
}

function minMeasureWidth(measure) {
  return 16 + measure.events.reduce((sum, ev) => sum + eventWidth(ev), 0);
}

function beamGroups(VF, meter) {
  if (meter.key === '5/8') return [new VF.Fraction(3, 8), new VF.Fraction(2, 8)];
  if (meter.key === '7/8') return [new VF.Fraction(2, 8), new VF.Fraction(2, 8), new VF.Fraction(3, 8)];
  if (meter.compound) return [new VF.Fraction(3, 8)];
  return [new VF.Fraction(1, 4)];
}

// Split measures into systems of `perLine` full bars (an upbeat bar rides with the first line).
function planSystems(measures, perLine) {
  const systems = [];
  let i = 0;
  if (measures.length && measures[0].pickup) {
    systems.push([0]);
    i = 1;
  }
  let count = 0;
  for (; i < measures.length; i++) {
    if (!systems.length || count === perLine) {
      systems.push([]);
      count = 0;
    }
    systems[systems.length - 1].push(i);
    count++;
  }
  return systems;
}

export function renderScore(container, score, { tempo = score.tempo, maxZoom = 1.25 } = {}) {
  const VF = window.Vex && window.Vex.Flow;
  container.innerHTML = '';
  if (!VF) {
    container.innerHTML = '<p class="score-error">The notation engine could not be loaded. Check your internet connection and reload.</p>';
    return null;
  }
  const key = keyInfo(score.key);
  const meter = meterInfo(score.time);
  const cssWidth = Math.max(280, container.clientWidth || 800);
  const zoom = cssWidth >= 900 ? maxZoom : cssWidth >= 640 ? 1.08 : cssWidth >= 420 ? 0.92 : 0.8;
  const W = cssWidth / zoom;
  const margin = 14;
  const leadBase = 46 + Math.abs(key.fifths) * 11 + (key.fifths ? 8 : 0);
  const timeWidth = 34;
  const measures = score.measures;
  const mins = measures.map(minMeasureWidth);

  // choose the largest number of bars per line that fits everywhere
  const fullBars = measures.filter((m) => !m.pickup).length;
  // prefer line lengths that divide the piece evenly, so phrases line up down the page
  const options = [4, 3, 2, 1].filter((n) => n === 1 || fullBars % n === 0);
  let systems = null;
  for (const perLine of options) {
    const plan = planSystems(measures, perLine);
    const fits = plan.every((sys, s) => sys.reduce((sum, m) => sum + mins[m], 0) + leadBase + (s === 0 ? timeWidth : 0) + 2 * margin <= W);
    if (fits || perLine === 1) {
      systems = plan;
      break;
    }
  }

  const systemHeight = 214;
  const top = 26;
  const height = top + systems.length * systemHeight + 6;
  const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
  renderer.resize(W, height);
  const ctx = renderer.getContext();
  const svg = container.querySelector('svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
  // VexFlow fixes pixel sizes on the element; let the drawing scale with its container instead
  svg.setAttribute('width', '100%');
  svg.removeAttribute('height');
  svg.style.width = '100%';
  svg.style.height = 'auto';
  container.style.width = '';
  container.style.height = '';
  svg.style.display = 'block';
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${score.title}, ${key.label}, ${score.time[0]}/${score.time[1]} time`);

  const noteRefs = measures.map(() => []); // [measure][event] -> { el, note, system }
  const boxes = []; // [measure] -> { x, y, w, h } of the bar on the grand staff
  const pendingTies = [];
  let barNumber = 1; // an upbeat bar is not counted
  const usual = Math.max(...systems.map((sys) => sys.filter((m) => !measures[m].pickup).length));

  systems.forEach((sys, s) => {
    const y = top + s * systemHeight;
    const lead = leadBase + (s === 0 ? timeWidth : 0);
    const sumMin = sys.reduce((sum, m) => sum + mins[m], 0);
    let avail = W - 2 * margin - lead;
    const short = sys.filter((m) => !measures[m].pickup).length < usual;
    if (short) avail = Math.min(avail, sumMin * 1.5);
    const stretch = Math.max(1, avail / sumMin);
    let x = margin;

    sys.forEach((mi, k) => {
      const measure = measures[mi];
      const first = k === 0;
      const last = mi === measures.length - 1;
      const width = mins[mi] * stretch + (first ? lead : 0);
      const treble = new VF.Stave(x, y, width);
      const bass = new VF.Stave(x, y + 88, width);
      if (first) {
        treble.addClef('treble').addKeySignature(key.vex);
        bass.addClef('bass').addKeySignature(key.vex);
        if (s === 0) {
          treble.addTimeSignature(meter.key);
          bass.addTimeSignature(meter.key);
          treble.setTempo({ duration: meter.tempoUnit === 24 ? '8' : 'q', dots: meter.tempoUnit === 72 ? 1 : 0, bpm: tempo }, -12);
        } else if (barNumber > 1) {
          treble.setMeasure(barNumber);
        }
      }
      if (last) {
        treble.setEndBarType(VF.Barline.type.END);
        bass.setEndBarType(VF.Barline.type.END);
      }
      treble.setContext(ctx).draw();
      bass.setContext(ctx).draw();
      if (first) {
        new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.BRACE).setContext(ctx).draw();
        new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(ctx).draw();
      }
      new VF.StaveConnector(treble, bass).setType(last ? VF.StaveConnector.type.BOLD_DOUBLE_RIGHT : VF.StaveConnector.type.SINGLE_RIGHT).setContext(ctx).draw();

      // active hand's notes
      const clef = measure.hand === 'R' ? 'treble' : 'bass';
      const active = [];
      const tuplets = [];
      let run = [];
      measure.events.forEach((ev) => {
        const d = DURATIONS[ev.ticks];
        const dur = d.vex + (d.dots ? 'd' : '') + (ev.rest ? 'r' : '');
        const note = ev.rest
          ? new VF.StaveNote({ keys: [ev.ticks >= 192 ? 'd/5' : 'b/4'], duration: dur })
          : new VF.StaveNote({ keys: [pitchVex(ev.pitch)], duration: dur, clef, auto_stem: true });
        if (d.dots) VF.Dot.buildAndAttach([note], { all: true });
        active.push(note);
        if (ev.tuplet) {
          run.push(note);
          if (run.length === 3) {
            tuplets.push(new VF.Tuplet(run, { num_notes: 3, notes_occupied: 2 }));
            run = [];
          }
        }
      });

      // the resting hand: a whole-bar rest (or a rest of the upbeat's length)
      const restDur = measure.pickup ? DURATIONS[measure.ticks] : null;
      const idle = restDur
        ? new VF.StaveNote({ keys: ['b/4'], duration: `${restDur.vex}${restDur.dots ? 'd' : ''}r` })
        : new VF.StaveNote({ keys: ['d/5'], duration: 'wr', align_center: true });
      if (restDur && restDur.dots) VF.Dot.buildAndAttach([idle], { all: true });

      const voiceOpts = { num_beats: meter.num, beat_value: meter.den };
      const vActive = new VF.Voice(voiceOpts).setMode(VF.Voice.Mode.SOFT).addTickables(active);
      const vIdle = new VF.Voice(voiceOpts).setMode(VF.Voice.Mode.SOFT).addTickables([idle]);
      VF.Accidental.applyAccidentals([vActive], key.vex);
      const beams = VF.Beam.generateBeams(active, { groups: beamGroups(VF, meter), beam_rests: false, maintain_stem_directions: false });

      const startX = Math.max(treble.getNoteStartX(), bass.getNoteStartX());
      treble.setNoteStartX(startX);
      bass.setNoteStartX(startX);
      const room = Math.max(40, x + width - startX - 14);
      new VF.Formatter().joinVoices([vActive]).joinVoices([vIdle]).format([vActive, vIdle], room);
      vActive.draw(ctx, measure.hand === 'R' ? treble : bass);
      vIdle.draw(ctx, measure.hand === 'R' ? bass : treble);
      beams.forEach((b) => b.setContext(ctx).draw());
      tuplets.forEach((t) => t.setContext(ctx).draw());

      measure.events.forEach((ev, ei) => {
        const note = active[ei];
        const el = (note.getSVGElement && note.getSVGElement()) || (note.attrs && note.attrs.el) || null;
        if (el && !ev.rest) el.classList.add('pv-note');
        noteRefs[mi][ei] = { el, note, system: s, x: note.getAbsoluteX ? note.getAbsoluteX() : x };
        if (ev.tie) pendingTies.push([mi, ei]);
      });

      boxes[mi] = { x: first ? startX - 6 : x, y: y + 32, w: first ? x + width - startX + 6 : width, h: 144 };
      x += width;
      if (!measure.pickup) barNumber++;
    });
  });

  // ties (a tie across a line break is drawn as two half ties)
  for (const [mi, ei] of pendingTies) {
    const from = noteRefs[mi][ei];
    let toM = mi;
    let toE = ei + 1;
    if (toE >= measures[mi].events.length) {
      toM = mi + 1;
      toE = 0;
    }
    const to = noteRefs[toM] && noteRefs[toM][toE];
    if (!to) continue;
    if (from.system === to.system) {
      new VF.StaveTie({ first_note: from.note, last_note: to.note, first_indices: [0], last_indices: [0] }).setContext(ctx).draw();
    } else {
      new VF.StaveTie({ first_note: from.note, last_note: null, first_indices: [0], last_indices: [0] }).setContext(ctx).draw();
      new VF.StaveTie({ first_note: null, last_note: to.note, first_indices: [0], last_indices: [0] }).setContext(ctx).draw();
    }
  }

  const barBand = document.createElementNS(SVG_NS, 'rect');
  barBand.setAttribute('class', 'pv-bar');
  barBand.setAttribute('rx', 8);
  barBand.setAttribute('visibility', 'hidden');
  svg.insertBefore(barBand, svg.firstChild);

  const markLayer = document.createElementNS(SVG_NS, 'g');
  markLayer.setAttribute('class', 'pv-marks');
  svg.appendChild(markLayer);

  const STATE_CLASSES = ['n-ok', 'n-warn', 'n-bad', 'n-current', 'n-dim'];

  return {
    svg,
    systems: systems.length,
    // refs: [[measureIndex, eventIndex], ...] as stored on flattened notes
    setState(refs, cls) {
      for (const [mi, ei] of refs) {
        const ref = noteRefs[mi] && noteRefs[mi][ei];
        if (!ref || !ref.el) continue;
        ref.el.classList.remove('n-ok', 'n-warn', 'n-bad', 'n-dim');
        if (cls) ref.el.classList.add(cls);
      }
    },
    setCurrent(refs) {
      svg.querySelectorAll('.n-current').forEach((el) => el.classList.remove('n-current'));
      if (!refs) return;
      for (const [mi, ei] of refs) {
        const ref = noteRefs[mi] && noteRefs[mi][ei];
        if (ref && ref.el) ref.el.classList.add('n-current');
      }
    },
    // soft band behind the bar being played (null hides it)
    setBar(mi) {
      const b = mi === null || mi === undefined ? null : boxes[mi];
      if (!b) {
        barBand.setAttribute('visibility', 'hidden');
        return;
      }
      barBand.setAttribute('x', b.x);
      barBand.setAttribute('y', b.y);
      barBand.setAttribute('width', b.w);
      barBand.setAttribute('height', b.h);
      barBand.setAttribute('visibility', 'visible');
    },
    // small symbol under the system, below the given note
    mark(refs, text, cls) {
      const [mi, ei] = refs[0];
      const ref = noteRefs[mi] && noteRefs[mi][ei];
      if (!ref || !ref.el) return;
      let bx;
      try {
        const box = ref.el.getBBox();
        bx = box.x + box.width / 2;
      } catch (e) {
        bx = ref.x;
      }
      const t = document.createElementNS(SVG_NS, 'text');
      t.setAttribute('x', bx);
      t.setAttribute('y', top + ref.system * systemHeight + 204);
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('class', `pv-mark ${cls || ''}`);
      t.textContent = text;
      markLayer.appendChild(t);
    },
    // fade (or restore) every note of one bar - used by the look-ahead trainer
    fadeMeasure(mi, on) {
      for (const ref of noteRefs[mi] || []) if (ref && ref.el) ref.el.classList.toggle('n-faded', on);
    },
    clear() {
      svg.querySelectorAll('.pv-note, .vf-stavenote').forEach((el) => el.classList.remove(...STATE_CLASSES, 'n-faded'));
      while (markLayer.firstChild) markLayer.removeChild(markLayer.firstChild);
      barBand.setAttribute('visibility', 'hidden');
    },
  };
}
