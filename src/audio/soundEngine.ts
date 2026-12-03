import { STORAGE_KEYS } from '../types/game';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean = false;

  constructor() {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SOUND_MUTED);
      this.muted = saved === 'true';
    } catch {
      this.muted = false;
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    try {
      localStorage.setItem(STORAGE_KEYS.SOUND_MUTED, String(mute));
    } catch {
      // Ignore storage failures
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.playClick();
    }
    return this.muted;
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume: number = 0.12,
    delay: number = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const startTime = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  public playClick(): void {
    this.playTone(540, 720, 0.06, 'triangle', 0.08);
  }

  public playEat(multiplier: number = 1): void {
    const base = multiplier > 1 ? 660 : 520;
    this.playTone(base, base * 1.35, 0.09, 'sine', 0.12);
    if (multiplier > 1) {
      this.playTone(base * 1.5, base * 1.9, 0.1, 'triangle', 0.08, 0.04);
    }
  }

  public playPowerUp(kind: 'gold' | 'magnet' | 'speed' | 'shield' = 'gold'): void {
    if (kind === 'gold') {
      this.playTone(587.33, 587.33, 0.08, 'triangle', 0.12, 0);
      this.playTone(783.99, 783.99, 0.09, 'triangle', 0.12, 0.06);
      this.playTone(1046.5, 1174.66, 0.18, 'sine', 0.14, 0.12);
    } else if (kind === 'magnet') {
      this.playTone(330, 660, 0.16, 'sine', 0.11, 0);
      this.playTone(495, 990, 0.18, 'triangle', 0.1, 0.07);
    } else if (kind === 'speed') {
      this.playTone(440, 880, 0.12, 'sawtooth', 0.07, 0);
      this.playTone(660, 1320, 0.14, 'triangle', 0.09, 0.06);
    } else {
      this.playTone(392, 523.25, 0.14, 'sine', 0.12, 0);
      this.playTone(523.25, 783.99, 0.16, 'sine', 0.12, 0.07);
    }
  }

  public playLaserWarn(): void {
    this.playTone(760, 680, 0.07, 'square', 0.04, 0);
  }

  public playEliminate(): void {
    this.playTone(220, 75, 0.22, 'sawtooth', 0.12, 0);
    this.playTone(440, 660, 0.14, 'triangle', 0.1, 0.05);
  }

  public playKeyCollect(): void {
    this.playTone(659.25, 659.25, 0.07, 'sine', 0.12, 0);
    this.playTone(987.77, 1318.51, 0.16, 'sine', 0.14, 0.06);
  }

  public playPortalOpen(): void {
    this.playTone(261.63, 392.0, 0.16, 'triangle', 0.11, 0);
    this.playTone(392.0, 523.25, 0.18, 'triangle', 0.11, 0.1);
    this.playTone(523.25, 783.99, 0.25, 'sine', 0.13, 0.2);
  }

  public playHazardHit(): void {
    this.playTone(190, 85, 0.16, 'sawtooth', 0.12, 0);
  }

  public playShootBomb(): void {
    this.playTone(320, 920, 0.14, 'sawtooth', 0.1, 0);
    this.playTone(180, 70, 0.18, 'triangle', 0.12, 0.08);
  }

  public playBossDefeat(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.playTone(n, n * 1.04, 0.2, 'triangle', 0.13, i * 0.08);
    });
  }

  public playSabotage(): void {
    this.playTone(260, 140, 0.14, 'square', 0.09, 0);
    this.playTone(210, 110, 0.18, 'sawtooth', 0.09, 0.1);
  }

  public playVictory(): void {
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    chord.forEach((freq, idx) => {
      this.playTone(freq, freq, 0.24, 'triangle', 0.12, idx * 0.07);
    });
  }

  public playGameOver(): void {
    this.playTone(340, 240, 0.18, 'sawtooth', 0.1, 0);
    this.playTone(240, 160, 0.22, 'sawtooth', 0.1, 0.14);
    this.playTone(160, 75, 0.34, 'triangle', 0.12, 0.3);
  }
}

export const soundEngine = new SoundEngine();
