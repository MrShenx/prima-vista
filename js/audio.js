// Web Audio plumbing: microphone capture, metronome clicks and a small synthesiser used
// for "Listen" playback and for the built-in simulated performance (self-test).
//
// All timing uses the AudioContext clock. Captured blocks arrive stamped with the context
// frame at which they were recorded, so detector times and scheduled clicks share one
// timeline.

import { midiToFreq } from './theory.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.capture = null;
    this.micStream = null;
    this.micSource = null;
    this.simBus = null;
    this.micOn = false;
    this.micId = ''; // chosen input device ('' = the system default)
    this.onMicLost = null; // called when the browser or the system takes the microphone away
    this.listeners = new Set();
    this.voices = new Set();
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }

  now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  async ensure(sampleRate) {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw new Error('This browser does not support Web Audio.');
      const opts = { latencyHint: 'interactive' };
      if (sampleRate) opts.sampleRate = sampleRate;
      this.ctx = new Ctx(opts);
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    }
    // Firefox and Safari start a context 'suspended' until a click; Safari also reports
    // 'interrupted' after a phone call or a change of output device
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
      try {
        await this.ctx.resume();
      } catch (e) {
        /* resumed by the next click */
      }
    }
    return this.ctx;
  }

  // Starts again with a fresh context (at a given sample rate), keeping the listeners.
  async rebuild(sampleRate) {
    this.stopAll();
    const old = this.ctx;
    this.ctx = null;
    this.capture = null;
    this.simBus = null;
    if (old) {
      try {
        await old.close();
      } catch (e) {
        /* already closed */
      }
    }
    await this.ensure(sampleRate);
  }

  // The audio inputs the page may use. Their names are only given once the microphone has
  // been allowed.
  async inputs() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
    } catch (e) {
      return [];
    }
  }

  // Creates the node that hands audio blocks to the page (AudioWorklet, with a
  // ScriptProcessor fallback for old browsers).
  async ensureCapture() {
    await this.ensure();
    if (this.capture) return this.capture;
    const ctx = this.ctx;
    const sink = ctx.createGain();
    sink.gain.value = 0; // keeps the graph running without sending the microphone to the speakers
    sink.connect(ctx.destination);
    const emit = (samples, start) => {
      for (const fn of this.listeners) fn(samples, start);
    };
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      await ctx.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url));
      const node = new AudioWorkletNode(ctx, 'pv-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      node.port.onmessage = (e) => emit(e.data.samples, e.data.start);
      node.connect(sink);
      this.capture = node;
    } else {
      const node = ctx.createScriptProcessor(1024, 1, 1);
      let frame = null;
      node.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        if (frame === null) frame = Math.round(ctx.currentTime * ctx.sampleRate);
        emit(new Float32Array(input), frame);
        frame += input.length;
      };
      node.connect(sink);
      this.capture = node;
    }
    return this.capture;
  }

  async enableMic() {
    if (this.micOn) return;
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const err = new Error('The microphone can only be used on a secure page (https:// or localhost).');
      err.name = 'InsecureContext';
      throw err;
    }
    // the context first, while the click that asked for the microphone still counts
    await this.ensure();
    // Speech processing would distort a piano, so ask for the raw signal. (Firefox honours
    // these too; with them on it gates quiet notes and pumps the level of held ones.)
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 1 } };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: this.micId ? { ...audio, deviceId: { exact: this.micId } } : audio });
    } catch (e) {
      // the chosen input has been unplugged: fall back to the default one
      if (!this.micId || (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError')) throw e;
      this.micId = '';
      stream = await navigator.mediaDevices.getUserMedia({ audio });
    }
    await this.ensureCapture();
    let source;
    try {
      source = this.ctx.createMediaStreamSource(stream);
    } catch (e) {
      // Firefox cannot connect a microphone running at another sample rate from the
      // context's (a USB or Bluetooth input at 44.1 kHz with 48 kHz speakers): start the
      // context again at the microphone's rate.
      const track = stream.getAudioTracks()[0];
      const settings = track && track.getSettings ? track.getSettings() : {};
      const rate = settings.sampleRate || (this.ctx.sampleRate === 48000 ? 44100 : 48000);
      await this.rebuild(rate);
      await this.ensureCapture();
      source = this.ctx.createMediaStreamSource(stream);
    }
    this.micStream = stream;
    this.micSource = source;
    this.micSource.connect(this.capture);
    this.micOn = true;
    const track = stream.getAudioTracks()[0];
    if (track) {
      this.micLabel = track.label || '';
      // the user stopped sharing from the browser's own controls, or the device went away
      track.addEventListener('ended', () => {
        if (this.micStream !== stream) return;
        this.disableMic();
        if (this.onMicLost) this.onMicLost();
      });
    }
  }

  disableMic() {
    if (this.micSource) this.micSource.disconnect();
    if (this.micStream) this.micStream.getTracks().forEach((t) => t.stop());
    this.micSource = null;
    this.micStream = null;
    this.micOn = false;
  }

  onAudio(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  track(node, until) {
    this.voices.add(node);
    node.onended = () => this.voices.delete(node);
    void until;
  }

  // Metronome click. accent = first beat of the bar.
  click(time, accent = false, gain = 0.5) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = accent ? 1568 : 1046.5;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.exponentialRampToValueAtTime(gain * (accent ? 1 : 0.7), time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4000;
    osc.connect(lp).connect(env).connect(this.master);
    osc.start(time);
    osc.stop(time + 0.07);
    this.track(osc);
  }

  // A plucked, piano-like tone. `dest` defaults to the speakers.
  note(midi, time, dur, { gain = 0.28, dest = null } = {}) {
    const ctx = this.ctx;
    const out = ctx.createGain();
    const f = midiToFreq(midi);
    const decay = Math.max(0.5, 2.4 - (midi - 36) * 0.03);
    out.gain.setValueAtTime(0.0001, time);
    out.gain.exponentialRampToValueAtTime(gain, time + 0.006);
    out.gain.setTargetAtTime(0.0001, time + 0.006, decay / 3); // natural decay of the string
    out.gain.setTargetAtTime(0.0001, time + dur, 0.03); // damper falls when the key is released
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(9000, f * 8);
    const partials = [[1, 1, 'triangle'], [2, 0.35, 'sine'], [3, 0.18, 'sine'], [4, 0.08, 'sine']];
    const stopAt = time + dur + 0.25;
    for (const [k, a, type] of partials) {
      if (f * k > 0.45 * ctx.sampleRate) continue;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = f * k;
      g.gain.value = a;
      osc.connect(g).connect(lp);
      osc.start(time);
      osc.stop(stopAt);
      this.track(osc);
    }
    lp.connect(out);
    for (const d of dest || [this.master]) out.connect(d);
  }

  // Plays notes [{ start, dur, midi, parts? }] with time 0 at `zero` (`parts`: every pitch
  // struck at that moment, each with its own length). If `intoCapture` is true the
  // sound is also routed straight into the analysis chain - a simulated performance that
  // exercises exactly the same path as the microphone.
  async playNotes(notes, zero, { intoCapture = false, audible = true, gain = 0.28 } = {}) {
    await this.ensure();
    const dest = [];
    if (audible) dest.push(this.master);
    if (intoCapture) {
      await this.ensureCapture();
      if (!this.simBus) {
        this.simBus = this.ctx.createGain();
        this.simBus.connect(this.capture);
      }
      dest.push(this.simBus);
    }
    for (const n of notes) {
      const parts = n.parts && n.parts.length ? n.parts : [n];
      const g = parts.length > 1 ? gain * 0.7 : gain;
      for (const p of parts) this.note(p.midi, zero + n.start, Math.max(0.08, p.dur * 0.92), { gain: g, dest });
    }
  }

  stopAll() {
    for (const node of this.voices) {
      try {
        node.onended = null;
        node.stop();
      } catch (e) {
        /* already stopped */
      }
    }
    this.voices.clear();
  }
}
