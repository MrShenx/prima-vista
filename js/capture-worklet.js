// Runs on the audio thread: forwards microphone samples to the page in 512-sample blocks,
// stamped with the audio-clock frame at which each block started.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 512;
    this.buf = new Float32Array(this.size);
    this.fill = 0;
    this.start = 0;
  }

  process(inputs) {
    // With no active input (Firefox passes zero channels while the source is silent) keep
    // the timeline continuous by sending silence, so the detectors never see a gap.
    const channel = inputs[0] && inputs[0][0];
    const length = channel ? channel.length : 128;
    let offset = 0;
    while (offset < length) {
      if (this.fill === 0) this.start = currentFrame + offset;
      const n = Math.min(length - offset, this.size - this.fill);
      if (channel) this.buf.set(channel.subarray(offset, offset + n), this.fill);
      else this.buf.fill(0, this.fill, this.fill + n);
      this.fill += n;
      offset += n;
      if (this.fill === this.size) {
        this.port.postMessage({ samples: this.buf, start: this.start }, [this.buf.buffer]);
        this.buf = new Float32Array(this.size);
        this.fill = 0;
      }
    }
    return true;
  }
}

registerProcessor('pv-capture', CaptureProcessor);
