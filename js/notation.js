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

// Room for a moment that lasts `t` ticks until the next note starts (in either hand). As in
// engraved music, it grows by about √2 each time the duration doubles: a quarter note gets 34
// units, a half note 48, a whole note 70, an eighth 25 - so a bar holding one long note keeps
// the space after it that its length implies.
function durationSpace(t) {
  return 6 + 28 * Math.pow(t / 48, 0.6);
}

// Both hands share the bar's horizontal space: each moment where a note starts in either
// hand needs room for its duration up to the next such moment (or the barline), plus room
// for an accidental or clef change printed there.
function measureSlots(measure) {
  const extra = new Map(); // onset -> extra room
  let end = 0;
  const add = (events) => {
    let t = 0;
    for (const ev of events) {
      const w = (ev.chromatic ? 8 : 0) + (ev.clef ? 18 : 0) + (ev.chord && ev.chord.length > 1 ? 2 : 0) + (ev.grace ? 10 * ev.grace.length + 4 : 0);
      extra.set(t, Math.max(extra.get(t) || 0, w));
      t += ev.ticks;
    }
    end = Math.max(end, t);
  };
  add(measure.events);
  if (measure.events2) add(measure.events2);
  if (measure.acc) add(measure.acc.events);
  if (measure.acc && measure.acc.events2) add(measure.acc.events2);
  const onsets = [...extra.keys()].sort((a, b) => a - b);
  return onsets.map((t, i) => durationSpace(Math.max(1, (i + 1 < onsets.length ? onsets[i + 1] : end) - t)) + extra.get(t));
}

const BAR_PAD = 16; // after the barline before the first note, and a little before the next

function minMeasureWidth(measure) {
  // (a change of key or time signature at the barline needs its own room)
  const change = (measure.key ? 14 + 10 * Math.abs(keyInfo(measure.key).fifths) : 0) + (measure.time ? 26 : 0);
  return BAR_PAD + change + measureSlots(measure).reduce((a, b) => a + b, 0);
}

// A lone (unbeamed, single) note on the middle line may take either stem; it follows the
// notes beside it when they point up, as engravers do, instead of always pointing down.
function middleLineStems(VF, notes) {
  const sounding = notes.filter((n) => !(n instanceof VF.GhostNote) && !n.isRest());
  sounding.forEach((n, i) => {
    if (n.beam || n.getKeys().length !== 1 || n.getKeyProps()[0].line !== 3) return;
    const near = [sounding[i - 1], sounding[i + 1]].filter((m) => m && m.getKeyProps()[0].line !== 3);
    if (near.length && near.every((m) => m.getStemDirection() === VF.Stem.UP)) n.setStemDirection(VF.Stem.UP);
  });
}

// the events of one voice of a bar: 0 melody staff, 1 the other staff, 2 and 3 their second voices
function voiceEventsOf(measure, tag) {
  if (tag === 1) return measure.acc ? measure.acc.events : null;
  if (tag === 2) return measure.events2 || null;
  if (tag === 3) return measure.acc ? measure.acc.events2 || null : null;
  return measure.events;
}

function beamGroups(VF, meter) {
  if (meter.key === '5/8') return [new VF.Fraction(3, 8), new VF.Fraction(2, 8)];
  if (meter.key === '7/8') return [new VF.Fraction(2, 8), new VF.Fraction(2, 8), new VF.Fraction(3, 8)];
  if (meter.compound) return [new VF.Fraction(3, 8)];
  if (meter.den === 2) return [new VF.Fraction(1, 2)];
  return [new VF.Fraction(1, 4)];
}

