import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { GameState } from '../types/game';

interface Point {
  x: number;
  y: number;
}

type SabotageEffect = 'none' | 'invert' | 'blur';

interface PlayerWorm {
  id: 1 | 2;
  name: string;
  body: Point[];
  prevBody: Point[];
  dir: Point;
  inputQueue: Point[];
  pendingGrowth: number;
  timer: number; // ms remaining
  sabotage: SabotageEffect;
  sabotageTimer: number; // ms remaining
  colorHead: string;
  colorBody: string;
}

interface FoodItem {
  x: number;
  y: number;
  kind: 'food' | 'skull';
}

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  w: number;
  h: number;
  color: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

interface DuelHud {
  p1Len: number;
  p2Len: number;
  p1Time: number;
  p2Time: number;
  p1Sabotage: SabotageEffect;
  p1SabotageLeft: number;
  p2Sabotage: SabotageEffect;
  p2SabotageLeft: number;
  winner: 0 | 1 | 2; // 0 = draw
  winReason: string;
}

const COLS = 30;
const ROWS = 20;
const CELL = 28;
const CANVAS_W = COLS * CELL; // 840
const CANVAS_H = ROWS * CELL; // 560
const MAX_TIMER_MS = 25000;
const WIN_SEGMENTS = 30;

const CONFETTI_COLORS = ['#10B981', '#F97316', '#38BDF8', '#FACC15', '#F43F5E', '#A855F7'];

interface LocalDuelSnakeProps {
  onBackToMenu: () => void;
}

