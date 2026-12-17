export class AudioSystem {
  constructor() {
    this.context = null;
    this.master = null;
    this.volume = 0.65;
    this.nextBird = 0;
    this.time = 0;
  }

  async ensure() {
    if (!this.context) this.create();
    if (this.context.state === 'suspended') await this.context.resume();
  }

  create() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    this.context = new Context();
    this.master = this.context.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.context.destination);
    this.noiseBuffer = this.context.createBuffer(1, this.context.sampleRate * 4, this.context.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
    this.wind = this.createNoiseLoop(380, 0.055);
    this.rain = this.createNoiseLoop(1900, 0);
    this.engineOscillator = this.context.createOscillator();
    this.engineOscillator.type = 'sawtooth';
    this.engineOscillator.frequency.value = 52;
    this.engineFilter = this.context.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 240;
    this.engineGain = this.context.createGain();
    this.engineGain.gain.value = 0;
    this.engineOscillator.connect(this.engineFilter).connect(this.engineGain).connect(this.master);
    this.engineOscillator.start();
  }

  createNoiseLoop(frequency, volume) {
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = frequency;
    const gain = this.context.createGain();
    gain.gain.value = volume;
    source.connect(filter).connect(gain).connect(this.master);
    source.start();
    return { source, filter, gain };
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master && this.context) this.master.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.05);
  }

  tone(frequency, duration, volume = 0.08, type = 'sine', delay = 0) {
    if (!this.context || !this.master) return;
    const now = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.03);
  }

  playStation() {
    [392, 523.25, 659.25, 783.99].forEach((note, index) => this.tone(note, 0.7, 0.08, 'sine', index * 0.13));
  }

  playDiscovery() {
    this.tone(523.25, 0.4, 0.06);
    this.tone(783.99, 0.55, 0.05, 'sine', 0.12);
  }

  playScan() {
    this.tone(880, 0.16, 0.04);
    this.tone(1174.66, 0.32, 0.045, 'sine', 0.1);
  }

  playFootstep(sprinting = false, swimming = false) {
    if (!this.context) return;
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.playbackRate.value = swimming ? 0.65 : 0.85 + Math.random() * 0.3;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = swimming ? 700 : 170 + Math.random() * 70;
    filter.Q.value = 0.7;
    const gain = this.context.createGain();
    const now = this.context.currentTime;
    gain.gain.setValueAtTime(swimming ? 0.11 : sprinting ? 0.13 : 0.085, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (swimming ? 0.28 : 0.13));
    source.connect(filter).connect(gain).connect(this.master);
    source.start(now, Math.random() * 2, swimming ? 0.3 : 0.16);
  }

  playCraft() {
    this.tone(330, 0.16, 0.045, 'triangle');
    this.tone(554.37, 0.24, 0.04, 'triangle', 0.09);
  }

  playCapture() {
    this.tone(1800, 0.05, 0.05, 'square');
    this.tone(880, 0.18, 0.035, 'sine', 0.06);
  }

  playHorn() {
    this.tone(392, 0.22, 0.05, 'square');
    this.tone(494, 0.22, 0.035, 'square');
  }

  playBird() {
    const base = 1450 + Math.random() * 900;
    this.tone(base, 0.13, 0.014, 'sine');
    this.tone(base * 1.23, 0.16, 0.012, 'sine', 0.14);
    if (Math.random() > 0.5) this.tone(base * 1.08, 0.19, 0.01, 'sine', 0.33);
  }

  update(delta, weather, daylight, vehicleRatio = 0) {
    if (!this.context) return;
    this.time += delta;
    const now = this.context.currentTime;
    this.wind.gain.gain.setTargetAtTime(weather === 'rain' ? 0.09 : 0.045 + (1 - daylight) * 0.02, now, 0.8);
    this.rain.gain.gain.setTargetAtTime(weather === 'rain' ? 0.13 : 0, now, 0.8);
    const ratio = Math.max(0, Math.min(1, vehicleRatio || 0));
    this.engineGain.gain.setTargetAtTime(ratio > 0.01 ? 0.035 + ratio * 0.055 : 0, now, 0.12);
    this.engineOscillator.frequency.setTargetAtTime(52 + ratio * 105, now, 0.1);
    if (this.time > this.nextBird && daylight > 0.45 && weather === 'clear') {
      this.nextBird = this.time + 4 + Math.random() * 11;
      this.playBird();
    }
  }
}