// Beams by hand: VexFlow's generateBeams loses quavers that follow a crotchet inside one beam
// group (E5q D5e C#5e in 2/2 comes out flagged), so each run of beamable notes inside a group is
// found here and beamed on its own. `offset` places an upbeat bar's notes at the end of the bar.
function beamRuns(VF, events, notes, groups, offset, maintain) {
  const sizes = groups.map((f) => (f.numerator * 192) / f.denominator);
  const windowOf = (pos) => {
    let start = 0;
    for (let w = 0; start + sizes[w % sizes.length] <= pos; w++) start += sizes[w % sizes.length];
    return start;
  };
  const beams = [];
  let run = [];
  let win = null;
  const flush = () => {
    if (run.length > 1) beams.push(...VF.Beam.generateBeams(run, { groups: [new VF.Fraction(4, 1)], beam_rests: false, maintain_stem_directions: maintain }));
    run = [];
  };
  let pos = offset;
  events.forEach((ev, i) => {
    const n = notes[i];
    const d = DURATIONS[ev.ticks];
    const beamable = n && !(n instanceof VF.GhostNote) && !ev.rest && !ev.measureRest && d && ['8', '16', '32'].includes(d.vex);
    const w = windowOf(pos);
    if (!beamable || w !== win) flush();
    if (beamable) {
      run.push(n);
      win = w;
    } else win = null;
    pos += ev.ticks;
  });
  flush();
  return beams;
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
  const maxFifths = Math.max(Math.abs(key.fifths), ...score.measures.map((m) => (m.key ? Math.abs(keyInfo(m.key).fifths) : 0)));
  const leadBase = 46 + maxFifths * 11 + (maxFifths ? 8 : 0);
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
  // (a note may carry several: a staccato sits nearest the notehead, then a tenuto, then the rest)
  const ARTIC_ORDER = ['a.', 'av', 'a-', 'a>'];
  for (const a of ex ? ex.artics : []) {
    const k = a.ref.join(':');
    const list = (artic.get(k) || []).concat(a.type);
    list.sort((x, y) => (ARTIC_ORDER.indexOf(x) + 9) % 9 - (ARTIC_ORDER.indexOf(y) + 9) % 9);
    artic.set(k, list);
  }

  // candidate layouts: line lengths that divide the piece evenly, so phrases line up (or,
  // when the bar count allows few of those, lines whose last one is at least half full)
  const fullBars = measures.filter((m) => !m.pickup).length;
  const evenly = (n) => fullBars % n === 0;
  const layout = (perLine) => {
    const plan = planSystems(measures, perLine);
    const need = Math.max(...plan.map((sys, i) => sys.reduce((sum, m) => sum + mins[m], 0) + leadBase + (i === 0 ? timeWidth : 0) + 2 * margin));
    const loose = Math.max(...plan.map((sys, i) => sys.reduce((sum, m) => sum + mins[m], 0) * 1.9 + leadBase + (i === 0 ? timeWidth : 0) + 2 * margin));
    const h = top + plan.length * systemHeight + 6;
    const zW = Math.min(maxZoom, cssWidth / need);
    const zH = availHeight > 0 ? availHeight / h : Infinity;
    return { perLine, plan, need, loose, h, zW, zFit: Math.min(zW, zH), even: evenly(perLine) && (perLine > 1 || fullBars <= 2) };
  };
  const candidates = [8, 7, 6, 5, 4, 3, 2, 1].filter((n) => n === 1 || (n <= fullBars && (evenly(n) || fullBars % n >= Math.ceil(n / 2)))).map(layout);
  const merit = (c) => c.zFit * (c.even ? 1 : 0.85);
  let pick = candidates.reduce((a, b) => (merit(b) > merit(a) + 1e-6 ? b : a));
  let zoom = pick.zFit;
  let fits = true;
  if (zoom < minZoom) {
    // too small to read: draw at a comfortable size and let the pane scroll
    fits = false;
    // a scrolling piece need not divide evenly: any line length up to 8 bars may serve, so an
    // awkward bar count (49) is not pushed down to two bars a line
    const every = [8, 7, 6, 5, 4, 3, 2, 1].filter((n) => n <= Math.max(1, fullBars)).map((n) => candidates.find((c) => c.perLine === n) || layout(n));
    const readable = every.filter((c) => c.zW >= 0.78);
    pick = readable.length ? readable[0] : every.reduce((a, b) => (b.zW > a.zW ? b : a));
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
  const { svg, noteRefs, accRefs, tables, refOf, boxes, systemOf, sysY, sysGap, pxWidth, pxHeight } = eng;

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
    // colour one notehead of a chord: `head` counts from the lowest note (null cls clears)
    setHead(refs, head, cls) {
      for (const r of refs || []) {
        const ref = refOf(r);
        if (!ref || !ref.el || head === undefined || head < 0) continue;
        const heads = [...ref.el.querySelectorAll('.vf-notehead')].map((g) => {
          const path = g.querySelector('path');
          let y = 0;
          try {
            const bb = (path || g).getBBox();
            y = bb.y + bb.height / 2;
          } catch (e) {
            /* not rendered */
          }
          return { g, y };
        });
        heads.sort((a, b) => b.y - a.y); // lowest on the staff (lowest pitch) first
        const target = heads[head];
        if (!target) continue;
        target.g.classList.remove('h-ok', 'h-warn', 'h-bad');
        if (cls) target.g.classList.add(cls);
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
      for (const t of tables) for (const ref of t[mi] || []) if (ref && ref.el) ref.el.classList.toggle('n-faded', on);
    },
    clear() {
      svg.querySelectorAll('.pv-note, .vf-stavenote').forEach((el) => el.classList.remove(...STATE_CLASSES, 'n-faded'));
      svg.querySelectorAll('.h-ok, .h-warn, .h-bad').forEach((el) => el.classList.remove('h-ok', 'h-warn', 'h-bad'));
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
    // by voice tag (see voiceEventsOf)
    const tables = [noteRefs, accRefs, measures.map(() => []), measures.map(() => [])];
    const refOf = (ref) => tables[ref[2] || 0][ref[0]] && tables[ref[2] || 0][ref[0]][ref[1]];
    // the key and metre in force in each bar
    const keyAt = [];
    const meterAt = [];
    {
      let k = key;
      let mt = meter;
      measures.forEach((m, mi) => {
        if (m.key) k = keyInfo(m.key);
        if (m.time) mt = meterInfo(m.time);
        keyAt[mi] = k;
        meterAt[mi] = mt;
      });
    }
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
        const keyHere = keyAt[mi];
        const meterHere = meterAt[mi];
        const changed = !first && (measure.key || measure.time);
        if (first) {
          treble.addClef(openClef('T')).addKeySignature(keyHere.vex);
          bass.addClef(openClef('B')).addKeySignature(keyHere.vex);
          if (s === 0) {
            treble.addTimeSignature(score.timeSymbol || meter.key);
            bass.addTimeSignature(score.timeSymbol || meter.key);
          } else if (barNumber > 1) {
            barNumbers.push({ x: x + 3, y: y + LINE0 - 9, n: barNumber });
          }
          if (s > 0 && measure.time) {
            treble.addTimeSignature(meterHere.key);
            bass.addTimeSignature(meterHere.key);
          }
        } else {
          if (measure.key) {
            treble.addKeySignature(keyHere.vex, keyAt[mi - 1].vex);
            bass.addKeySignature(keyHere.vex, keyAt[mi - 1].vex);
          }
          if (measure.time) {
            treble.addTimeSignature(meterHere.key);
            bass.addTimeSignature(meterHere.key);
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

        // ---- the notes: one or two voices on each staff (a melody event may be a chord)
        const staffOf = (tag) => (tag % 2 === 0 ? melodyStaff : otherStaff);
        const lists = [0, 1, 2, 3].map((tag) => voiceEventsOf(measure, tag));
        const twoOn = { T: false, B: false };
        if (lists[2]) twoOn[melodyStaff] = true;
        if (lists[3]) twoOn[otherStaff] = true;
        const built = [];
        for (const tag of [0, 1, 2, 3]) {
          const events = lists[tag];
          if (!events) continue;
          const st = staffOf(tag);
          const second = tag >= 2;
          const stem = twoOn[st] ? (second ? VF.Stem.DOWN : VF.Stem.UP) : null;
          const tickables = [];
          const notes = [];
          const tuplets = [];
          let run = [];
          let runTicks = 0;
          let runMin = Infinity;
          events.forEach((ev, ei) => {
            if (!second) clefChange(st, ev, ei, tickables);
            const d = DURATIONS[ev.ticks];
            let note;
            if (ev.measureRest) {
              note = new VF.StaveNote({ keys: [twoOn[st] ? (second ? 'f/4' : 'f/5') : 'd/5'], duration: 'wr', align_center: true });
            } else if (ev.hidden) {
              note = new VF.GhostNote({ duration: d.vex + (d.dots ? 'd' : '') });
            } else {
              const dur = d.vex + (d.dots ? 'd' : '') + (ev.rest ? 'r' : '');
              const restKey = twoOn[st] ? (second ? 'e/4' : 'e/5') : ev.ticks >= 192 && tag === 0 ? 'd/5' : 'b/4';
              const keys = ev.rest ? [restKey] : (ev.chord && ev.chord.length ? ev.chord : [ev.pitch]).map(pitchVex);
              const opts = { keys, duration: dur };
              if (!ev.rest) {
                opts.clef = clefNow[st];
                opts.auto_stem = stem === null;
              }
              if (stem !== null) opts.stem_direction = stem;
              note = new VF.StaveNote(opts);
              if (d.dots) VF.Dot.buildAndAttach([note], { all: true });
              if (ev.grace && !ev.rest) {
                const gn = ev.grace.map((p) => new VF.GraceNote({ keys: [pitchVex(p)], duration: '8', slash: true, clef: clefNow[st] }));
                note.addModifier(new VF.GraceNoteGroup(gn, false).beamNotes(), 0);
              }
            }
            notes.push(note);
            tickables.push(note);
            if (ev.tuplet) {
              run.push(note);
              runTicks += ev.ticks;
              runMin = Math.min(runMin, ev.ticks);
              if (runTicks === 3 * runMin) {
                tuplets.push(new VF.Tuplet(run, { num_notes: 3, notes_occupied: 2 }));
                run = [];
                runTicks = 0;
                runMin = Infinity;
              }
            }
          });
          built[tag] = { tag, st, events, notes, tickables, tuplets, second };
        }
        // Two voices on a staff: each voice's rests keep clear of the other voice's notes
        // sounding at that moment (the upper voice's above them, the lower voice's below).
        for (const st of ['T', 'B']) {
          if (!twoOn[st]) continue;
          const up = built.find((b) => b && b.st === st && !b.second);
          const dn = built.find((b) => b && b.st === st && b.second);
          if (!up || !dn) continue;
          const spans = (b) => {
            let t = 0;
            return b.events.map((ev, i) => {
              const sp = { t0: t, t1: t + ev.ticks, ev, note: b.notes[i] };
              t += ev.ticks;
              return sp;
            });
          };
          const U = spans(up);
          const D = spans(dn);
          const lines = (sp) => (sp.ev.rest || sp.ev.hidden || !sp.note.getKeyProps ? [] : sp.note.getKeyProps().map((k) => k.line));
          const fit = (mine, other, below) => {
            for (const sp of mine) {
              if (!sp.ev.rest || sp.ev.hidden || sp.ev.measureRest) continue;
              const ls = other.filter((o) => o.t0 < sp.t1 && sp.t0 < o.t1).flatMap(lines);
              if (!ls.length) continue;
              const line = below ? Math.min(1, Math.min(...ls) - 2.5) : Math.max(4.5, Math.max(...ls) + 2.5);
              sp.note.setKeyLine(0, Math.round(line * 2) / 2);
            }
          };
          fit(D, U, true);
          fit(U, D, false);
        }
        // a staff with nothing written: a whole-bar rest (or a rest of the upbeat's length)
        for (const st of ['T', 'B']) {
          if (built.some((b) => b && b.st === st)) continue;
          const restDur = measure.pickup ? DURATIONS[measure.ticks] : null;
          const idle = restDur
            ? new VF.StaveNote({ keys: ['b/4'], duration: `${restDur.vex}${restDur.dots ? 'd' : ''}r` })
            : new VF.StaveNote({ keys: ['d/5'], duration: 'wr', align_center: true });
          if (restDur && restDur.dots) VF.Dot.buildAndAttach([idle], { all: true });
          built[st === melodyStaff ? 0 : 1] = { tag: st === melodyStaff ? 0 : 1, st, events: null, notes: [idle], tickables: [idle], tuplets: [], second: false };
        }
        const parts = built.filter(Boolean);
        const meterNow = meterHere;
        const voiceOpts = { num_beats: meterNow.num, beat_value: meterNow.den };
        for (const b of parts) b.voice = new VF.Voice(voiceOpts).setMode(VF.Voice.Mode.SOFT).addTickables(b.tickables);
        for (const st of ['T', 'B']) {
          const vs = parts.filter((b) => b.st === st && b.events).map((b) => b.voice);
          if (vs.length) VF.Accidental.applyAccidentals(vs, keyHere.vex);
        }
        // a note tied over the barline keeps its accidental from the bar before: none is printed
        for (const b of parts) {
          if (!b.events || !b.events.length || b.events[0].rest || mi === 0) continue;
          const prev = voiceEventsOf(measures[mi - 1], b.tag) || [];
          const last = prev[prev.length - 1];
          if (!last || !last.tie || last.rest) continue;
          const held = new Set((last.chord && last.chord.length ? last.chord : [last.pitch]).map(pitchVex));
          const note = b.notes[0];
          const keys = note.getKeys();
          const dropped = note.modifiers.filter((m) => m instanceof VF.Accidental && held.has(keys[m.index]));
          note.modifiers = note.modifiers.filter((m) => !dropped.includes(m));
          // the bar's next note of that pitch then needs the accidental instead
          for (const acc of dropped) {
            const key = keys[acc.index];
            for (const later of b.notes.slice(1)) {
              const i = later.getKeys ? later.getKeys().indexOf(key) : -1;
              if (i < 0 || later.isRest()) continue;
              if (!later.modifiers.some((m) => m instanceof VF.Accidental && m.index === i)) later.addModifier(new VF.Accidental(acc.type), i);
              break;
            }
          }
        }
        for (const b of parts) {
          const full = (meterNow.num * 192) / meterNow.den;
          b.beams = b.events ? beamRuns(VF, b.events, b.notes, beamGroups(VF, meterNow), measure.pickup ? Math.max(0, full - measure.ticks) : 0, twoOn[b.st]) : [];
          if (b.events && !twoOn[b.st]) middleLineStems(VF, b.notes);
        }
        // Beaming can turn stems over, so articulations (on the notehead side) and tuplet
        // numbers (on the stem side) are placed only now.
        for (const b of parts) {
          if (!b.events) continue;
          const tagKey = b.tag ? `:${b.tag}` : '';
          b.events.forEach((ev, ei) => {
            const arts = !ev.rest && artic.get(`${mi}:${ei}${tagKey}`);
            if (!arts) return;
            const note = b.notes[ei];
            for (const art of arts) {
              if (art === 'a@a') {
                const below = b.second;
                note.addModifier(new VF.Articulation(below ? 'a@u' : 'a@a').setPosition(below ? VF.Modifier.Position.BELOW : VF.Modifier.Position.ABOVE), 0);
                continue;
              }
              // (a note that ties onward keeps the notehead side free for the tie)
              // (with two voices on a staff, each voice keeps its marks on its own outer side)
              const headBelow = twoOn[b.st] ? !!b.second : (note.getStemDirection() === VF.Stem.UP) !== !!ev.tie;
              note.addModifier(new VF.Articulation(art).setPosition(headBelow ? VF.Modifier.Position.BELOW : VF.Modifier.Position.ABOVE), 0);
            }
          });
          for (const t of b.tuplets) {
            const n = t.getNotes().find((nt) => !nt.isRest()) || t.getNotes()[0];
            t.setTupletLocation(n.getStemDirection() === VF.Stem.UP ? VF.Tuplet.LOCATION_TOP : VF.Tuplet.LOCATION_BOTTOM);
          }
        }

        // About a staff space between a barline and the bar's first note (more after a clef,
        // key or time signature, which VexFlow measures).
        const startX = first || changed ? Math.max(treble.getNoteStartX(), bass.getNoteStartX()) + (changed ? 6 : 0) : x + 10;
        treble.setNoteStartX(startX);
        bass.setNoteStartX(startX);
        // VexFlow spreads the notes so that the last one ends at `room`; stop it short by
        // that note's own share of the bar, so it keeps the space its length implies before
        // the barline (as every other note keeps it before the next).
        const slots = measureSlots(measure);
        const total = slots.reduce((a, b) => a + b, 0);
        const span = x + width - startX - endClefRoom - 3;
        const room = Math.max(40, slots.length > 1 ? (span * (total - slots[slots.length - 1])) / total + 12 : span - 14);
        const formatter = new VF.Formatter();
        for (const st of ['T', 'B']) {
          const vs = parts.filter((p) => p.st === st).map((p) => p.voice);
          if (vs.length) formatter.joinVoices(vs);
        }
        formatter.format(parts.map((p) => p.voice), room);
        const drawTuplets = (tuplets) => tuplets.forEach((t) => {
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
        for (const st of ['T', 'B']) {
          const g = ctx.openGroup('pvhand');
          for (const p of parts) {
            if (p.st !== st) continue;
            p.voice.draw(ctx, st === 'T' ? treble : bass);
            p.beams.forEach((bm) => bm.setContext(ctx).draw());
            drawTuplets(p.tuplets);
          }
          ctx.closeGroup();
          handGroups[s][st].push(g);
        }

        const elOf = (note) => (note.getSVGElement && note.getSVGElement()) || (note.attrs && note.attrs.el) || null;
        for (const p of parts) {
          if (!p.events) continue;
          p.events.forEach((ev, ei) => {
            const note = p.notes[ei];
            const el = ev.hidden ? null : elOf(note);
            if (el && !ev.rest) el.classList.add('pv-note');
            tables[p.tag][mi][ei] = { el, note, system: s, staff: p.st, x: note.getAbsoluteX ? note.getAbsoluteX() : x };
            if (ev.tie) pendingTies.push([mi, ei, p.tag]);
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

    // Where a staff holds two voices in a bar, the upper voice's ties and slurs go above and
    // the lower voice's below, whatever the stems (0: no second voice there).
    const voiceSide = (mi, tag) => {
      const m = measures[mi];
      if (!m) return 0;
      if (tag >= 2) return 1;
      return (tag === 1 ? m.acc && m.acc.events2 : m.events2) ? -1 : 0;
    };
    // ---- ties: away from the stem; in a chord the upper notes tie upwards, the lower ones down
    const tieBoxes = [];
    for (const [mi, ei, tag] of pendingTies) {
      const refs = tables[tag || 0];
      const list = (m) => (measures[m] && voiceEventsOf(measures[m], tag || 0)) || [];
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
        const dir = i < mid ? -1 : i > mid ? 1 : voiceSide(mi, tag || 0) || (stemDir < 0 ? 1 : -1);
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
        const side = sl.notes.reduce((d, r) => d || voiceSide(r[0], r[2] || 0), 0);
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
          drawSlur(g.refs, contFrom, contTo, side);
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

    function drawSlur(refs, contFrom, contTo, side) {
      const s = refs[0].system;
      const staffObs = obs[s][refs[0].staff];
      const infos = refs.map(infoOf).filter((i) => i.head);
      if (!infos.length) return;
      const dirs = infos.filter((i) => i.stem).map((i) => i.dir);
      const allUp = dirs.length && dirs.every((d) => d < 0);
      const dir = side || (allUp ? 1 : -1);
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
        // words above the first bars keep clear of it
        obs[0].T.push({ x0: gb.x0 - 2, x1: gb.x1 + 2, y0: base + gb.y0 - 1, y1: base + gb.y1 + 1 });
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
          staff: r.staff,
          dyn: true,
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

      // words (cresc., rit., a tempo, loudly ...): in italics, from the note they start on;
      // between the staves they line up with the dynamics, outside they clear the notes
      for (const tx of ex.texts || []) {
        const r = refOf(tx.ref);
        if (!r || !r.el) continue;
        const info = infoOf(r);
        if (!info.head) continue;
        const t = svgEl(svg, 'text', { x: 0, y: 0, 'font-family': SERIF, 'font-size': 15, 'font-style': 'italic', fill: INK, class: 'pv-words' });
        t.textContent = tx.text;
        const b = box(t);
        if (!b) {
          t.remove();
          continue;
        }
        const w = b.x1 - b.x0;
        const left = Math.max(info.head.x0 - 2, edges[r.system].left - 8);
        const between = (r.staff === 'T') === (tx.pos === 'below');
        if (between) {
          const mid = (b.y0 + b.y1) / 2;
          items.push({ s: r.system, x0: left, x1: left + w, up: mid - b.y0, dn: b.y1 - mid, apply: (yy) => { t.setAttribute('x', left.toFixed(2)); t.setAttribute('y', (yy - mid).toFixed(2)); } });
        } else {
          const lines = staffLines(r.system);
          const list = obs[r.system][r.staff];
          let yy;
          if (tx.pos === 'above') {
            yy = (r.staff === 'T' ? lines.tTop : lines.bTop) - 8;
            for (const o of list) if (o.x1 > left - 2 && o.x0 < left + w + 2) yy = Math.min(yy, o.y0 - 5);
            liftNeed = Math.max(liftNeed, 3 - (yy + b.y0));
          } else {
            yy = (r.staff === 'B' ? lines.bBot : lines.tBot) + 8 - b.y0;
            for (const o of list) if (o.x1 > left - 2 && o.x0 < left + w + 2) yy = Math.max(yy, o.y1 + 4 - b.y0);
          }
          t.setAttribute('x', left.toFixed(2));
          t.setAttribute('y', yy.toFixed(2));
          obs[r.system][r.staff].push({ x0: left, x1: left + w, y0: yy + b.y0, y1: yy + b.y1 });
        }
      }

      // One line per system where possible (dynamics and hairpins aligned, midway between the
      // staves); otherwise each chain of touching marks gets its own line.
      const PAD = 6;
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
        // Two dynamics at one moment, one for each hand: the upper hand's above the lower's.
        const stackPairs = () => {
          for (const a of mine) {
            if (!a.dyn || a.staff !== 'T') continue;
            for (const b of mine) {
              if (!b.dyn || b.staff !== 'B' || a.x1 < b.x0 - 3 || b.x1 < a.x0 - 3) continue;
              const need = a.dn + b.up + 9;
              const mid = (a.yy + b.yy) / 2;
              a.yy = Math.max(a.L, mid - need / 2);
              b.yy = Math.min(b.H, a.yy + need);
              a.yy = Math.min(a.yy, b.yy - need);
              if (a.yy < a.L) extraNeed[s] = Math.max(extraNeed[s], a.L - a.yy);
            }
          }
          mine.forEach((it) => it.apply(it.yy));
        };
        const [La, Ha] = range(mine);
        if (La <= Ha) {
          const yy = Math.min(Math.max(ideal, La), Ha);
          mine.forEach((it) => (it.yy = yy));
          stackPairs();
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
          c.forEach((it) => (it.yy = yy));
        }
        stackPairs();
      });
    }

    return { svg, noteRefs, accRefs, tables, refOf, boxes, systemOf, sysY, sysGap, pxWidth, pxHeight, needs: { extra: extraNeed, lift: liftNeed } };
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
