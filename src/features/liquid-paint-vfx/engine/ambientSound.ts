/**
 * The experience's own sound, made live in the browser (no files, nothing to download, free):
 * a soft cinematic pad and air that swell while the layers play, and a gentle whoosh each time a new
 * layer flies out. It follows Pause/Play and stays quiet under a video's own sound.
 *
 * Browsers only allow sound after a tap, so it starts on the first touch, click or key press.
 */
export class AmbientSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private enabled = true;
  private unlocked = false;
  private readonly unlock = () => { this.unlocked = true; this.start(); };

  constructor() {
    if (typeof window === 'undefined') return;
    for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, this.unlock, { once: true, capture: true, passive: true });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.start();
    else this.fade(0, 0.4);
  }

  private start(): void {
    if (!this.enabled || !this.unlocked) return;
    if (this.ctx) { void this.ctx.resume().catch(() => {}); return; }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      this.master = master;

      // Noise for the air and the whooshes.
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;

      // Pad: a low fifth, slightly detuned, through a slowly breathing low-pass.
      const pad = ctx.createGain();
      pad.gain.value = 0.5;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 520; lp.Q.value = 0.6;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.07; lfoGain.gain.value = 240;
      lfo.connect(lfoGain).connect(lp.frequency);
      lfo.start();
      for (const [f, g] of [[110, 0.16], [110.6, 0.12], [164.8, 0.09], [220.4, 0.05]] as const) {
        const o = ctx.createOscillator();
        o.type = 'triangle'; o.frequency.value = f;
        const og = ctx.createGain(); og.gain.value = g;
        o.connect(og).connect(lp);
        o.start();
      }
      // Air: quiet filtered noise.
      const air = ctx.createBufferSource();
      air.buffer = buf; air.loop = true;
      const airF = ctx.createBiquadFilter();
      airF.type = 'bandpass'; airF.frequency.value = 900; airF.Q.value = 0.4;
      const airG = ctx.createGain(); airG.gain.value = 0.035;
      air.connect(airF).connect(airG).connect(pad);
      air.start();
      lp.connect(pad).connect(master);

    } catch {
      this.ctx = null; // no sound on this device; everything else carries on
    }
  }

  /** How loud the experience is now (0..1), eased. */
  setLevel(level: number, underVideoSound: boolean): void {
    if (!this.ctx || !this.master) return;
    const target = this.enabled ? Math.max(0, Math.min(1, level)) * (underVideoSound ? 0.18 : 0.42) : 0;
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.35);
  }

  /** A soft whoosh as a layer flies out past the viewer. */
  whoosh(strength = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise || !this.enabled || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 1.4;
    f.frequency.setValueAtTime(260, t);
    f.frequency.exponentialRampToValueAtTime(1900 + Math.random() * 900, t + 0.55);
    f.frequency.exponentialRampToValueAtTime(420, t + 1.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.32 * strength, t + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 1.6);
  }

  private fade(to: number, time: number): void {
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(to, this.ctx.currentTime, time);
  }

  /** Quiet while the page is hidden or paused, without tearing the sound down. */
  suspend(hidden: boolean): void {
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend().catch(() => {});
    else if (this.enabled && this.unlocked) void this.ctx.resume().catch(() => {});
  }

  dispose(): void {
    for (const type of ['pointerdown', 'keydown'] as const) window.removeEventListener(type, this.unlock, { capture: true });
    void this.ctx?.close().catch(() => {});
    this.ctx = null; this.master = null;
  }
}

/**
 * The creator's own sound track (music or a voice), played with the experience.
 * It follows Pause/Play exactly, restarts on Replay and loops. Phones only allow sound after a tap,
 * so the first touch "unlocks" it (play + pause inside the tap), and from then on it plays freely.
 */
export class Soundtrack {
  private audio: HTMLAudioElement | null = null;
  private unlocked = false;
  private wantPlay = false;
  private readonly unlock = () => {
    this.unlocked = true;
    const a = this.audio;
    if (a && a.paused) {
      // Started and (unless wanted) paused again inside the tap: the browser now trusts this element.
      void a.play().then(() => { if (!this.wantPlay) a.pause(); }).catch(() => {});
    }
  };

  constructor() {
    if (typeof window === 'undefined') return;
    for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, this.unlock, { capture: true, passive: true });
  }

  set(url: string | null): void {
    if (this.audio?.src === url) return;
    if (this.audio) { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.audio = null; }
    if (!url) return;
    const a = new Audio();
    a.src = url;
    a.loop = true;
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    this.audio = a;
  }

  get active(): boolean { return !!this.audio; }

  /** Called every frame: play while the experience plays, pause otherwise. */
  sync(play: boolean, volume: number): void {
    const a = this.audio;
    this.wantPlay = play;
    if (!a) return;
    const v = Math.max(0, Math.min(1, volume));
    if (Math.abs(a.volume - v) > 0.01) a.volume = v;
    if (play && a.paused && this.unlocked) void a.play().catch(() => {});
    else if (!play && !a.paused) a.pause();
  }

  restart(): void {
    if (this.audio) { try { this.audio.currentTime = 0; } catch { /* not seekable yet */ } }
  }

  dispose(): void {
    for (const type of ['pointerdown', 'keydown'] as const) window.removeEventListener(type, this.unlock, { capture: true });
    this.set(null);
  }
}
