// Engraving: draws a score on a grand staff with VexFlow (loaded as the global `Vex`)
// and returns handles for highlighting individual notes.
//
// VexFlow places the staves, notes, beams, rests and articulations. Everything that has to
// steer around them - ties, slurs, dynamics, hairpins and the tempo mark - is drawn here from
// the measured outlines of what VexFlow drew, so marks never sit on top of notes. When the
// marks between the hands need more room than a system has, the system is drawn again with
// its staves further apart.

import { DURATIONS, keyInfo, meterInfo, pitchVex } from './theory.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const INK = '#000';
const SERIF = "'Times New Roman', Times, serif";

function eventWidth(ev) {
  const t = ev.ticks;
  const base = t >= 96 ? 40 : t >= 72 ? 36 : t >= 48 ? 30 : t >= 36 ? 28 : t >= 24 ? 24 : t >= 16 ? 20 : 19;
  return base + (ev.chromatic ? 8 : 0) + (ev.clef ? 18 : 0);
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
  if (meter.den === 2) return [new VF.Fraction(1, 2)];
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
const LINE0 = 40; // a VexFlow stave's top line sits this far below its y

// ------------------------------------------------------------------ geometry helpers

function svgEl(parent, tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.appendChild(el);
  return el;
}

// outline of a drawn element as { x0, x1, y0, y1 } (null when it cannot be measured)
function box(el) {
  try {
    const b = el.getBBox();
    if (!b || !(b.width >= 0)) return null;
    return { x0: b.x, x1: b.x + b.width, y0: b.y, y1: b.y + b.height };
  } catch (e) {
    return null;
  }
}

// A beam is a slanted band; its bounding box would wall off everything under the slope, so
// it is measured as thin vertical slices instead.
function beamBoxes(path) {
  const nums = (path.getAttribute('d') || '').match(/-?\d*\.?\d+/g);
  const fallback = () => {
    const b = box(path);
    return b ? [b] : [];
  };
  if (!nums || nums.length < 8) return fallback();
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([+nums[i], +nums[i + 1]]);
  const xa = Math.min(...pts.map((p) => p[0]));
  const xb = Math.max(...pts.map((p) => p[0]));
  if (xb - xa < 2) return fallback();
  const L = pts.filter((p) => Math.abs(p[0] - xa) < 0.6).map((p) => p[1]);
  const R = pts.filter((p) => Math.abs(p[0] - xb) < 0.6).map((p) => p[1]);
  if (!L.length || !R.length) return fallback();
  const lt = Math.min(...L);
  const lb = Math.max(...L);
  const rt = Math.min(...R);
  const rb = Math.max(...R);
  const n = Math.max(1, Math.ceil((xb - xa) / 5));
  const out = [];
  for (let i = 0; i < n; i++) {
    const u0 = i / n;
    const u1 = (i + 1) / n;
    out.push({
      x0: xa + (xb - xa) * u0,
      x1: xa + (xb - xa) * u1,
      y0: Math.min(lt + (rt - lt) * u0, lt + (rt - lt) * u1),
      y1: Math.max(lb + (rb - lb) * u0, lb + (rb - lb) * u1),
    });
  }
  return out;
}

// Every drawn shape under `root`, as obstacles for the marks drawn later.
function inkBoxes(root) {
  const out = [];
  root.querySelectorAll('path, rect, text').forEach((leaf) => {
    if (leaf.closest('.vf-beam')) out.push(...beamBoxes(leaf));
    else {
      const b = box(leaf);
      if (b) out.push({ x0: b.x0 - 0.6, x1: b.x1 + 0.6, y0: b.y0 - 0.4, y1: b.y1 + 0.4 });
    }
  });
  return out;
}

// Arcs (ties and slurs): a cubic curve from p0 to p3 bowing `H` units to the side `dir`
// (-1 above, +1 below), drawn as a crescent that is thickest in the middle.
function arcControls(p0, p3, dir, H) {
  const k = H / 0.75; // the curve's largest deviation from its chord is 3/4 of this
  return [
    [p0[0] + (p3[0] - p0[0]) * 0.2, p0[1] + (p3[1] - p0[1]) * 0.2 + dir * k],
    [p0[0] + (p3[0] - p0[0]) * 0.8, p0[1] + (p3[1] - p0[1]) * 0.8 + dir * k],
  ];
}

function bez(p0, c1, c2, p3, t) {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return [a * p0[0] + b * c1[0] + c * c2[0] + d * p3[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p3[1]];
}

function arcYAt(p0, p3, dir, H, x) {
  const [c1, c2] = arcControls(p0, p3, dir, H);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (bez(p0, c1, c2, p3, mid)[0] < x) lo = mid;
    else hi = mid;
  }
  return bez(p0, c1, c2, p3, (lo + hi) / 2)[1];
}

const fmt = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;

function drawArc(parent, p0, p3, dir, H, thick, cls) {
  const [c1, c2] = arcControls(p0, p3, dir, H);
  const [d1, d2] = arcControls(p0, p3, dir, Math.max(0, H - thick));
  svgEl(parent, 'path', {
    d: `M${fmt(p0)} C${fmt(c1)} ${fmt(c2)} ${fmt(p3)} C${fmt(d2)} ${fmt(d1)} ${fmt(p0)} Z`,
    fill: INK,
    stroke: INK,
    'stroke-width': 0.45,
    'stroke-linejoin': 'round',
    class: cls,
  });
  // its outline, for the marks placed after it
  const out = [];
  const n = 14;
  let prev = p0;
  for (let i = 1; i <= n; i++) {
    const q = bez(p0, c1, c2, p3, i / n);
    out.push({ x0: Math.min(prev[0], q[0]), x1: Math.max(prev[0], q[0]), y0: Math.min(prev[1], q[1]) - 1.2, y1: Math.max(prev[1], q[1]) + 1.2 });
    prev = q;
  }
  return out;
}

// Shape an arc so that it clears every obstacle between its ends: raise it in the middle,
// or lift an end when the obstacle is near that end.
function fitArc(p0, p3, dir, obstacles, { H, Hmax, clear = 2.6, lockStart = false, lockEnd = false }) {
  p0 = [...p0];
  p3 = [...p3];
  const dx = p3[0] - p0[0];
  const rel = obstacles.filter((o) => o.x1 > p0[0] + 0.5 && o.x0 < p3[0] - 0.5);
  for (let it = 0; it < 90; it++) {
    let worst = 0;
    let at = 0.5;
    for (const o of rel) {
      for (const x of [o.x0, (o.x0 + o.x1) / 2, o.x1]) {
        if (x <= p0[0] + 0.3 || x >= p3[0] - 0.3) continue;
        const y = arcYAt(p0, p3, dir, H, x);
        const v = dir < 0 ? y - (o.y0 - clear) : o.y1 + clear - y;
        if (v > worst) {
          worst = v;
          at = (x - p0[0]) / dx;
        }
      }
    }
    if (worst <= 0.05) break;
    const step = Math.min(worst, 3) + 0.3;
    if (at < 0.2 && !lockStart) p0[1] += dir * step;
    else if (at > 0.8 && !lockEnd) p3[1] += dir * step;
    else if (H < Hmax) H = Math.min(Hmax, H + step);
    else {
      if (!lockStart) p0[1] += dir * step * 0.7;
      if (!lockEnd) p3[1] += dir * step * 0.7;
      if (lockStart && lockEnd) break;
    }
  }
  return { p0, p3, H };
}

const DYN_GLYPH = { p: 'dynamicPiano', m: 'dynamicMezzo', f: 'dynamicForte', s: 'dynamicSforzando', z: 'dynamicZ', r: 'dynamicRinforzando' };
const DYN_PT = 36; // dynamics in the music font, close to its full size as engravers set them

// Draws `renderScore`'s picture of the score to fit a box of availWidth x availHeight CSS pixels.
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
  // articulation marks by note, attached once beaming has settled the stem directions
  const artic = new Map();
  for (const a of ex ? ex.artics : []) artic.set(a.ref.join(':'), a.type);

  // candidate layouts: line lengths that divide the piece evenly, so phrases line up (or,
  // when the bar count allows few of those, lines whose last one is at least half full)
  const fullBars = measures.filter((m) => !m.pickup).length;
  const evenly = (n) => fullBars % n === 0;
  const candidates = [8, 7, 6, 5, 4, 3, 2, 1].filter((n) => n === 1 || (n <= fullBars && (evenly(n) || fullBars % n >= Math.ceil(n / 2)))).map((perLine) => {
    const plan = planSystems(measures, perLine);
    const need = Math.max(...plan.map((sys, i) => sys.reduce((sum, m) => sum + mins[m], 0) + leadBase + (i === 0 ? timeWidth : 0) + 2 * margin));
    const loose = Math.max(...plan.map((sys, i) => sys.reduce((sum, m) => sum + mins[m], 0) * 1.9 + leadBase + (i === 0 ? timeWidth : 0) + 2 * margin));
    const h = top + plan.length * systemHeight + 6;
    const zW = Math.min(maxZoom, cssWidth / need);
    const zH = availHeight > 0 ? availHeight / h : Infinity;
    return { perLine, plan, need, loose, h, zW, zFit: Math.min(zW, zH), even: evenly(perLine) && (perLine > 1 || fullBars <= 2) };
  });
  const merit = (c) => c.zFit * (c.even ? 1 : 0.85);
  let pick = candidates.reduce((a, b) => (merit(b) > merit(a) + 1e-6 ? b : a));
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
  const usual = Math.max(...systems.map((sys) => sys.filter((m) => !measures[m].pickup).length));

  // First pass at the standard spacing; if marks between the staves (or the tempo mark over
  // the first notes) need more room, the piece is drawn again with that room added.
  let eng = engrave(systems.map(() => 0), 0);
  const { extra, lift } = eng.needs;
  if (lift > 0.5 || extra.some((e) => e > 0.5)) {
    const extraR = extra.map((e) => (e > 0.5 ? Math.ceil(e + 2) : 0));
    const liftR = lift > 0.5 ? Math.ceil(lift + 2) : 0;
    const h = top + liftR + systems.length * systemHeight + extraR.reduce((a, b) => a + b, 0) + 6;
    if (fits) zoom = Math.min(pick.zW, availHeight > 0 ? availHeight / h : Infinity);
    eng = engrave(extraR, liftR);
  }
  const { svg, noteRefs, accRefs, refOf, boxes, systemOf, sysY, sysGap, pxWidth, pxHeight } = eng;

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
      return Math.max(0, (sys === 0 ? 0 : sysY[sys] - 6) * zoom);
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
        const bb = ref.el.getBBox();
        bx = bb.x + bb.width / 2;
      } catch (e) {
        bx = ref.x;
      }
      const t = document.createElementNS(SVG_NS, 'text');
      t.setAttribute('x', bx);
      t.setAttribute('y', sysY[ref.system] + sysGap[ref.system] + 109);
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

  // ---------------------------------------------------------------- one full drawing
  // extra[s]: units added between the staves of system s; lift: units added above the piece
  function engrave(extra, lift) {
    container.innerHTML = '';
    const sysGap = systems.map((_, s) => gap + extra[s]);
    const sysY = [];
    let yy = top + lift;
    systems.forEach((_, s) => {
      sysY[s] = yy;
      yy += systemHeight + extra[s];
    });
    const height = yy + 6;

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

    const noteRefs = measures.map(() => []); // [measure][event] -> { el, note, system, staff }
    const accRefs = measures.map(() => []); // the same for the accompanying hand
    const refOf = (ref) => (ref[2] ? accRefs : noteRefs)[ref[0]] && (ref[2] ? accRefs : noteRefs)[ref[0]][ref[1]];
    const edges = []; // [system] -> { left, right } x range of the notes area
    const boxes = []; // [measure] -> { x, y, w, h } of the bar on the grand staff
    const systemOf = []; // [measure] -> system index
    const handGroups = systems.map(() => ({ T: [], B: [] })); // drawn notes, by system and staff
    const barNumbers = [];
    const pendingTies = [];
    let tempoAt = null;
    let barNumber = 1; // an upbeat bar is not counted
    // Each staff's clef as the music reaches it: an event may carry `clef`, switching its
    // staff from that note on (until switched again).
    const clefNow = { T: 'treble', B: 'bass' };
    const eventsOnStaff = (m, st) => ((m.hand === 'R') === (st === 'T') ? m.events : m.acc ? m.acc.events : []);
    const clefAtStart = []; // [measure] -> { T, B } before its first note
    {
      const cur = { ...clefNow };
      measures.forEach((m, mi) => {
        clefAtStart[mi] = { ...cur };
        for (const st of ['T', 'B']) for (const ev of eventsOnStaff(m, st)) if (ev.clef) cur[st] = ev.clef;
      });
    }
    // a staff whose clef changes right at the start of bar mi
    const clefAtBar = (mi, st) => {
      const e = measures[mi] && eventsOnStaff(measures[mi], st)[0];
      return e && e.clef && e.clef !== clefAtStart[mi][st] ? e.clef : null;
    };

    systems.forEach((sys, s) => {
      const y = sysY[s];
      const g = sysGap[s];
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
        const bass = new VF.Stave(x, y + g, width);
        const melodyStaff = measure.hand === 'R' ? 'T' : 'B';
        const otherStaff = melodyStaff === 'T' ? 'B' : 'T';
        const eventsOn = { [melodyStaff]: measure.events, [otherStaff]: measure.acc ? measure.acc.events : [] };
        // a system opens with each staff's current clef (or the one its first note switches to)
        const openClef = (st) => (eventsOn[st][0] && eventsOn[st][0].clef) || clefNow[st];
        if (first) {
          treble.addClef(openClef('T')).addKeySignature(key.vex);
          bass.addClef(openClef('B')).addKeySignature(key.vex);
          if (s === 0) {
            treble.addTimeSignature(meter.key);
            bass.addTimeSignature(meter.key);
          } else if (barNumber > 1) {
            barNumbers.push({ x: x + 3, y: y + LINE0 - 9, n: barNumber });
          }
        }
        if (last) {
          treble.setEndBarType(VF.Barline.type.END);
          bass.setEndBarType(VF.Barline.type.END);
        }
        // a change of clef at the next barline is printed before it (also as the courtesy
        // clef at the end of a line)
        let endClefRoom = 0;
        for (const [st, stave] of [['T', treble], ['B', bass]]) {
          const c = clefAtBar(mi + 1, st);
          if (c) {
            stave.addEndClef(c, 'small');
            endClefRoom = 18;
          }
        }
        treble.setContext(ctx).draw();
        bass.setContext(ctx).draw();
        if (first && s === 0) {
          const ts = svg.querySelector('.vf-timesignature');
          const tb = ts && box(ts);
          tempoAt = tb ? tb.x0 : x + leadBase - 6;
        }
        if (first) {
          new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.BRACE).setContext(ctx).draw();
          new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(ctx).draw();
        }
        new VF.StaveConnector(treble, bass).setType(last ? VF.StaveConnector.type.BOLD_DOUBLE_RIGHT : VF.StaveConnector.type.SINGLE_RIGHT).setContext(ctx).draw();

        // a clef change inside the bar is a small clef just before the note it applies to
        const clefChange = (st, ev, ei, ticks) => {
          if (!ev.clef || ev.clef === clefNow[st]) return;
          clefNow[st] = ev.clef;
          // (at the start of a bar it was printed before the barline, or opens the line)
          if (ei > 0) ticks.push(new VF.ClefNote(ev.clef, 'small'));
        };

        // active hand's notes (a melody event may be a chord)
        const active = [];
        const activeTicks = [];
        const tuplets = [];
        let run = [];
        measure.events.forEach((ev, ei) => {
          clefChange(melodyStaff, ev, ei, activeTicks);
          const d = DURATIONS[ev.ticks];
          const dur = d.vex + (d.dots ? 'd' : '') + (ev.rest ? 'r' : '');
          const keys = ev.rest ? null : ev.chord && ev.chord.length > 1 ? ev.chord.map(pitchVex) : [pitchVex(ev.pitch)];
          const note = ev.rest
            ? new VF.StaveNote({ keys: [ev.ticks >= 192 ? 'd/5' : 'b/4'], duration: dur })
            : new VF.StaveNote({ keys, duration: dur, clef: clefNow[melodyStaff], auto_stem: true });
          if (d.dots) VF.Dot.buildAndAttach([note], { all: true });
          active.push(note);
          activeTicks.push(note);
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
        const otherTicks = [];
        if (measure.acc) {
          other = measure.acc.events.map((ev, ei) => {
            clefChange(otherStaff, ev, ei, otherTicks);
            const d = DURATIONS[ev.ticks];
            const dur = d.vex + (d.dots ? 'd' : '') + (ev.rest ? 'r' : '');
            const keys = ev.rest ? null : ev.chord && ev.chord.length ? ev.chord.map(pitchVex) : [pitchVex(ev.pitch)];
            const note = ev.rest
              ? new VF.StaveNote({ keys: ['b/4'], duration: dur })
              : new VF.StaveNote({ keys, duration: dur, clef: clefNow[otherStaff], auto_stem: true });
            if (d.dots) VF.Dot.buildAndAttach([note], { all: true });
            otherTicks.push(note);
            return note;
          });
        } else {
          const restDur = measure.pickup ? DURATIONS[measure.ticks] : null;
          const idle = restDur
            ? new VF.StaveNote({ keys: ['b/4'], duration: `${restDur.vex}${restDur.dots ? 'd' : ''}r` })
            : new VF.StaveNote({ keys: ['d/5'], duration: 'wr', align_center: true });
          if (restDur && restDur.dots) VF.Dot.buildAndAttach([idle], { all: true });
          other = [idle];
          otherTicks.push(idle);
        }

        const voiceOpts = { num_beats: meter.num, beat_value: meter.den };
        const vActive = new VF.Voice(voiceOpts).setMode(VF.Voice.Mode.SOFT).addTickables(activeTicks);
        const vIdle = new VF.Voice(voiceOpts).setMode(VF.Voice.Mode.SOFT).addTickables(otherTicks);
        VF.Accidental.applyAccidentals([vActive], key.vex);
        if (measure.acc) VF.Accidental.applyAccidentals([vIdle], key.vex);
        const beamsA = VF.Beam.generateBeams(active, { groups: beamGroups(VF, meter), beam_rests: false, maintain_stem_directions: false });
        const beamsO = measure.acc ? VF.Beam.generateBeams(other, { groups: beamGroups(VF, meter), beam_rests: false, maintain_stem_directions: false }) : [];
        // Beaming can turn stems over, so articulations (on the notehead side) and tuplet
        // numbers (on the stem side) are placed only now.
        const articulate = (events, notes, tag) => events.forEach((ev, ei) => {
          const art = !ev.rest && artic.get(`${mi}:${ei}${tag}`);
          if (!art) return;
          // (a note that ties onward keeps the notehead side free for the tie)
          const headBelow = (notes[ei].getStemDirection() === VF.Stem.UP) !== !!ev.tie;
          notes[ei].addModifier(new VF.Articulation(art).setPosition(headBelow ? VF.Modifier.Position.BELOW : VF.Modifier.Position.ABOVE), 0);
        });
        articulate(measure.events, active, '');
        if (measure.acc) articulate(measure.acc.events, other, ':1');
        for (const t of tuplets) {
          const n = t.getNotes().find((nt) => !nt.isRest()) || t.getNotes()[0];
          t.setTupletLocation(n.getStemDirection() === VF.Stem.UP ? VF.Tuplet.LOCATION_TOP : VF.Tuplet.LOCATION_BOTTOM);
        }

        const startX = Math.max(treble.getNoteStartX(), bass.getNoteStartX());
        treble.setNoteStartX(startX);
        bass.setNoteStartX(startX);
        const room = Math.max(40, x + width - startX - 14 - endClefRoom);
        new VF.Formatter().joinVoices([vActive]).joinVoices([vIdle]).format([vActive, vIdle], room);
        const gA = ctx.openGroup('pvhand');
        vActive.draw(ctx, melodyStaff === 'T' ? treble : bass);
        beamsA.forEach((b) => b.setContext(ctx).draw());
        tuplets.forEach((t) => {
          const notes = t.getNotes();
          const beamed = notes.every((n) => n.hasBeam());
          t.setBracketed(!beamed);
          const tg = ctx.openGroup('pvtuplet');
          t.setContext(ctx).draw();
          ctx.closeGroup();
          if (!beamed) return;
          // a beamed triplet's number sits just beyond the middle of its beam
          const tb = box(tg);
          const ends = [notes[0], notes[notes.length - 1]].map((n) => {
            const e = n.getStemExtents();
            const up = n.getStemDirection() === VF.Stem.UP;
            return [n.getStemX(), up ? Math.min(e.topY, e.baseY) : Math.max(e.topY, e.baseY), up];
          });
          if (!tb || ends[1][0] - ends[0][0] < 1) return;
          const cx = (tb.x0 + tb.x1) / 2;
          const beamY = ends[0][1] + ((ends[1][1] - ends[0][1]) * (cx - ends[0][0])) / (ends[1][0] - ends[0][0]);
          const dy = ends[0][2] ? beamY - 3.5 - tb.y1 : beamY + 3.5 - tb.y0;
          tg.setAttribute('transform', `translate(0 ${dy.toFixed(2)})`);
        });
        ctx.closeGroup();
        const gO = ctx.openGroup('pvhand');
        vIdle.draw(ctx, otherStaff === 'T' ? treble : bass);
        beamsO.forEach((b) => b.setContext(ctx).draw());
        ctx.closeGroup();
        handGroups[s][melodyStaff].push(gA);
        handGroups[s][otherStaff].push(gO);

        const elOf = (note) => (note.getSVGElement && note.getSVGElement()) || (note.attrs && note.attrs.el) || null;
        measure.events.forEach((ev, ei) => {
          const note = active[ei];
          const el = elOf(note);
          if (el && !ev.rest) el.classList.add('pv-note');
          noteRefs[mi][ei] = { el, note, system: s, staff: melodyStaff, x: note.getAbsoluteX ? note.getAbsoluteX() : x };
          if (ev.tie) pendingTies.push([mi, ei]);
        });
        if (measure.acc) {
          measure.acc.events.forEach((ev, ei) => {
            const note = other[ei];
            const el = elOf(note);
            if (el && !ev.rest) el.classList.add('pv-note');
            accRefs[mi][ei] = { el, note, system: s, staff: otherStaff, x: note.getAbsoluteX ? note.getAbsoluteX() : x };
            if (ev.tie) pendingTies.push([mi, ei, 1]);
          });
        }

        systemOf[mi] = s;
        if (first) edges[s] = { left: startX, right: x + width, y };
        else edges[s].right = x + width;
        boxes[mi] = { x: first ? startX - 6 : x, y: y + 32, w: first ? x + width - startX + 6 : width, h: g + 56 };
        x += width;
        if (!measure.pickup) barNumber++;
      });
    });

    // ---- measured outlines of everything drawn so far, per system and staff
    const obs = handGroups.map((hg) => ({ T: hg.T.flatMap(inkBoxes), B: hg.B.flatMap(inkBoxes) }));
    const staffLines = (s) => ({ tTop: sysY[s] + LINE0, tBot: sysY[s] + LINE0 + 40, bTop: sysY[s] + sysGap[s] + LINE0, bBot: sysY[s] + sysGap[s] + LINE0 + 40 });
    const layer = svgEl(svg, 'g', { class: 'pv-curves' });

    const infoOf = (ref) => {
      if (ref.info) return ref.info;
      const el = ref.el;
      let heads = [];
      let stem = null;
      const others = [];
      if (el) {
        // (VexFlow draws a note's dots and articulations inside its notehead group, after
        // the head itself)
        const headPaths = [...el.querySelectorAll('.vf-notehead')].map((g) => g.querySelector('path')).filter(Boolean);
        heads = headPaths.map(box).filter(Boolean).sort((a, b) => a.y0 - b.y0);
        el.querySelectorAll('path, rect, text').forEach((leaf) => {
          if (leaf.closest('.vf-stem') || headPaths.includes(leaf)) return;
          const b = box(leaf);
          if (b) others.push(b);
        });
      }
      const head = heads.length ? { x0: Math.min(...heads.map((h) => h.x0)), x1: Math.max(...heads.map((h) => h.x1)), y0: heads[0].y0, y1: heads[heads.length - 1].y1 } : null;
      let dir = 0; // -1 stem up, +1 stem down, 0 no stem
      // (a beamed note's stem is drawn with its beam, outside the note's group, so the stem
      // is taken from VexFlow rather than from the drawing)
      try {
        const n = ref.note;
        if (head && n.hasStem() && n.getDuration() !== 'w') {
          const ext = n.getStemExtents();
          const sx = n.getStemX();
          const y0 = Math.min(ext.topY, ext.baseY);
          const y1 = Math.max(ext.topY, ext.baseY);
          if (y1 - y0 > 3) {
            stem = { x0: sx - 0.75, x1: sx + 0.75, y0, y1 };
            dir = n.getStemDirection() === VF.Stem.UP ? -1 : 1;
          }
        }
      } catch (e) {
        stem = null;
      }
      ref.info = { heads, head, stem, dir, others };
      return ref.info;
    };

    // ---- ties: away from the stem; in a chord the upper notes tie upwards, the lower ones down
    const tieBoxes = [];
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
      if (!from || !to) continue;
      from.tieTo = to;
      const A = infoOf(from);
      const B = infoOf(to);
      if (!A.heads.length || !B.heads.length) continue;
      const n = Math.min(A.heads.length, B.heads.length);
      const sameSystem = from.system === to.system;
      const dotted = !!DURATIONS[list(mi)[ei].ticks].dots;
      for (let i = 0; i < n; i++) {
        const hA = A.heads[i];
        const hB = B.heads[i];
        const mid = (n - 1) / 2;
        // (a note without a stem ties the way it would if it had one)
        const lines = staffLines(from.system);
        const middle = from.staff === 'T' ? lines.tTop + 20 : lines.bTop + 20;
        const stemDir = A.dir || ((hA.y0 + hA.y1) / 2 < middle - 0.5 ? 1 : -1);
        const dir = i < mid ? -1 : i > mid ? 1 : stemDir < 0 ? 1 : -1;
        let p0;
        let p3;
        if (n === 1) {
          // a single note: the tie hugs the outside of the noteheads
          const yA = dir < 0 ? hA.y0 - 1.6 : hA.y1 + 1.6;
          const yB = dir < 0 ? hB.y0 - 1.6 : hB.y1 + 1.6;
          p0 = [hA.x0 + (hA.x1 - hA.x0) * 0.62, yA];
          p3 = [hB.x0 + (hB.x1 - hB.x0) * 0.38, yB];
        } else {
          // in a chord: between the noteheads (after any dots)
          const cA = (hA.y0 + hA.y1) / 2 + dir * 2.4;
          const cB = (hB.y0 + hB.y1) / 2 + dir * 2.4;
          let x0 = hA.x1 + 1.6;
          if (dotted) {
            const dots = A.others.filter((o) => o.x0 > hA.x1 - 0.5 && o.x0 < hA.x1 + 9 && o.x1 - o.x0 < 6);
            if (dots.length) x0 = Math.max(...dots.map((o) => o.x1)) + 1.6;
          }
          p0 = [x0, cA];
          p3 = [hB.x0 - 1.6, cB];
        }
        const staff = from.staff;
        const drawTie = (q0, q3, sys) => {
          const len = q3[0] - q0[0];
          if (len < 4) return;
          const H = Math.max(2.6, Math.min(7.5, len * 0.12 + 1));
          tieBoxes.push({ s: sys, staff, list: drawArc(layer, q0, q3, dir, H, 1.5, 'pv-tie') });
        };
        if (sameSystem) drawTie(p0, p3, from.system);
        else {
          drawTie(p0, [edges[from.system].right - 2, p0[1]], from.system);
          drawTie([edges[to.system].left - 6, p3[1]], p3, to.system);
        }
      }
    }
    for (const t of tieBoxes) obs[t.s][t.staff].push(...t.list);

    // ---- slurs: on the notehead side, or above when the stems go both ways
    if (ex) {
      for (const sl of ex.slurs) {
        const pts = sl.notes.map((r) => refOf(r)).filter((r) => r && r.el);
        // a slur ending on a tied note runs on to the end of the tie
        for (let guard = 0; pts.length && pts[pts.length - 1].tieTo && guard < 4; guard++) pts.push(pts[pts.length - 1].tieTo);
        const groups = [];
        for (const p of pts) {
          const g = groups[groups.length - 1];
          if (g && g.refs[0].system === p.system && g.refs[0].staff === p.staff) g.refs.push(p);
          else groups.push({ refs: [p] });
        }
        groups.forEach((g, gi) => {
          const contFrom = gi > 0 && groups[gi - 1].refs[0].system !== g.refs[0].system && groups[gi - 1].refs[0].staff === g.refs[0].staff;
          const contTo = gi < groups.length - 1 && groups[gi + 1].refs[0].system !== g.refs[0].system && groups[gi + 1].refs[0].staff === g.refs[0].staff;
          if (g.refs.length < 2 && !contFrom && !contTo) return;
          drawSlur(g.refs, contFrom, contTo);
        });
      }
    }

    function slurEnd(info, dir, staffObs) {
      const h = info.head;
      if (info.stem && info.dir === dir) {
        // the slur passes the stem's end: clear the stem, its flag and any beam there
        const x = (info.stem.x0 + info.stem.x1) / 2;
        let y = dir < 0 ? info.stem.y0 : info.stem.y1;
        for (const o of staffObs) {
          if (o.x1 < x - 2.5 || o.x0 > x + 2.5) continue;
          if (dir < 0 && o.y1 > y - 14 && o.y0 < y + 2) y = Math.min(y, o.y0);
          if (dir > 0 && o.y0 < y + 14 && o.y1 > y - 2) y = Math.max(y, o.y1);
        }
        return [x, y + dir * 4];
      }
      // at the notehead, outside any staccato, tenuto, accent or tie on that side
      const x = (h.x0 + h.x1) / 2;
      let y = dir < 0 ? h.y0 : h.y1;
      for (let pass = 0; pass < 3; pass++) {
        for (const o of staffObs) {
          if (o.x1 < h.x0 + 1 || o.x0 > h.x1 - 1) continue;
          if (dir < 0 && o.y1 <= h.y0 + 2 && o.y1 > y - 5) y = Math.min(y, o.y0);
          if (dir > 0 && o.y0 >= h.y1 - 2 && o.y0 < y + 5) y = Math.max(y, o.y1);
        }
      }
      return [x, y + dir * 4];
    }

    function drawSlur(refs, contFrom, contTo) {
      const s = refs[0].system;
      const staffObs = obs[s][refs[0].staff];
      const infos = refs.map(infoOf).filter((i) => i.head);
      if (!infos.length) return;
      const dirs = infos.filter((i) => i.stem).map((i) => i.dir);
      const allUp = dirs.length && dirs.every((d) => d < 0);
      const dir = allUp ? 1 : -1;
      let p0 = slurEnd(infos[0], dir, staffObs);
      let p3 = slurEnd(infos[infos.length - 1], dir, staffObs);
      if (infos.length === 1) {
        if (contFrom) p0 = [edges[s].left - 4, p3[1]];
        else p3 = [edges[s].right - 2, p0[1]];
      } else {
        if (contFrom) p0 = [edges[s].left - 4, p0[1]];
        if (contTo) p3 = [edges[s].right - 2, p3[1]];
      }
      const dx = p3[0] - p0[0];
      if (dx < 6) return;
      const H0 = Math.max(4.5, Math.min(14, 3 + dx * 0.05));
      const Hmax = Math.max(8, Math.min(28, dx * 0.22));
      const fit = fitArc(p0, p3, dir, staffObs, { H: H0, Hmax });
      const thick = Math.min(2.1, 1.3 + dx / 220);
      obs[s][refs[0].staff].push(...drawArc(layer, fit.p0, fit.p3, dir, fit.H, thick, 'pv-slur'));
    }

    // ---- tempo mark, above the time signature (lifted over any high first notes)
    let liftNeed = 0;
    if (tempoAt !== null) {
      const unit = meter.tempoUnit;
      const g = drawTempo(VF, ctx, svg, tempoAt, 0, ex && ex.character, unit, tempo);
      const gb = box(g);
      if (gb) {
        const lines = staffLines(0);
        let base = lines.tTop - 16;
        for (const o of obs[0].T) if (o.x1 > gb.x0 - 3 && o.x0 < gb.x1 + 3 && o.y0 < base + gb.y1 + 5) base = Math.min(base, o.y0 - gb.y1 - 5);
        g.setAttribute('transform', `translate(0 ${base.toFixed(2)})`);
        liftNeed = Math.max(0, 3 - (base + gb.y0));
      }
    }

    for (const b of barNumbers) {
      const t = svgEl(svg, 'text', { x: b.x, y: b.y, 'font-family': SERIF, 'font-size': 11, 'font-style': 'italic', fill: INK, class: 'pv-barno' });
      t.textContent = b.n;
    }

    // ---- dynamics and hairpins, between the staves
    const extraNeed = systems.map(() => 0);
    if (ex) placeMarks();

    // the hands' own notes must not crowd each other either
    systems.forEach((_, s) => {
      const { tBot, bTop } = staffLines(s);
      const lowT = obs[s].T.filter((o) => o.y1 > tBot + 2);
      const highB = obs[s].B.filter((o) => o.y0 < bTop - 2);
      for (const a of lowT) for (const b of highB) if (a.x1 > b.x0 - 1 && a.x0 < b.x1 + 1) extraNeed[s] = Math.max(extraNeed[s], a.y1 + 6 - b.y0);
    });

    function placeMarks() {
      // the free band between the hands over [x0, x1]
      const band = (s, x0, x1) => {
        const { tBot, bTop } = staffLines(s);
        let lo = tBot;
        let hi = bTop;
        for (const o of obs[s].T) if (o.x1 > x0 - 1.5 && o.x0 < x1 + 1.5) lo = Math.max(lo, o.y1);
        for (const o of obs[s].B) if (o.x1 > x0 - 1.5 && o.x0 < x1 + 1.5) hi = Math.min(hi, o.y0);
        return [lo, hi];
      };
      const items = []; // { s, x0, x1, up, dn, apply(y) }

      // dynamics: in the music font, centred under the note they start on
      const xH = (() => {
        const g = ctx.openGroup('pvprobe');
        new VF.Glyph('dynamicMezzo', DYN_PT).render(ctx, 0, 0);
        ctx.closeGroup();
        const b = box(g);
        g.remove();
        return b ? b.y1 - b.y0 : 9;
      })();
      const dynExt = new Map();
      const dynList = [];
      for (const d of ex.dynamics) {
        const r = refOf(d.ref);
        if (!r || !r.el) continue;
        const info = infoOf(r);
        if (!info.head) continue;
        const g = ctx.openGroup('pvdyn');
        let gx = 0;
        for (const ch of d.mark) {
          const code = DYN_GLYPH[ch];
          if (!code) continue;
          new VF.Glyph(code, DYN_PT).render(ctx, gx, 0);
          const lb = box(g.lastElementChild);
          gx = lb ? lb.x1 + 0.4 : gx + 12;
        }
        ctx.closeGroup();
        const b = box(g);
        if (!b) continue;
        const w = b.x1 - b.x0;
        const cx = (info.head.x0 + info.head.x1) / 2;
        let left = cx - w / 2;
        left = Math.max(left, edges[r.system].left - 8);
        const dx = left - b.x0;
        const c = -xH / 2; // the dynamic's optical middle, relative to its baseline
        const item = {
          s: r.system,
          x0: left,
          x1: left + w,
          up: c - b.y0,
          dn: b.y1 - c,
          apply: (yy) => g.setAttribute('transform', `translate(${dx.toFixed(2)} ${(yy - c).toFixed(2)})`),
        };
        items.push(item);
        dynExt.set(d.ref.join(':'), item);
        dynList.push(item);
      }

      // hairpins: from the dynamic (or note) they start at, to the next dynamic (or note)
      const HP = 11; // opening
      for (const hp of ex.hairpins) {
        const ra = refOf(hp.from);
        const rb = refOf(hp.to);
        if (!ra || !rb || !ra.el || !rb.el) continue;
        const ia = infoOf(ra);
        const ib = infoOf(rb);
        if (!ia.head || !ib.head) continue;
        const dStart = dynExt.get(hp.from.join(':'));
        let x0 = dStart ? dStart.x1 + 5 : ia.head.x0;
        const dEnd = dynExt.get(hp.to.join(':'));
        let x1 = dEnd ? dEnd.x0 - 5 : ib.head.x1 + 3;
        const segs = [];
        if (ra.system === rb.system) {
          for (const d of dynList) if (d.s === ra.system && d !== dStart && d.x0 > x0 + 6 && d.x0 < x1 + 5) x1 = Math.min(x1, d.x0 - 5);
          segs.push({ s: ra.system, x0, x1 });
        } else {
          segs.push({ s: ra.system, x0, x1: edges[ra.system].right - 3 });
          segs.push({ s: rb.system, x0: edges[rb.system].left - 2, x1 });
        }
        const total = segs.reduce((sum, g) => sum + Math.max(0, g.x1 - g.x0), 0);
        if (total < 12) continue;
        let done = 0;
        for (const sg of segs) {
          const len = sg.x1 - sg.x0;
          if (len < 6) {
            done += Math.max(0, len);
            continue;
          }
          const u0 = done / total;
          const u1 = (done + len) / total;
          done += len;
          const open = (u) => (HP / 2) * (hp.type === 'cresc' ? u : 1 - u);
          const o0 = open(u0);
          const o1 = open(u1);
          items.push({
            s: sg.s,
            x0: sg.x0,
            x1: sg.x1,
            up: HP / 2 + 0.6,
            dn: HP / 2 + 0.6,
            apply: (yy) => {
              svgEl(svg, 'path', {
                d: `M${sg.x0.toFixed(2)} ${(yy - o0).toFixed(2)} L${sg.x1.toFixed(2)} ${(yy - o1).toFixed(2)} M${sg.x0.toFixed(2)} ${(yy + o0).toFixed(2)} L${sg.x1.toFixed(2)} ${(yy + o1).toFixed(2)}`,
                fill: 'none',
                stroke: INK,
                'stroke-width': 1.05,
                'stroke-linecap': 'round',
                class: 'pv-hairpin',
              });
            },
          });
        }
      }

      // One line per system where possible (dynamics and hairpins aligned, midway between the
      // staves); otherwise each chain of touching marks gets its own line.
      const PAD = 3;
      systems.forEach((_, s) => {
        const mine = items.filter((it) => it.s === s).sort((a, b) => a.x0 - b.x0);
        if (!mine.length) return;
        const { tBot, bTop } = staffLines(s);
        const ideal = (tBot + bTop) / 2;
        for (const it of mine) {
          const [lo, hi] = band(s, it.x0, it.x1);
          it.L = lo + it.up + PAD;
          it.H = hi - it.dn - PAD;
        }
        const range = (list) => [Math.max(...list.map((it) => it.L)), Math.min(...list.map((it) => it.H))];
        const [La, Ha] = range(mine);
        if (La <= Ha) {
          const yy = Math.min(Math.max(ideal, La), Ha);
          mine.forEach((it) => it.apply(yy));
          return;
        }
        const chains = [];
        for (const it of mine) {
          const c = chains[chains.length - 1];
          if (c && it.x0 - Math.max(...c.map((m) => m.x1)) < 14) c.push(it);
          else chains.push([it]);
        }
        for (const c of chains) {
          const [L, H] = range(c);
          let yy;
          if (L <= H) yy = Math.min(Math.max(ideal, L), H);
          else {
            yy = (L + H) / 2;
            extraNeed[s] = Math.max(extraNeed[s], L - H);
          }
          c.forEach((it) => it.apply(yy));
        }
      });
    }

    return { svg, noteRefs, accRefs, refOf, boxes, systemOf, sysY, sysGap, pxWidth, pxHeight, needs: { extra: extraNeed, lift: liftNeed } };
  }
}

