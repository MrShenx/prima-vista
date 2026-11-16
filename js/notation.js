// Engraving: draws a score on a grand staff with VexFlow (loaded as the global `Vex`)
// and returns handles for highlighting individual notes.

import { DURATIONS, keyInfo, meterInfo, pitchVex } from './theory.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function eventWidth(ev) {
  const t = ev.ticks;
  const base = t >= 96 ? 40 : t >= 72 ? 36 : t >= 48 ? 30 : t >= 36 ? 28 : t >= 24 ? 24 : t >= 16 ? 20 : 19;
  return base + (ev.chromatic ? 8 : 0);
}

// Both hands share the bar's horizontal space: each moment needs the width of the wider of
// the notes starting there.
// (a moment where only the accompanying hand moves, under a held melody note, needs a little
// less room than a new melody note)
function minMeasureWidth(measure) {
  const at = new Map();
  const add = (events, acc) => {
    let t = 0;
    for (const ev of events) {
      const w = acc ? (at.has(t) ? eventWidth(ev) : 0.82 * eventWidth(ev)) + (ev.chord && ev.chord.length > 1 ? 2 : 0) : eventWidth(ev);
      at.set(t, Math.max(at.get(t) || 0, w));
      t += ev.ticks;
    }
  };
  add(measure.events, false);
  if (measure.acc) add(measure.acc.events, true);
  let sum = 0;
  for (const w of at.values()) sum += w;
  return 16 + sum;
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
const STAFF_GAP = 88; // treble stave to bass stave
const EXPR_GAP = 12; // extra room between the staves for dynamics and hairpins
const TOP = 26;
const MARGIN = 14;
const SVG_TEXT = (svg, x, y, text, cls) => {
  const t = document.createElementNS(SVG_NS, 'text');
  t.setAttribute('x', x);
  t.setAttribute('y', y);
  t.setAttribute('class', cls);
  t.textContent = text;
  svg.appendChild(t);
  return t;
};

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
  const ex = score.expression || null;
  const roomy = !!ex || measures.some((m) => m.acc);
  const gap = STAFF_GAP + (roomy ? EXPR_GAP : 0);
  const systemHeight = SYSTEM_HEIGHT + (roomy ? EXPR_GAP : 0);
  const top = TOP + (ex && ex.character ? 4 : 0);
  // articulation marks by note, to attach before formatting
  const artic = new Map();
  for (const a of ex ? ex.artics : []) artic.set(a.ref.join(':'), a.type);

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
  const accRefs = measures.map(() => []); // the same for the accompanying hand
  const refOf = (ref) => (ref[2] ? accRefs : noteRefs)[ref[0]] && (ref[2] ? accRefs : noteRefs)[ref[0]][ref[1]];
  const systemEdges = []; // [system] -> { left, right } x range of the notes area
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
      const bass = new VF.Stave(x, y + gap, width);
      if (first) {
        treble.addClef('treble').addKeySignature(key.vex);
        bass.addClef('bass').addKeySignature(key.vex);
        if (s === 0) {
          treble.addTimeSignature(meter.key);
          bass.addTimeSignature(meter.key);
          treble.setTempo({ ...(ex && ex.character ? { name: `${ex.character}\u00a0` } : {}), duration: meter.tempoUnit === 24 ? '8' : 'q', dots: meter.tempoUnit === 72 ? 1 : 0, bpm: tempo }, -12);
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
        const art = !ev.rest && artic.get(`${mi}:${active.length}`);
        if (art) {
          const up = note.getStemDirection() === VF.Stem.UP;
          note.addModifier(new VF.Articulation(art).setPosition(up ? VF.Modifier.Position.BELOW : VF.Modifier.Position.ABOVE), 0);
        }
        active.push(note);
        if (ev.tuplet) {
          run.push(note);
          if (run.length === 3) {
            tuplets.push(new VF.Tuplet(run, { num_notes: 3, notes_occupied: 2 }));
            run = [];
          }
        }
      });

      // the other hand: its accompaniment, or a whole-bar rest (or a rest of the upbeat's length)
      let other;
      if (measure.acc) {
        const accClef = measure.acc.hand === 'R' ? 'treble' : 'bass';
        other = measure.acc.events.map((ev) => {
          const d = DURATIONS[ev.ticks];
          const dur = d.vex + (d.dots ? 'd' : '') + (ev.rest ? 'r' : '');
          const note = ev.rest
            ? new VF.StaveNote({ keys: ['b/4'], duration: dur })
            : new VF.StaveNote({ keys: ev.chord.map(pitchVex), duration: dur, clef: accClef, auto_stem: true });
          if (d.dots) VF.Dot.buildAndAttach([note], { all: true });
          return note;
        });
      } else {
        const restDur = measure.pickup ? DURATIONS[measure.ticks] : null;
        const idle = restDur
          ? new VF.StaveNote({ keys: ['b/4'], duration: `${restDur.vex}${restDur.dots ? 'd' : ''}r` })
          : new VF.StaveNote({ keys: ['d/5'], duration: 'wr', align_center: true });
        if (restDur && restDur.dots) VF.Dot.buildAndAttach([idle], { all: true });
        other = [idle];
      }

      const voiceOpts = { num_beats: meter.num, beat_value: meter.den };
      const vActive = new VF.Voice(voiceOpts).setMode(VF.Voice.Mode.SOFT).addTickables(active);
      const vIdle = new VF.Voice(voiceOpts).setMode(VF.Voice.Mode.SOFT).addTickables(other);
      VF.Accidental.applyAccidentals([vActive], key.vex);
      if (measure.acc) VF.Accidental.applyAccidentals([vIdle], key.vex);
      const beams = VF.Beam.generateBeams(active, { groups: beamGroups(VF, meter), beam_rests: false, maintain_stem_directions: false });
      if (measure.acc) beams.push(...VF.Beam.generateBeams(other, { groups: beamGroups(VF, meter), beam_rests: false, maintain_stem_directions: false }));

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
      if (measure.acc) {
        measure.acc.events.forEach((ev, ei) => {
          const note = other[ei];
          const el = (note.getSVGElement && note.getSVGElement()) || (note.attrs && note.attrs.el) || null;
          if (el && !ev.rest) el.classList.add('pv-note');
          accRefs[mi][ei] = { el, note, system: s, x: note.getAbsoluteX ? note.getAbsoluteX() : x };
          if (ev.tie) pendingTies.push([mi, ei, 1]);
        });
      }

      systemOf[mi] = s;
      if (first) systemEdges[s] = { left: startX, right: x + width, y, trebleBottom: treble.getYForLine(4), bassTop: bass.getYForLine(0), notes: [] };
      else systemEdges[s].right = x + width;
      const melodyStaff = measure.hand === 'R' ? 'T' : 'B';
      active.forEach((note) => systemEdges[s].notes.push({ note, staff: melodyStaff }));
      if (measure.acc) other.forEach((note) => systemEdges[s].notes.push({ note, staff: melodyStaff === 'T' ? 'B' : 'T' }));
      boxes[mi] = { x: first ? startX - 6 : x, y: y + 32, w: first ? x + width - startX + 6 : width, h: gap + 56 };
      x += width;
      if (!measure.pickup) barNumber++;
    });
  });

  // ties (a tie across a line break is drawn as two half ties)
  for (const [mi, ei, acc] of pendingTies) {
    const refs = acc ? accRefs : noteRefs;
    const list = (m) => (acc ? measures[m].acc && measures[m].acc.events : measures[m].events) || [];
    const from = refs[mi][ei];
    let toM = mi;
    let toE = ei + 1;
    if (toE >= list(mi).length) {
      toM = mi + 1;
      toE = 0;
    }
    const to = refs[toM] && refs[toM][toE];
    if (!to) continue;
    const idx = Array.from({ length: acc ? list(mi)[ei].chord.length : 1 }, (_, i) => i);
    if (from.system === to.system) {
      new VF.StaveTie({ first_note: from.note, last_note: to.note, first_indices: idx, last_indices: idx }).setContext(ctx).draw();
    } else {
      new VF.StaveTie({ first_note: from.note, last_note: null, first_indices: idx, last_indices: idx }).setContext(ctx).draw();
      new VF.StaveTie({ first_note: null, last_note: to.note, first_indices: idx, last_indices: idx }).setContext(ctx).draw();
    }
  }

  if (ex) drawExpression(VF, ctx, svg, ex, refOf, systemEdges, gap);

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
      for (const r of refs) {
        const ref = refOf(r);
        if (!ref || !ref.el) continue;
        ref.el.classList.remove('n-ok', 'n-warn', 'n-bad', 'n-dim');
        if (cls) ref.el.classList.add(cls);
      }
    },
    setCurrent(refs) {
      svg.querySelectorAll('.n-current').forEach((el) => el.classList.remove('n-current'));
      if (!refs) return;
      for (const r of refs) {
        const ref = refOf(r);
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
      const ref = refOf(refs[0]);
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
      t.setAttribute('y', top + ref.system * systemHeight + gap + 109);
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('class', `pv-mark ${cls || ''}`);
      t.textContent = text;
      markLayer.appendChild(t);
    },
    // fade (or restore) every note of one bar - used by the look-ahead trainer
    fadeMeasure(mi, on) {
      for (const ref of [...(noteRefs[mi] || []), ...(accRefs[mi] || [])]) if (ref && ref.el) ref.el.classList.toggle('n-faded', on);
    },
    clear() {
      svg.querySelectorAll('.pv-note, .vf-stavenote').forEach((el) => el.classList.remove(...STATE_CLASSES, 'n-faded'));
      while (markLayer.firstChild) markLayer.removeChild(markLayer.firstChild);
      barBand.setAttribute('visibility', 'hidden');
    },
  };
}