export const LocalDuelSnake: React.FC<LocalDuelSnakeProps> = ({ onBackToMenu }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [gameState, setGameState] = useState<GameState>('TITLE_MENU');
  const gameStateRef = useRef<GameState>('TITLE_MENU');

  const [hud, setHud] = useState<DuelHud>({
    p1Len: 5,
    p2Len: 5,
    p1Time: MAX_TIMER_MS,
    p2Time: MAX_TIMER_MS,
    p1Sabotage: 'none',
    p1SabotageLeft: 0,
    p2Sabotage: 'none',
    p2SabotageLeft: 0,
    winner: 0,
    winReason: '',
  });

  const simRef = useRef({
    p1: null as unknown as PlayerWorm,
    p2: null as unknown as PlayerWorm,
    items: [] as FoodItem[],
    particles: [] as Particle[],
    confetti: [] as ConfettiPiece[],
    stepAccumulator: 0,
    skullSpawnTimer: 6000,
    winner: 0 as 0 | 1 | 2,
    winReason: '',
  });

  const setStateSynced = useCallback((next: GameState) => {
    gameStateRef.current = next;
    setGameState(next);
  }, []);

  const syncHud = useCallback(() => {
    const s = simRef.current;
    if (!s.p1 || !s.p2) return;
    setHud({
      p1Len: s.p1.body.length,
      p2Len: s.p2.body.length,
      p1Time: s.p1.timer,
      p2Time: s.p2.timer,
      p1Sabotage: s.p1.sabotage,
      p1SabotageLeft: s.p1.sabotageTimer,
      p2Sabotage: s.p2.sabotage,
      p2SabotageLeft: s.p2.sabotageTimer,
      winner: s.winner,
      winReason: s.winReason,
    });
  }, []);

  const spawnParticles = (gx: number, gy: number, color: string, count = 14) => {
    const cx = gx * CELL + CELL / 2;
    const cy = gy * CELL + CELL / 2;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 160;
      simRef.current.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
        color,
        size: 3 + Math.random() * 3,
      });
    }
  };

  const spawnConfetti = () => {
    const s = simRef.current;
    s.confetti = [];
    for (let i = 0; i < 120; i++) {
      s.confetti.push({
        x: Math.random() * CANVAS_W,
        y: -Math.random() * CANVAS_H * 0.7,
        vx: (Math.random() - 0.5) * 140,
        vy: 110 + Math.random() * 190,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 9,
        w: 7 + Math.random() * 6,
        h: 4 + Math.random() * 5,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      });
    }
  };

  const spawnItem = (kind: 'food' | 'skull', centerBias = true) => {
    const s = simRef.current;
    for (let attempt = 0; attempt < 200; attempt++) {
      // Center Tug-of-War arena bias: columns 9..20, rows 4..15
      const x = centerBias
        ? 9 + Math.floor(Math.random() * 12)
        : 2 + Math.floor(Math.random() * (COLS - 4));
      const y = centerBias
        ? 4 + Math.floor(Math.random() * 12)
        : 2 + Math.floor(Math.random() * (ROWS - 4));

      const occupied =
        s.p1.body.some((seg) => seg.x === x && seg.y === y) ||
        s.p2.body.some((seg) => seg.x === x && seg.y === y) ||
        s.items.some((it) => it.x === x && it.y === y);
      if (!occupied) {
        s.items.push({ x, y, kind });
        return;
      }
    }
  };

  const resetAndStart = useCallback(() => {
    const s = simRef.current;
    const midY = Math.floor(ROWS / 2);

    const p1Body: Point[] = [
      { x: 5, y: midY },
      { x: 4, y: midY },
      { x: 3, y: midY },
      { x: 2, y: midY },
      { x: 1, y: midY },
    ];
    const p2Body: Point[] = [
      { x: COLS - 6, y: midY },
      { x: COLS - 5, y: midY },
      { x: COLS - 4, y: midY },
      { x: COLS - 3, y: midY },
      { x: COLS - 2, y: midY },
    ];

    s.p1 = {
      id: 1,
      name: 'Pemain 1 (Hijau)',
      body: p1Body,
      prevBody: p1Body.map((p) => ({ ...p })),
      dir: { x: 1, y: 0 },
      inputQueue: [],
      pendingGrowth: 0,
      timer: MAX_TIMER_MS,
      sabotage: 'none',
      sabotageTimer: 0,
      colorHead: '#34D399',
      colorBody: '#059669',
    };

    s.p2 = {
      id: 2,
      name: 'Pemain 2 (Oranye)',
      body: p2Body,
      prevBody: p2Body.map((p) => ({ ...p })),
      dir: { x: -1, y: 0 },
      inputQueue: [],
      pendingGrowth: 0,
      timer: MAX_TIMER_MS,
      sabotage: 'none',
      sabotageTimer: 0,
      colorHead: '#FB923C',
      colorBody: '#EA580C',
    };

    s.items = [];
    s.particles = [];
    s.confetti = [];
    s.stepAccumulator = 0;
    s.skullSpawnTimer = 5500;
    s.winner = 0;
    s.winReason = '';

    // 3 food orbs in center arena
    spawnItem('food', true);
    spawnItem('food', true);
    spawnItem('food', false);

    soundEngine.playClick();
    syncHud();
    setStateSynced('PLAYING');
  }, [setStateSynced, syncHud]);

  const queuePlayerDir = useCallback((playerNum: 1 | 2, dx: number, dy: number) => {
    if (gameStateRef.current !== 'PLAYING') return;
    const p = playerNum === 1 ? simRef.current.p1 : simRef.current.p2;
    if (!p) return;

    // Apply inverted controls sabotage!
    const actualDx = p.sabotage === 'invert' ? -dx : dx;
    const actualDy = p.sabotage === 'invert' ? -dy : dy;

    const lastPlanned = p.inputQueue.length > 0 ? p.inputQueue[p.inputQueue.length - 1] : p.dir;
    if ((lastPlanned.x === -actualDx && lastPlanned.y === -actualDy) || (lastPlanned.x === actualDx && lastPlanned.y === actualDy)) {
      return;
    }
    if (p.inputQueue.length < 3) {
      p.inputQueue.push({ x: actualDx, y: actualDy });
    }
  }, []);

  // Dual Keyboard Controls: P1 = WASD, P2 = Arrow Keys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
        if (gameStateRef.current === 'PLAYING' || gameStateRef.current === 'PAUSED') {
          e.preventDefault();
        }
      }

      // Player 1 (WASD)
      if (k === 'w') queuePlayerDir(1, 0, -1);
      else if (k === 's') queuePlayerDir(1, 0, 1);
      else if (k === 'a') queuePlayerDir(1, -1, 0);
      else if (k === 'd') queuePlayerDir(1, 1, 0);
      // Player 2 (Arrows)
      else if (e.key === 'ArrowUp') queuePlayerDir(2, 0, -1);
      else if (e.key === 'ArrowDown') queuePlayerDir(2, 0, 1);
      else if (e.key === 'ArrowLeft') queuePlayerDir(2, -1, 0);
      else if (e.key === 'ArrowRight') queuePlayerDir(2, 1, 0);
      // Pause
      else if (k === ' ' || k === 'escape') {
        if (gameStateRef.current === 'PLAYING') setStateSynced('PAUSED');
        else if (gameStateRef.current === 'PAUSED') setStateSynced('PLAYING');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queuePlayerDir, setStateSynced]);

  // Main 60fps loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const declareWinner = (winner: 0 | 1 | 2, reason: string) => {
      const s = simRef.current;
      s.winner = winner;
      s.winReason = reason;
      spawnConfetti();
      soundEngine.playVictory();
      syncHud();
      setStateSynced('GAME_OVER');
    };

    const stepSimulation = (dtMs: number) => {
      const s = simRef.current;
      const p1 = s.p1;
      const p2 = s.p2;
      if (!p1 || !p2) return;

      // Update countdown timers (Tug of War)
      p1.timer = Math.max(0, p1.timer - dtMs);
      p2.timer = Math.max(0, p2.timer - dtMs);

      if (p1.timer <= 0 && p2.timer <= 0) {
        declareWinner(p1.body.length >= p2.body.length ? 1 : 2, 'Waktu habis bersamaan');
        return;
      } else if (p1.timer <= 0) {
        declareWinner(2, 'Waktu Pemain 1 habis (Tarik Tambang)');
        return;
      } else if (p2.timer <= 0) {
        declareWinner(1, 'Waktu Pemain 2 habis (Tarik Tambang)');
        return;
      }

      // Sabotage durations
      if (p1.sabotageTimer > 0) {
        p1.sabotageTimer = Math.max(0, p1.sabotageTimer - dtMs);
        if (p1.sabotageTimer === 0) p1.sabotage = 'none';
      }
      if (p2.sabotageTimer > 0) {
        p2.sabotageTimer = Math.max(0, p2.sabotageTimer - dtMs);
        if (p2.sabotageTimer === 0) p2.sabotage = 'none';
      }

      // Periodically spawn Skull Sabotage item in center
      s.skullSpawnTimer -= dtMs;
      if (s.skullSpawnTimer <= 0) {
        s.skullSpawnTimer = 6500 + Math.random() * 2500;
        if (s.items.filter((it) => it.kind === 'skull').length < 1) {
          spawnItem('skull', true);
        }
      }

      // Ensure 3 food orbs active
      while (s.items.filter((it) => it.kind === 'food').length < 3) {
        spawnItem('food', true);
      }

      const stepInterval = 115;
      s.stepAccumulator += dtMs;

      while (s.stepAccumulator >= stepInterval) {
        s.stepAccumulator -= stepInterval;

        if (p1.inputQueue.length > 0) p1.dir = p1.inputQueue.shift()!;
        if (p2.inputQueue.length > 0) p2.dir = p2.inputQueue.shift()!;

        p1.prevBody = p1.body.map((p) => ({ ...p }));
        p2.prevBody = p2.body.map((p) => ({ ...p }));

        const n1 = { x: p1.body[0].x + p1.dir.x, y: p1.body[0].y + p1.dir.y };
        const n2 = { x: p2.body[0].x + p2.dir.x, y: p2.body[0].y + p2.dir.y };

        // Check crashes simultaneously
        const p1Wall = n1.x < 0 || n1.x >= COLS || n1.y < 0 || n1.y >= ROWS;
        const p2Wall = n2.x < 0 || n2.x >= COLS || n2.y < 0 || n2.y >= ROWS;

        const p1Self = p1.body.slice(0, -1).some((seg) => seg.x === n1.x && seg.y === n1.y);
        const p2Self = p2.body.slice(0, -1).some((seg) => seg.x === n2.x && seg.y === n2.y);

        const headOn = n1.x === n2.x && n1.y === n2.y;
        const p1HitP2 = p2.body.some((seg) => seg.x === n1.x && seg.y === n1.y);
        const p2HitP1 = p1.body.some((seg) => seg.x === n2.x && seg.y === n2.y);

        const p1Dead = p1Wall || p1Self || headOn || p1HitP2;
        const p2Dead = p2Wall || p2Self || headOn || p2HitP1;

        if (p1Dead && p2Dead) {
          spawnParticles(n1.x, n1.y, '#34D399', 20);
          spawnParticles(n2.x, n2.y, '#FB923C', 20);
          if (p1.body.length > p2.body.length) declareWinner(1, 'Tabrakan ganda (P1 lebih panjang)');
          else if (p2.body.length > p1.body.length) declareWinner(2, 'Tabrakan ganda (P2 lebih panjang)');
          else declareWinner(0, 'Tabrakan ganda seimbang');
          return;
        } else if (p1Dead) {
          spawnParticles(n1.x, n1.y, '#34D399', 24);
          declareWinner(2, p1Wall ? 'Pemain 1 menabrak dinding' : 'Pemain 1 menabrak badan');
          return;
        } else if (p2Dead) {
          spawnParticles(n2.x, n2.y, '#FB923C', 24);
          declareWinner(1, p2Wall ? 'Pemain 2 menabrak dinding' : 'Pemain 2 menabrak badan');
          return;
        }

        // Advance both worms
        p1.body.unshift(n1);
        if (p1.pendingGrowth > 0) p1.pendingGrowth--;
        else p1.body.pop();

        p2.body.unshift(n2);
        if (p2.pendingGrowth > 0) p2.pendingGrowth--;
        else p2.body.pop();

        // Check item pickups for both players
        const handlePickup = (picker: PlayerWorm, opponent: PlayerWorm, headPos: Point) => {
          for (let i = s.items.length - 1; i >= 0; i--) {
            const it = s.items[i];
            if (it.x === headPos.x && it.y === headPos.y) {
              s.items.splice(i, 1);
              if (it.kind === 'food') {
                picker.pendingGrowth += 1;
                picker.timer = Math.min(MAX_TIMER_MS, picker.timer + 1800);
                opponent.timer = Math.max(0, opponent.timer - 2600);
                spawnParticles(headPos.x, headPos.y, picker.colorHead, 14);
                soundEngine.playEat(1);
              } else {
                // Skull Sabotage! Alternate or random between Inverted Controls and Blurred Screen
                const effect: SabotageEffect = Math.random() < 0.55 ? 'invert' : 'blur';
                opponent.sabotage = effect;
                opponent.sabotageTimer = 5000;
                spawnParticles(headPos.x, headPos.y, '#F43F5E', 22);
                soundEngine.playSabotage();
              }
            }
          }
        };

        handlePickup(p1, p2, n1);
        handlePickup(p2, p1, n2);

        // Win by reaching 30 segments
        if (p1.body.length >= WIN_SEGMENTS && p2.body.length >= WIN_SEGMENTS) {
          declareWinner(0, 'Kedua pemain mencapai 30 segmen bersamaan');
          return;
        } else if (p1.body.length >= WIN_SEGMENTS) {
          declareWinner(1, 'Pemain 1 mencapai 30 segmen lebih dulu!');
          return;
        } else if (p2.body.length >= WIN_SEGMENTS) {
          declareWinner(2, 'Pemain 2 mencapai 30 segmen lebih dulu!');
          return;
        }
      }

      // Particles decay
      const dtSec = dtMs / 1000;
      for (let i = s.particles.length - 1; i >= 0; i--) {
        const p = s.particles[i];
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        p.life -= dtSec;
        if (p.life <= 0) s.particles.splice(i, 1);
      }
    };

    const drawSkull = (ctx: CanvasRenderingContext2D, cx: number, cy: number, now: number) => {
      const pulse = 1 + Math.sin(now * 0.008) * 0.1;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(pulse, pulse);
      ctx.shadowColor = '#F43F5E';
      ctx.shadowBlur = 16;

      // Skull cranium
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(0, -2, 9, Math.PI, 0, false);
      ctx.lineTo(8, 5);
      ctx.lineTo(5, 9);
      ctx.lineTo(-5, 9);
      ctx.lineTo(-8, 5);
      ctx.closePath();
      ctx.fill();

      // Eyes & nose
      ctx.fillStyle = '#E11D48';
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(-3.5, -1, 2.2, 0, Math.PI * 2);
      ctx.arc(3.5, -1, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillRect(-1, 3, 2, 3);
      ctx.restore();
    };

    const drawFrame = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const s = simRef.current;

      // Arena floor
      ctx.fillStyle = '#0B101B';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Left (P1 Green tint) and Right (P2 Orange tint) subtle arena zones + Center Tug Zone
      ctx.fillStyle = 'rgba(16, 185, 129, 0.035)';
      ctx.fillRect(0, 0, CANVAS_W / 2, CANVAS_H);
      ctx.fillStyle = 'rgba(249, 115, 22, 0.035)';
      ctx.fillRect(CANVAS_W / 2, 0, CANVAS_W / 2, CANVAS_H);

      // Center competitive zone border
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(9 * CELL, 4 * CELL, 12 * CELL, 12 * CELL);
      ctx.restore();

      // Subtle grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = 0; c <= COLS; c++) {
        ctx.moveTo(c * CELL + 0.5, 0);
        ctx.lineTo(c * CELL + 0.5, CANVAS_H);
      }
      for (let r = 0; r <= ROWS; r++) {
        ctx.moveTo(0, r * CELL + 0.5);
        ctx.lineTo(CANVAS_W, r * CELL + 0.5);
      }
      ctx.stroke();

      // Items
      for (const it of s.items) {
        const cx = it.x * CELL + CELL / 2;
        const cy = it.y * CELL + CELL / 2;
        if (it.kind === 'food') {
          ctx.save();
          ctx.shadowColor = '#FACC15';
          ctx.shadowBlur = 14;
          ctx.fillStyle = '#FACC15';
          ctx.beginPath();
          ctx.arc(cx, cy, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FEF9C3';
          ctx.beginPath();
          ctx.arc(cx - 2, cy - 2, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          drawSkull(ctx, cx, cy, now);
        }
      }

      // Draw worms
      const t = gameStateRef.current === 'PLAYING' ? Math.min(1, s.stepAccumulator / 115) : 1;
      const drawWorm = (w: PlayerWorm | undefined) => {
        if (!w || w.body.length === 0) return;
        for (let i = w.body.length - 1; i >= 0; i--) {
          const curr = w.body[i];
          const prev = w.prevBody[i] || curr;
          const ix = (prev.x + (curr.x - prev.x) * t) * CELL + CELL / 2;
          const iy = (prev.y + (curr.y - prev.y) * t) * CELL + CELL / 2;
          const segR = CELL * 0.42 * (1 - (i / Math.max(1, w.body.length)) * 0.3);

          ctx.save();
          ctx.fillStyle = i === 0 ? w.colorHead : w.colorBody;
          if (w.sabotage === 'invert' && i === 0) {
            ctx.strokeStyle = '#F43F5E';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(ix, iy, segR + 4, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(ix, iy, segR, 0, Math.PI * 2);
          ctx.fill();

          if (i === 0) {
            const ex = w.dir.x * 4;
            const ey = w.dir.y * 4;
            const px = -w.dir.y * 4;
            const py = w.dir.x * 4;
            ctx.fillStyle = '#0B101B';
            ctx.beginPath();
            ctx.arc(ix + ex + px, iy + ey + py, 2.3, 0, Math.PI * 2);
            ctx.arc(ix + ex - px, iy + ey - py, 2.3, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      };

      drawWorm(s.p1);
      drawWorm(s.p2);

      // Sabotage Blur Fog over victim's side/surroundings if 'blur' sabotage active
      const drawBlurSabotage = (victim: PlayerWorm | undefined, isLeftHalf: boolean) => {
        if (!victim || victim.sabotage !== 'blur' || gameStateRef.current !== 'PLAYING') return;
        const startX = isLeftHalf ? 0 : CANVAS_W / 2;
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fillRect(startX, 0, CANVAS_W / 2, CANVAS_H);
        // Static interference bars
        ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
        for (let y = ((now * 0.15) % 40) - 40; y < CANVAS_H; y += 40) {
          ctx.fillRect(startX, y, CANVAS_W / 2, 16);
        }
        ctx.fillStyle = '#FDA4AF';
        ctx.font = '700 16px "Outfit", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('LAYAR KABUR!', startX + CANVAS_W / 4, CANVAS_H / 2);
        ctx.restore();
      };

      drawBlurSabotage(s.p1, true);
      drawBlurSabotage(s.p2, false);

      // Particles
      for (const p of s.particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Victory Confetti Animation
      for (const c of s.confetti) {
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(c.rot);
        ctx.fillStyle = c.color;
        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
        ctx.restore();
      }
    };

    const loop = (now: number) => {
      const dtMs = Math.min(50, now - lastTime);
      lastTime = now;

      if (gameStateRef.current === 'PLAYING') {
        stepSimulation(dtMs);
        hudTimer += dtMs;
        if (hudTimer >= 75) {
          hudTimer = 0;
          syncHud();
        }
      } else if (gameStateRef.current === 'GAME_OVER') {
        const s = simRef.current;
        const dtSec = dtMs / 1000;
        for (const c of s.confetti) {
          c.x += c.vx * dtSec;
          c.y += c.vy * dtSec;
          c.rot += c.vRot * dtSec;
          if (c.y > CANVAS_H + 20) {
            c.y = -15;
            c.x = Math.random() * CANVAS_W;
          }
        }
      }

      drawFrame(now);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [setStateSynced, syncHud]);

  const totalLen = Math.max(1, hud.p1Len + hud.p2Len);
  const p1Share = (hud.p1Len / totalLen) * 100;

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-6">
      {/* Header & Tug-of-War Scoreboard */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#121826] px-5 py-3.5">
        <div className="flex items-center gap-4">
          <button
            onClick={onBackToMenu}
            className="rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            Kembali ke Lobi
          </button>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">Duel Lokal 2 Pemain</h2>
            <p className="text-xs text-slate-400">Mode Tarik Tambang · Target 30 Segmen · Sabotase Tengkorak</p>
          </div>
        </div>

        {(gameState === 'PLAYING' || gameState === 'PAUSED') && (
          <button
            onClick={() => setStateSynced(gameState === 'PLAYING' ? 'PAUSED' : 'PLAYING')}
            className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            {gameState === 'PLAYING' ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {gameState === 'PLAYING' ? 'Jeda' : 'Lanjut'}
          </button>
        )}
      </div>

      {/* Dual Player Tug-of-War HUD Strip */}
      <div className="grid grid-cols-1 items-center gap-4 rounded-xl border border-slate-800 bg-[#121826] p-4 md:grid-cols-[1fr_240px_1fr]">
        {/* Player 1 */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-400">
              <span>Pemain 1 (Hijau)</span>
              <span className="font-mono text-xs font-normal text-slate-400">WASD</span>
            </div>
            <div className="mt-0.5 text-xs text-slate-300">
              {hud.p1Sabotage !== 'none' ? (
                <span className="font-semibold text-rose-400">
                  {hud.p1Sabotage === 'invert' ? 'Kontrol Terbalik' : 'Layar Kabur'} ({(hud.p1SabotageLeft / 1000).toFixed(1)}d)
                </span>
              ) : (
                <span className="text-slate-400">Kondisi Normal</span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-5 text-right">
            <div>
              <div className="text-[11px] text-slate-400">Segmen</div>
              <div className="font-mono text-xl font-bold text-emerald-400 tabular-nums">
                {hud.p1Len}/{WIN_SEGMENTS}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Waktu</div>
              <div className={`font-mono text-xl font-bold tabular-nums ${hud.p1Time < 6000 ? 'text-rose-400' : 'text-slate-100'}`}>
                {(hud.p1Time / 1000).toFixed(1)}d
              </div>
            </div>
          </div>
        </div>

        {/* Center Tug-of-War Balance Bar */}
        <div className="flex flex-col items-center gap-1.5 px-2">
          <div className="text-[11px] font-semibold text-slate-300">Tarik Tambang Segmen</div>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-emerald-500 transition-[width] duration-150" style={{ width: `${p1Share}%` }} />
            <div className="h-full flex-1 bg-orange-500" />
          </div>
        </div>

        {/* Player 2 */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-5">
            <div>
              <div className="text-[11px] text-slate-400">Waktu</div>
              <div className={`font-mono text-xl font-bold tabular-nums ${hud.p2Time < 6000 ? 'text-rose-400' : 'text-slate-100'}`}>
                {(hud.p2Time / 1000).toFixed(1)}d
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Segmen</div>
              <div className="font-mono text-xl font-bold text-orange-400 tabular-nums">
                {hud.p2Len}/{WIN_SEGMENTS}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="flex items-center justify-end gap-2 text-sm font-bold text-orange-400">
              <span className="font-mono text-xs font-normal text-slate-400">Panah</span>
              <span>Pemain 2 (Oranye)</span>
            </div>
            <div className="mt-0.5 text-xs text-slate-300">
              {hud.p2Sabotage !== 'none' ? (
                <span className="font-semibold text-rose-400">
                  {hud.p2Sabotage === 'invert' ? 'Kontrol Terbalik' : 'Layar Kabur'} ({(hud.p2SabotageLeft / 1000).toFixed(1)}d)
                </span>
              ) : (
                <span className="text-slate-400">Kondisi Normal</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Arena Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-[#0B101B]">
        <canvas ref={canvasRef} width={CANVAS_W} height={CANVAS_H} className="block h-auto w-full select-none" />

        {/* Title Overlay */}
        {gameState === 'TITLE_MENU' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B101B]/90 p-6 text-center backdrop-blur-sm">
            <h3 className="font-display text-3xl font-bold text-white">Duel Lokal 2 Pemain</h3>
            <p className="mt-2 max-w-lg text-sm text-slate-300">
              Pemain 1 (<span className="font-semibold text-emerald-400">WASD</span>) melawan Pemain 2 (<span className="font-semibold text-orange-400">Tombol Panah</span>). Makan makanan di tengah arena untuk memperpanjang cacing sekaligus mengurangi waktu lawan! Ambil Tengkorak untuk menyabotase lawan selama 5 detik.
            </p>
            <button
              onClick={resetAndStart}
              className="mt-6 rounded-lg bg-orange-500 px-7 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-orange-400"
            >
              Mulai Duel
            </button>
          </div>
        )}

        {/* Pause Overlay */}
        {gameState === 'PAUSED' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B101B]/82 p-6 text-center backdrop-blur-sm">
            <h3 className="font-display text-2xl font-bold text-white">Duel Dijeda</h3>
            <div className="mt-5 flex items-center gap-3">
              <button
                onClick={() => setStateSynced('PLAYING')}
                className="rounded-lg bg-orange-500 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:bg-orange-400"
              >
                Lanjutkan
              </button>
              <button
                onClick={resetAndStart}
                className="rounded-lg border border-slate-700 bg-slate-800 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
              >
                Ulangi Duel
              </button>
            </div>
          </div>
        )}

        {/* Victory + Confetti Overlay */}
        {gameState === 'GAME_OVER' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B101B]/78 p-6 text-center backdrop-blur-[2px]">
            <div className="text-xs font-semibold text-amber-400">Pertandingan Selesai</div>
            <h3
              className={`mt-1 font-display text-4xl font-extrabold ${
                hud.winner === 1 ? 'text-emerald-400' : hud.winner === 2 ? 'text-orange-400' : 'text-slate-100'
              }`}
            >
              {hud.winner === 1 ? 'Pemain 1 Menang!' : hud.winner === 2 ? 'Pemain 2 Menang!' : 'Seri!'}
            </h3>
            <p className="mt-2 text-sm text-slate-200">{hud.winReason}</p>
            <div className="mt-5 flex items-center gap-10 border-y border-slate-700/80 bg-slate-950/60 px-8 py-4 rounded-lg">
              <div>
                <div className="text-xs text-emerald-400">Pemain 1</div>
                <div className="font-mono text-2xl font-bold text-white tabular-nums">{hud.p1Len} segmen</div>
              </div>
              <div>
                <div className="text-xs text-orange-400">Pemain 2</div>
                <div className="font-mono text-2xl font-bold text-white tabular-nums">{hud.p2Len} segmen</div>
              </div>
            </div>
            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={resetAndStart}
                className="flex items-center gap-2 rounded-lg bg-emerald-500 px-6 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" />
                Tanding Ulang
              </button>
              <button
                onClick={onBackToMenu}
                className="rounded-lg border border-slate-700 bg-slate-800 px-5 py-3 text-sm font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
              >
                Pilih Mode Lain
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
