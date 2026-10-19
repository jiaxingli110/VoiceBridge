(function (root) {
  class AudioSegmenter {
    constructor({ infer, onChunk, onError }) {
      this.infer = infer;
      this.onChunk = onChunk;
      this.onError = onError;
      this.pending = new Float32Array(0);
      this.context = new Float32Array(0);
      this.frames = [];
      this.preRoll = [];
      this.active = false;
      this.silentFrames = 0;
      this.speechFrames = 0;
      this.overlapSeconds = 0;
      this.prefixFrames = [];
      this.revising = false;
      this.group = 0;
      this.running = null;
      this.closed = false;
      this.discarded = false;
    }

    static join(parts) {
      const result = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
      let offset = 0;
      for (const part of parts) { result.set(part, offset); offset += part.length; }
      return result;
    }

    push(samples) {
      if (this.closed) return;
      this.pending = AudioSegmenter.join([this.pending, samples]);
      if (this.pending.length > 16000 * 3) {
        this.closed = true;
        this.onError(new Error('语音检测积压超过 3 秒，已暂停收音，请检查本地服务'));
      }
      this.kick();
    }

    kick() {
      if (this.running || this.discarded) return;
      this.running = this.pump().catch(error => {
        this.closed = true;
        this.pending = new Float32Array(0);
        this.discarded = true;
        this.onError(error);
      }).finally(() => {
        this.running = null;
        if (!this.discarded && this.pending.length >= 4096) this.kick();
      });
    }

    async pump() {
      while (this.pending.length >= 4096 || (this.closed && this.pending.length)) {
        const count = Math.min(4096, this.pending.length);
        const block = this.pending.slice(0, count);
        this.pending = this.pending.slice(count);
        const padded = new Float32Array(Math.ceil(count / 512) * 512);
        padded.set(block);
        const input = AudioSegmenter.join([this.context, padded]);
        const probabilities = await this.infer(input);
        if (this.discarded) return;
        const windows = padded.length / 512;
        if (probabilities.length !== input.length / 512) throw new Error('语音检测返回长度不正确');
        for (let frame = 0; frame < windows; frame += 1) {
          const samples = block.slice(frame * 512, Math.min(count, (frame + 1) * 512));
          this.accept(samples, probabilities[probabilities.length - windows + frame]);
        }
        this.context = input.slice(-15360);
      }
    }

    accept(frame, probability) {
      if (!this.active) {
        this.preRoll.push(frame);
        if (this.preRoll.length > 9) this.preRoll.shift();
        if (probability < 0.5) return;
        this.frames = this.preRoll;
        this.preRoll = [];
        this.active = true;
        this.speechFrames = 0;
      } else {
        this.frames.push(frame);
      }
      if (probability >= 0.5) this.speechFrames += 1;
      this.silentFrames = probability < 0.35 ? this.silentFrames + 1 : 0;
      // Prefer even a short pause after four seconds; otherwise cap at six seconds.
      if (this.silentFrames >= 18 || (this.frames.length >= 125 && this.silentFrames >= 4)) {
        this.emit(false);
      } else if (this.frames.length >= 188) {
        this.emit(true);
      }
    }

    emit(continuous) {
      const frames = this.frames;
      const complete = [...this.prefixFrames, ...frames];
      if (this.speechFrames >= 5 || (this.revising && this.speechFrames > 0)) {
        this.onChunk({ samples: AudioSegmenter.join(complete), overlapSeconds: this.overlapSeconds,
          revision: this.revising, group: this.group });
      }
      // Re-decode a bounded complete phrase to repair words cut at forced boundaries.
      this.prefixFrames = continuous && complete.length < 560 ? complete.slice(0, -8) : [];
      this.revising = continuous && this.prefixFrames.length > 0;
      if (!continuous || !this.revising) this.group += 1;
      this.frames = continuous ? frames.slice(-8) : [];
      this.preRoll = continuous ? [] : frames.slice(-8);
      this.active = continuous;
      this.overlapSeconds = continuous && !this.revising ? 0.256 : 0;
      this.speechFrames = 0;
      this.silentFrames = 0;
    }

    async finish() {
      this.closed = true;
      while (this.running || this.pending.length) {
        this.kick();
        await this.running;
        if (this.discarded) return;
      }
      if (this.active) this.emit(false);
    }

    discard() {
      this.discarded = true;
      this.closed = true;
      this.pending = new Float32Array(0);
    }
  }
  if (typeof module !== 'undefined') module.exports = { AudioSegmenter };
  else root.AudioSegmenter = AudioSegmenter;
})(globalThis);
