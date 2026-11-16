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

const SYSTEM_HEIGHT = 204; // logical units from one grand staff to the next
const TOP = 26;
const MARGIN = 14;

// Draws `score` to fit a box of availWidth x availHeight CSS pixels.
//
// The layout that gives the largest notes while showing the whole piece is chosen (bars per
// line and zoom together). If even that would be too small to read comfortably, the piece is
// drawn at a readable size instead and `fits` is false - the caller lets it scroll inside
// its own pane and follows the music with `systemTop`.
export function renderScore(container, score, { tempo = score.tempo, availWidth = 800, availHeight = 0, maxZoom = 1.3, minZoom = 0.62 } = {}) {
  const VF = window.Vex && window.Vex.Flow;
  container.innerHTML = '';
  if (!VF) {
    container.innerHTML = '<p class="score-error">The notation engine could not be loaded. Check your internet connection and reload.</p>';
    return null;
  }
  const key = keyInfo(score.key);
  const meter = meterInfo(score.time);
  const cssWidth = Math.max(240, availWidth);
  const margin = MARGIN;
  const leadBase = 46 + Math.abs(key.fifths) * 11 + (key.fifths ? 8 : 0);
  const timeWidth = 34;
  const measures = score.measures;
  const mins = measures.map(minMeasureWidth);
  const systemHeight = SYSTEM_HEIGHT;
  const top = TOP;

  // candidate layouts: line lengths that divide the piece evenly, so phrases line up
  const fullBars = measures.filter((m) => !m.pickup).length;
  const candidates = [8, 6, 5, 4, 3, 2, 1].filter((n) => n === 1 || (n <= fullBars && fullBars % n === 0)).map((perLine) => {
    const plan = planSystems(measures, perLine);
    const need = Math.max(...plan.map((sys, i) => sys.reduce((sum, m) => sum + mins[m], 0) + leadBase + (i === 0 ? timeWidth : 0) + 2 * margin));
    const loose = Math.max(...plan.map((sys, i) => sys.reduce((sum, m) => sum + mins[m], 0) * 1.9 + leadBase + (i === 0 ? timeWidth : 0) + 2 * margin));
    const h = top + plan.length * systemHeight + 6;
    const zW = Math.min(maxZoom, cssWidth / need);
    const zH = availHeight > 0 ? availHeight / h : Infinity;
    return { perLine, plan, need, loose, h, zW, zFit: Math.min(zW, zH) };
  });
  let pick = candidates.reduce((a, b) => (b.zFit > a.zFit + 1e-6 ? b : a));
  let zoom = pick.zFit;
  let fits = true;
  if (zoom < minZoom) {
    // too small to read: draw at a comfortable size and let the pane scroll
    fits = false;
    const readable = candidates.filter((c) => c.zW >= 0.78);
    pick = readable.length ? readable[0] : candidates.reduce((a, b) => (b.zW > a.zW ? b : a));
    zoom = Math.min(pick.zW, 0.92);
  }
  const systems = pick.plan;
  // logical width: as wide as the box allows, but never so wide that bars look stretched
  const W = Math.max(pick.need, Math.min(cssWidth / zoom, pick.loose));
  const height = pick.h;

  const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
  renderer.resize(W, height);
  const ctx = renderer.getContext();
  const svg = container.querySelector('svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
  // VexFlow fixes pixel sizes on the element; size the drawing ourselves
  const pxWidth = Math.floor(W * zoom);
  const pxHeight = Math.floor(height * zoom);
  svg.setAttribute('width', pxWidth);
  svg.setAttribute('height', pxHeight);
  svg.style.width = `${pxWidth}px`;
  svg.style.height = `${pxHeight}px`;
  container.style.width = '';
  container.style.height = '';
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${score.title}, sheet music`);

  const noteRefs = measures.map(() => []); // [measure][event] -> { el, note, system }
  const boxes = []; // [measure] -> { x, y, w, h } of the bar on the grand staff
  const systemOf = []; // [measure] -> system index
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

      systemOf[mi] = s;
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
    perLine: pick.perLine,
    zoom,
    fits,
    width: pxWidth,
    height: pxHeight,
    // CSS-pixel offset of the top of the system holding a bar (for scrolling a long piece)
    systemTop(mi) {
      const sys = systemOf[mi] === undefined ? 0 : systemOf[mi];
      return Math.max(0, (sys === 0 ? 0 : top + sys * systemHeight - 6) * zoom);
    },
    systemIndex(mi) {
      return systemOf[mi] === undefined ? 0 : systemOf[mi];
    },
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
      t.setAttribute('y', top + ref.system * systemHeight + 197);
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