// Dynamics and hairpins sit between the staves (they apply to both hands); slurs follow the
// melody and are split at line breaks.
function drawExpression(VF, ctx, svg, ex, refOf, edges, gap) {
  // the middle of the free space between the staves over [x0, x1], allowing for notes that
  // reach into it (low right-hand notes, high left-hand chords)
  const boxes = edges.map((e) => e.notes.map(({ note, staff }) => {
    try {
      const b = note.getBoundingBox();
      return b ? { staff, x0: b.getX(), x1: b.getX() + b.getW(), y0: b.getY(), y1: b.getY() + b.getH() } : null;
    } catch (err) {
      return null;
    }
  }).filter(Boolean));
  const midY = (sys, x0, x1 = x0 + 18) => {
    const e = edges[sys];
    let low = e.trebleBottom;
    let high = e.bassTop;
    for (const b of boxes[sys]) {
      if (b.x1 < x0 - 2 || b.x0 > x1 + 2) continue;
      if (b.staff === 'T') low = Math.max(low, Math.min(b.y1, e.bassTop - 14));
      else high = Math.min(high, Math.max(b.y0, e.trebleBottom + 14));
    }
    return (low + high) / 2;
  };
  void gap;
  const noteX = (ref) => {
    const r = refOf(ref);
    if (!r) return null;
    try {
      return { x: r.note.getAbsoluteX(), w: r.note.getGlyphWidth ? r.note.getGlyphWidth() : 10, sys: r.system, note: r.note };
    } catch (e) {
      return null;
    }
  };
  const dynAt = new Map();
  for (const d of ex.dynamics) {
    const p = noteX(d.ref);
    if (!p) continue;
    const t = SVG_TEXT(svg, p.x - 2, midY(p.sys, p.x - 2, p.x + 8 * d.mark.length) + 5, d.mark, 'pv-dyn');
    let w = 8 * d.mark.length;
    try {
      w = t.getBBox().width || w;
    } catch (e) {
      /* not laid out */
    }
    dynAt.set(d.ref.join(':'), p.x - 2 + w + 4);
  }
  const hairpin = (x0, x1, sys, type) => {
    if (x1 - x0 < 10) return;
    const y = midY(sys, x0, x1);
    const h = 4.5;
    const path = document.createElementNS(SVG_NS, 'path');
    const d = type === 'cresc' ? `M${x1},${y - h} L${x0},${y} L${x1},${y + h}` : `M${x0},${y - h} L${x1},${y} L${x0},${y + h}`;
    path.setAttribute('d', d);
    path.setAttribute('class', 'pv-hairpin');
    svg.appendChild(path);
  };
  for (const hp of ex.hairpins) {
    const a = noteX(hp.from);
    const b = noteX(hp.to);
    if (!a || !b) continue;
    const start = Math.max(a.x, dynAt.get(hp.from.join(':')) || -Infinity);
    const endLimit = (ref, p) => {
      const nextDyn = ex.dynamics.find((d) => d.ref.join(':') === ref.join(':'));
      return nextDyn ? p.x - 6 : p.x + p.w + 4;
    };
    if (a.sys === b.sys) hairpin(start, endLimit(hp.to, b), a.sys, hp.type);
    else {
      hairpin(start, edges[a.sys].right - 6, a.sys, hp.type);
      hairpin(edges[b.sys].left, endLimit(hp.to, b), b.sys, hp.type);
    }
  }
  for (const sl of ex.slurs) {
    const pts = sl.notes.map(noteX).filter(Boolean);
    const groups = [];
    for (const p of pts) {
      const g = groups[groups.length - 1];
      if (g && g[0].sys === p.sys) g.push(p);
      else groups.push([p]);
    }
    for (const g of groups) {
      if (g.length < 2) continue;
      const first = g[0].note;
      const last = g[g.length - 1].note;
      const downs = g.filter((p) => p.note.getStemDirection() === VF.Stem.DOWN).length;
      const above = downs * 2 >= g.length;
      const pos = (n) => ((n.getStemDirection() === VF.Stem.UP) === !above ? VF.Curve.Position.NEAR_HEAD : VF.Curve.Position.NEAR_TOP);
      const invert = (first.getStemDirection() === VF.Stem.UP) === above;
      try {
        new VF.Curve(first, last, { position: pos(first), position_end: pos(last), invert, cps: [{ x: 0, y: 10 }, { x: 0, y: 10 }], thickness: 1.6 }).setContext(ctx).draw();
      } catch (e) {
        /* a slur VexFlow cannot place is left out */
      }
    }
  }
}
