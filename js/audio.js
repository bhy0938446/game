/*
 * 层渊回廊 · 轻量 WebAudio 音效
 * 不依赖任何外部音频文件；首次用户操作时才创建 AudioContext。
 * 浏览器不支持或自动播放策略阻止时静默降级，不影响游戏流程。
 */
(function (global) {
  'use strict';

  class SoundEngine {
    constructor() {
      this.enabled = true;
      this.ctx = null;
      this.master = null;
      this.noiseBuffer = null;
    }

    ensure() {
      if (!this.enabled) return null;
      try {
        if (!this.ctx) {
          const Ctor = global.AudioContext || global.webkitAudioContext;
          if (!Ctor) return null;
          this.ctx = new Ctor();
          this.master = this.ctx.createGain();
          this.master.gain.value = 0.72;
          this.master.connect(this.ctx.destination);
        }
        if (this.ctx.state === 'suspended') {
          const p = this.ctx.resume();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
        return this.ctx;
      } catch (err) {
        this.ctx = null;
        this.master = null;
        return null;
      }
    }

    toggle() {
      this.enabled = !this.enabled;
      if (this.enabled) this.ensure();
      return this.enabled;
    }

    getNoiseBuffer(ctx) {
      if (this.noiseBuffer) return this.noiseBuffer;
      const length = Math.floor(ctx.sampleRate * 0.5);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        /* 轻微低通，让噪声更柔和 */
        last = last * 0.55 + white * 0.45;
        data[i] = last;
      }
      this.noiseBuffer = buffer;
      return buffer;
    }

    now() {
      const ctx = this.ensure();
      if (!ctx) return null;
      return ctx.currentTime + 0.008;
    }

    tone(freq, duration, opts) {
      const ctx = this.ensure();
      if (!ctx) return;
      const o = opts || {};
      try {
        const t0 = ctx.currentTime + 0.008 + (o.delay || 0);
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = o.type || 'sine';
        osc.frequency.setValueAtTime(Math.max(20, freq), t0);
        if (o.slideTo) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideTo), t0 + duration);
        }
        const peak = Math.max(0.0002, o.gain || 0.04);
        const attack = o.attack == null ? 0.012 : o.attack;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(attack, duration * 0.5));
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
        osc.connect(gain);
        gain.connect(this.master);
        osc.start(t0);
        osc.stop(t0 + duration + 0.03);
      } catch (err) {
        /* 忽略音频调度失败 */
      }
    }

    noise(duration, opts) {
      const ctx = this.ensure();
      if (!ctx) return;
      const o = opts || {};
      try {
        const t0 = ctx.currentTime + 0.008 + (o.delay || 0);
        const src = ctx.createBufferSource();
        src.buffer = this.getNoiseBuffer(ctx);
        const filter = ctx.createBiquadFilter();
        filter.type = o.type || 'lowpass';
        filter.frequency.setValueAtTime(o.freq || 600, t0);
        if (o.slideTo) {
          filter.frequency.exponentialRampToValueAtTime(Math.max(30, o.slideTo), t0 + duration);
        }
        filter.Q.value = o.q == null ? 0.7 : o.q;
        const gain = ctx.createGain();
        const peak = Math.max(0.0002, o.gain || 0.03);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(o.attack == null ? 0.01 : o.attack, duration * 0.4));
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.master);
        src.start(t0);
        src.stop(t0 + duration + 0.03);
      } catch (err) {
        /* 忽略音频调度失败 */
      }
    }

    click() {
      this.tone(520, 0.05, { type: 'triangle', gain: 0.025, slideTo: 620 });
    }

    step(layerKey) {
      const pitch = layerKey === 'top' ? 150 : layerKey === 'bottom' ? 105 : 120;
      this.noise(0.065, { gain: 0.022, freq: 520, type: 'lowpass' });
      this.tone(pitch, 0.06, { type: 'triangle', gain: 0.022, slideTo: pitch * 0.72 });
    }

    bump() {
      this.tone(92, 0.16, { type: 'sine', gain: 0.065, slideTo: 52 });
      this.noise(0.07, { gain: 0.028, freq: 260, type: 'lowpass' });
    }

    stair(up) {
      const notes = up ? [392, 523.25, 659.25, 783.99] : [659.25, 523.25, 392, 329.63];
      const self = this;
      notes.forEach(function (f, i) {
        self.tone(f, 0.18, { type: 'triangle', gain: 0.035, delay: i * 0.075 });
      });
      this.noise(0.36, { gain: 0.026, freq: up ? 500 : 1300, slideTo: up ? 1500 : 320, type: 'bandpass', q: 0.9 });
      this.tone(up ? 196 : 146.83, 0.34, { type: 'sine', gain: 0.035, delay: 0.04 });
    }

    checkpoint() {
      const self = this;
      [659.25, 880, 1318.51].forEach(function (f, i) {
        self.tone(f, 0.3, { type: 'sine', gain: 0.035, delay: i * 0.065 });
      });
    }

    star() {
      const self = this;
      [1046.5, 1318.51, 1567.98, 2093].forEach(function (f, i) {
        self.tone(f, 0.42, { type: 'triangle', gain: 0.034, delay: i * 0.075 });
      });
      this.tone(523.25, 0.55, { type: 'sine', gain: 0.03, delay: 0.05 });
      this.noise(0.2, { gain: 0.012, freq: 2600, type: 'highpass' });
    }

    rewind() {
      this.tone(310, 0.24, { type: 'triangle', gain: 0.036, slideTo: 155 });
      this.tone(207.65, 0.26, { type: 'sine', gain: 0.026, slideTo: 103.83, delay: 0.07 });
      this.noise(0.18, { gain: 0.018, freq: 1700, slideTo: 380, type: 'bandpass', q: 0.8 });
    }

    push() {
      this.noise(0.18, { gain: 0.03, freq: 360, type: 'lowpass' });
      this.tone(92, 0.12, { type: 'triangle', gain: 0.036, slideTo: 70 });
      this.noise(0.08, { gain: 0.016, freq: 900, type: 'bandpass', q: 0.9 });
    }

    door(open) {
      if (open) {
        [392, 523.25, 659.25].forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', gain: 0.028, delay: i * 0.055 }));
        this.noise(0.24, { gain: 0.022, freq: 480, slideTo: 1500, type: 'bandpass', q: 0.9 });
      } else {
        [329.63, 246.94, 164.81].forEach((f, i) => this.tone(f, 0.2, { type: 'triangle', gain: 0.025, delay: i * 0.045 }));
        this.noise(0.2, { gain: 0.022, freq: 1100, slideTo: 240, type: 'bandpass', q: 0.8 });
      }
    }

    key() {
      const self = this;
      [880, 1174.66, 1318.51].forEach(function (f, i) {
        self.tone(f, 0.2, { type: 'triangle', gain: 0.032, delay: i * 0.055 });
      });
      this.noise(0.16, { gain: 0.014, freq: 2400, type: 'highpass' });
    }

    unlock() {
      this.noise(0.1, { gain: 0.028, freq: 1500, type: 'bandpass', q: 1.4 });
      this.tone(220, 0.16, { type: 'square', gain: 0.016, slideTo: 165 });
      [523.25, 659.25, 783.99].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', gain: 0.032, delay: 0.07 + i * 0.06 }));
      this.noise(0.22, { gain: 0.018, freq: 380, slideTo: 1700, type: 'bandpass', q: 0.9, delay: 0.04 });
    }

    /* v0.8 第四关：弓弦、蒸汽、落水与溺水。 */
    shoot(fire) {
      this.tone(680, 0.09, { type: 'triangle', gain: 0.035, slideTo: 260 });
      this.noise(0.16, { gain: 0.03, freq: 2100, slideTo: 480, type: 'bandpass', q: 1.2 });
      if (fire) this.noise(0.22, { gain: 0.014, freq: 3200, type: 'highpass' });
    }

    steam() {
      this.noise(0.58, { gain: 0.045, freq: 3600, slideTo: 820, type: 'bandpass', q: 0.75 });
      this.tone(1180, 0.28, { type: 'sine', gain: 0.02, slideTo: 680 });
      this.tone(1568, 0.2, { type: 'triangle', gain: 0.014, slideTo: 988, delay: 0.05 });
    }

    splash() {
      this.noise(0.2, { gain: 0.03, freq: 1250, slideTo: 320, type: 'bandpass', q: 1.0 });
      this.tone(210, 0.16, { type: 'sine', gain: 0.024, slideTo: 118 });
    }

    drown() {
      this.tone(330, 0.82, { type: 'sine', gain: 0.055, slideTo: 62, attack: 0.02 });
      this.noise(0.86, { gain: 0.045, freq: 700, slideTo: 120, type: 'lowpass' });
      this.tone(196, 0.5, { type: 'triangle', gain: 0.03, slideTo: 70, delay: 0.14 });
    }

    fall() {
      this.tone(460, 0.62, { type: 'triangle', gain: 0.06, slideTo: 85, attack: 0.02 });
      this.noise(0.55, { gain: 0.036, freq: 1500, slideTo: 180, type: 'bandpass', q: 0.8 });
    }

    respawn() {
      this.tone(330, 0.24, { type: 'sine', gain: 0.04, slideTo: 660 });
      this.tone(495, 0.26, { type: 'sine', gain: 0.025, slideTo: 880, delay: 0.06 });
    }

    win() {
      const self = this;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      notes.forEach(function (f, i) {
        self.tone(f, 0.42, { type: 'triangle', gain: 0.045, delay: i * 0.095 });
      });
      this.tone(261.63, 1.0, { type: 'sine', gain: 0.04, delay: 0.28 });
      this.tone(392, 1.0, { type: 'sine', gain: 0.03, delay: 0.28 });
      this.tone(523.25, 1.0, { type: 'sine', gain: 0.03, delay: 0.28 });
    }
  }

  global.SoundEngine = SoundEngine;
})(window);
