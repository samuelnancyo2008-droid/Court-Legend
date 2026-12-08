import type { ShotType, SurfaceType } from '@tennis/shared';

export interface AudioSettings {
  sfxEnabled: boolean;
  crowdEnabled: boolean;
  umpireVoiceEnabled: boolean;
  hapticsEnabled: boolean;
  volume: number; // 0..1
}

/**
 * Prozedurale Web-Audio-Engine (100 % offline-fähig, keine externen Audiodateien nötig)
 * plus haptisches Feedback über die Vibration API / Capacitor-Bridge.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private settings: AudioSettings = {
    sfxEnabled: true,
    crowdEnabled: true,
    umpireVoiceEnabled: true,
    hapticsEnabled: true,
    volume: 0.78,
  };

  public configure(next: Partial<AudioSettings>): void {
    this.settings = { ...this.settings, ...next };
  }

  public getSettings(): AudioSettings {
    return { ...this.settings };
  }

  /** Entsperrt den Web-Audio-Kontext nach dem ersten Touch-/Klick-Event. */
  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  /** Realistischer Schläger-Treffsound je Schlagart & Tempo + Haptik. */
  public playRacketHit(shotType: ShotType, power = 0.75, isLocalPlayer = true): void {
    if (isLocalPlayer) {
      this.vibrate(shotType === 'smash' || shotType === 'serve' ? [26] : [14]);
    }
    if (!this.settings.sfxEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = this.settings.volume * (0.45 + power * 0.45);

    // 1. Saiten-Körper-Resonanz (Oszillator-Sweep)
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    const baseFreq =
      shotType === 'smash' || shotType === 'serve'
        ? 235
        : shotType === 'slice' || shotType === 'dropshot'
          ? 340
          : shotType === 'volley'
            ? 290
            : 265;
    osc.type = shotType === 'slice' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(baseFreq * (0.95 + power * 0.2), now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.085);

    oscGain.gain.setValueAtTime(vol * 0.65, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(oscGain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);

    // 2. Knackiger Aufprall-Impuls (gefiltertes Rauschen)
    const noise = this.createNoiseBuffer(ctx, 0.09);
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(
      shotType === 'slice' ? 2400 : shotType === 'smash' ? 1450 : 1750,
      now
    );
    filter.Q.setValueAtTime(shotType === 'slice' ? 1.8 : 1.1, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(vol * 0.85, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    src.connect(filter).connect(nGain).connect(ctx.destination);
    src.start(now);
  }

  /** Belagabhängiger Ballaufprall (Sand = dumpf/körnig, Rasen = weich, Hartplatz = hell, Teppich = hallend). */
  public playBounce(surface: SurfaceType): void {
    if (!this.settings.sfxEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = this.settings.volume * 0.42;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    let startFreq = 165;
    let endFreq = 62;
    let dur = 0.065;

    if (surface === 'clay') {
      startFreq = 128;
      endFreq = 48;
      dur = 0.075;
    } else if (surface === 'grass') {
      startFreq = 112;
      endFreq = 44;
      dur = 0.06;
    } else if (surface === 'carpet') {
      startFreq = 205;
      endFreq = 78;
      dur = 0.085;
    }

    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.01);

    // Sandplatz-Knistern beim Aufprall
    if (surface === 'clay') {
      const noise = this.createNoiseBuffer(ctx, 0.06);
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 1800;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(vol * 0.28, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      src.connect(filter).connect(nGain).connect(ctx.destination);
      src.start(now);
    }
  }

  public playNetCord(): void {
    this.vibrate([12, 35, 12]);
    if (!this.settings.sfxEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const noise = this.createNoiseBuffer(ctx, 0.14);
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 820;
    filter.Q.value = 2.8;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(this.settings.volume * 0.48, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
  }

  /** Stadion-Publikumsapplaus (intensiver bei Winner/Ass/Matchsieg). */
  public playCrowdApplause(intensity: 'small' | 'big' = 'small'): void {
    if (!this.settings.crowdEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = intensity === 'big' ? 1.7 : 0.95;
    const noise = this.createNoiseBuffer(ctx, dur);
    const src = ctx.createBufferSource();
    src.buffer = noise;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(intensity === 'big' ? 1150 : 950, now);
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    const peak = this.settings.volume * (intensity === 'big' ? 0.24 : 0.13);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
  }

  /** Schiedsrichter-Call (optional per SpeechSynthesis + kurzem Signalton). */
  public announceUmpireCall(text: string, isFault = false): void {
    if (this.settings.sfxEnabled) {
      const ctx = this.ensureCtx();
      if (ctx) {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(isFault ? 310 : 580, now);
        osc.frequency.setValueAtTime(isFault ? 235 : 740, now + 0.08);
        gain.gain.setValueAtTime(this.settings.volume * 0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.24);
      }
    }

    if (
      this.settings.umpireVoiceEnabled &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'de-DE';
        utter.rate = 1.12;
        utter.pitch = 0.95;
        utter.volume = Math.min(1, this.settings.volume * 0.85);
        window.speechSynthesis.speak(utter);
      } catch {
        // Sprachausgabe im Browser optional
      }
    }
  }

  public playUiClick(): void {
    this.vibrate([8]);
    if (!this.settings.sfxEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    gain.gain.setValueAtTime(this.settings.volume * 0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public vibrate(pattern: number[]): void {
    if (!this.settings.hapticsEnabled) return;
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Nicht von jedem Gerät unterstützt
      }
    }
  }

  private ensureCtx(): AudioContext | null {
    if (!this.ctx) this.unlock();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}
