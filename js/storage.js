// Progress and preferences, kept in this browser's localStorage.

const KEY = 'prima-vista.v1';
const MAX_ATTEMPTS = 600;

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch (e) {
    return {};
  }
}

function write(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) {
    /* storage unavailable (private mode) - progress simply is not kept */
  }
}

export const store = {
  data: read(),
  get settings() {
    return this.data.settings || {};
  },
  saveSettings(patch) {
    this.data.settings = { ...this.settings, ...patch };
    write(this.data);
  },
  get attempts() {
    return this.data.attempts || [];
  },
  addAttempt(attempt) {
    const list = this.attempts.concat([{ ...attempt, at: Date.now() }]);
    this.data.attempts = list.slice(-MAX_ATTEMPTS);
    write(this.data);
  },
  reset() {
    this.data = { settings: this.settings };
    write(this.data);
  },
};

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// Summary for one level. A level is "secure" once the last few Perform attempts on
// freshly generated pieces average 85% or better.
export function levelStats(attempts, levelId) {
  const mine = attempts.filter((a) => a.level === levelId);
  const by = (mode) => mine.filter((a) => a.mode === mode).slice(-5).map((a) => a.score);
  const perform = mine.filter((a) => a.mode === 'perform' && a.source !== 'library').slice(-5).map((a) => a.score);
  return {
    count: mine.length,
    rhythm: mean(by('rhythm')),
    pitch: mean(by('pitch')),
    perform: mean(by('perform')),
    secure: perform.length >= 3 && mean(perform) >= 0.85,
    performCount: perform.length,
  };
}

export function overall(attempts) {
  const days = new Set(attempts.map((a) => new Date(a.at).toDateString()));
  let streak = 0;
  const d = new Date();
  if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1);
  while (days.has(d.toDateString())) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  const pieces = new Set(attempts.map((a) => a.piece));
  return { attempts: attempts.length, pieces: pieces.size, days: days.size, streak };
}