// Tempo mark: a character word (if any) and a metronome mark, set with its baseline at y = 0
// (the caller moves it into place).
function drawTempo(VF, ctx, svg, x, base, character, unit, bpm) {
  const g = ctx.openGroup('pvtempo');
  let cx = x;
  const text = (str, at, bold) => {
    const t = svgEl(g, 'text', { x: at, y: base, 'font-family': SERIF, 'font-size': 16, 'font-weight': bold ? 'bold' : 'normal', fill: INK });
    t.textContent = str;
    let w = 0;
    try {
      w = t.getComputedTextLength();
    } catch (e) {
      w = 0;
    }
    return w || str.length * 8;
  };
  if (character) cx += text(character, cx, true) + 10;
  const PT = 29;
  const headY = base - 3.6;
  new VF.Glyph(unit >= 96 ? 'noteheadHalf' : 'noteheadBlack', PT).render(ctx, cx, headY);
  const hb = box(g.lastElementChild) || { x0: cx, x1: cx + 9, y0: headY - 4, y1: headY + 4 };
  const stemX = hb.x1 - 0.55;
  const stemTop = headY - 23;
  svgEl(g, 'path', { d: `M${stemX.toFixed(2)} ${(headY - 1).toFixed(2)} L${stemX.toFixed(2)} ${stemTop.toFixed(2)}`, stroke: INK, 'stroke-width': 1.1, fill: 'none' });
  let after = hb.x1;
  if (unit === 24 || unit === 36) {
    new VF.Glyph('flag8thUp', PT).render(ctx, stemX - 0.55, stemTop);
    const fb = box(g.lastElementChild);
    if (fb) after = Math.max(after, fb.x1);
  }
  if (unit === 36 || unit === 72 || unit === 144) {
    new VF.Glyph('augmentationDot', PT).render(ctx, hb.x1 + 2.6, headY);
    const db = box(g.lastElementChild);
    if (db) after = Math.max(after, db.x1);
  }
  text(`= ${bpm}`, after + 5, false);
  ctx.closeGroup();
  return g;
}
