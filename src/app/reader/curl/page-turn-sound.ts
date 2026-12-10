/**
 * Synthesised page-turn rustle (filtered noise with a sweeping band-pass),
 * so no audio asset is needed. Created lazily on the first turn, which always
 * follows a user gesture, so autoplay policies are satisfied.
 */
export class PageTurnSound {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  play(volume: number, durationMs = 420): void {
    if (volume <= 0 || typeof AudioContext === 'undefined') return;
    try {
      this.ctx ??= new AudioContext();
      const ctx = this.ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      this.noise ??= this.makeNoise(ctx);
      const t0 = ctx.currentTime;
      const dur = durationMs / 1000;

      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.playbackRate.value = 0.85 + Math.random() * 0.3;

      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 0.9;
      band.frequency.setValueAtTime(900, t0);
      band.frequency.exponentialRampToValueAtTime(3800, t0 + dur * 0.55);
      band.frequency.exponentialRampToValueAtTime(1600, t0 + dur);

      const high = ctx.createBiquadFilter();
      high.type = 'highpass';
      high.frequency.value = 380;

      const gain = ctx.createGain();
      const peak = 0.22 * volume;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(peak * 0.5, t0 + dur * 0.12);
      gain.gain.exponentialRampToValueAtTime(peak, t0 + dur * 0.55);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      src.connect(band).connect(high).connect(gain).connect(ctx.destination);
      src.start(t0, Math.random() * 0.5, dur + 0.05);
    } catch {
      /* audio is decoration; never let it break a page turn */
    }
  }

  dispose(): void {
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }

  private makeNoise(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Crackly noise: random bursts of varying density sound more like paper than white noise.
    let level = 0.4;
    for (let i = 0; i < length; i++) {
      if (i % 512 === 0) level = 0.25 + Math.random() * 0.75;
      const crackle = Math.random() < 0.004 ? (Math.random() - 0.5) * 2.2 : 0;
      data[i] = (Math.random() * 2 - 1) * level * 0.6 + crackle;
    }
    return buffer;
  }
}
