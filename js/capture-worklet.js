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
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      let offset = 0;
      while (offset < channel.length) {
        if (this.fill === 0) this.start = currentFrame + offset;
        const n = Math.min(channel.length - offset, this.size - this.fill);
        this.buf.set(channel.subarray(offset, offset + n), this.fill);
        this.fill += n;
        offset += n;
        if (this.fill === this.size) {
          this.port.postMessage({ samples: this.buf, start: this.start }, [this.buf.buffer]);
          this.buf = new Float32Array(this.size);
          this.fill = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('pv-capture', CaptureProcessor);
