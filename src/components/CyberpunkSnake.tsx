import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Pause, Play, RotateCcw } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { GameState, STORAGE_KEYS } from '../types/game';

interface Point {
  x: number;
  y: number;
}

type OrbType = 'blue' | 'gold' | 'purple' | 'red';

interface Orb {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  type: OrbType;
  spawnTime: number;
  ttl?: number; // optional expiry for bonus orbs
}

interface LaserWall {
  id: number;
  orientation: 'h' | 'v';
  index: number; // row or col
  start: number;
  end: number;
  phase: 'warning' | 'active';
  timer: number; // remaining ms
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

interface TrailDot {
  x: number;
  y: number;
  alpha: number;
  color: string;
}

interface HudSnapshot {
  score: number;
  highScore: number;
  length: number;
  multiplierLeft: number; // ms
  magnetLeft: number; // ms
  speedLeft: number; // ms
  laserStatus: 'aman' | 'peringatan' | 'aktif';
}

const COLS = 28;
const ROWS = 20;
const CELL = 28;
const CANVAS_W = COLS * CELL; // 784
const CANVAS_H = ROWS * CELL; // 560

const ORB_META: Record<OrbType, { color: string; glow: string; label: string; points: number }> = {
  blue: { color: '#38BDF8', glow: 'rgba(56, 189, 248, 0.85)', label: 'Orb Biru (+10)', points: 10 },
  gold: { color: '#FACC15', glow: 'rgba(250, 204, 21, 0.9)', label: 'Orb Emas (2x 5d)', points: 50 },
  purple: { color: '#C084FC', glow: 'rgba(192, 132, 252, 0.9)', label: 'Orb Ungu (Magnet 7d)', points: 15 },
  red: { color: '#F43F5E', glow: 'rgba(244, 63, 94, 0.9)', label: 'Orb Merah (Speed + Kebal 4d)', points: 15 },
};

interface CyberpunkSnakeProps {
  onBackToMenu: () => void;
}

export const CyberpunkSnake: React.FC<CyberpunkSnakeProps> = ({ onBackToMenu }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [gameState, setGameState] = useState<GameState>('TITLE_MENU');
  const gameStateRef = useRef<GameState>('TITLE_MENU');

  const [hud, setHud] = useState<HudSnapshot>(() => {
    let savedHigh = 0;
    try {
      savedHigh = parseInt(localStorage.getItem(STORAGE_KEYS.CYBERPUNK_HIGH) || '0', 10) || 0;
    } catch {
      savedHigh = 0;
    }
    return {
      score: 0,
      highScore: savedHigh,
      length: 4,
      multiplierLeft: 0,
      magnetLeft: 0,
      speedLeft: 0,
      laserStatus: 'aman',
    };
  });

  // Mutable simulation state in ref for smooth 60fps rendering + deterministic ticks
  const simRef = useRef({
    snake: [] as Point[],
    prevSnake: [] as Point[],
    dir: { x: 1, y: 0 },
    inputQueue: [] as Point[],
    pendingGrowth: 0,
    orbs: [] as Orb[],
    lasers: [] as LaserWall[],
    particles: [] as Particle[],
    trails: [] as TrailDot[],
    score: 0,
    highScore: hud.highScore,
    multiplierLeft: 0,
    magnetLeft: 0,
    speedLeft: 0,
    stepAccumulator: 0,
    laserSpawnCooldown: 4500,
    specialOrbTimer: 3500,
    nextId: 1,
    screenFlash: 0,
    deathReason: '',
  });

  const setStateSynced = useCallback((next: GameState) => {
    gameStateRef.current = next;
    setGameState(next);
  }, []);

  const spawnParticles = (gx: number, gy: number, color: string, count = 16) => {
    const cx = gx * CELL + CELL / 2;
    const cy = gy * CELL + CELL / 2;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const speed = 70 + Math.random() * 190;
      simRef.current.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.35 + Math.random() * 0.3,
        maxLife: 0.65,
        color,
        size: 2.5 + Math.random() * 3.5,
      });
    }
  };

  const findFreeCell = (excludeLasers = true): Point => {
    const s = simRef.current;
    for (let attempt = 0; attempt < 200; attempt++) {
      const x = Math.floor(Math.random() * COLS);
      const y = Math.floor(Math.random() * ROWS);
      const onSnake = s.snake.some((seg) => seg.x === x && seg.y === y);
      const onOrb = s.orbs.some((o) => Math.round(o.x) === x && Math.round(o.y) === y);
      const onLaser =
        excludeLasers &&
        s.lasers.some((l) => {
          if (l.orientation === 'h') return y === l.index && x >= l.start && x <= l.end;
          return x === l.index && y >= l.start && y <= l.end;
        });
      if (!onSnake && !onOrb && !onLaser) {
        return { x, y };
      }
    }
    return { x: Math.floor(COLS / 2), y: Math.floor(ROWS / 2) };
  };

  const spawnOrb = (type: OrbType) => {
    const pos = findFreeCell();
    simRef.current.orbs.push({
      id: simRef.current.nextId++,
      x: pos.x,
      y: pos.y,
      vx: pos.x,
      vy: pos.y,
      type,
      spawnTime: performance.now(),
      ttl: type === 'blue' ? undefined : 11000,
    });
  };

  const resetAndStart = useCallback(() => {
    const startX = 6;
    const startY = Math.floor(ROWS / 2);
    const initialSnake: Point[] = [
      { x: startX, y: startY },
      { x: startX - 1, y: startY },
      { x: startX - 2, y: startY },
      { x: startX - 3, y: startY },
    ];
    const s = simRef.current;
    s.snake = initialSnake.map((p) => ({ ...p }));
    s.prevSnake = initialSnake.map((p) => ({ ...p }));
    s.dir = { x: 1, y: 0 };
    s.inputQueue = [];
    s.pendingGrowth = 0;
    s.orbs = [];
    s.lasers = [];
    s.particles = [];
    s.trails = [];
    s.score = 0;
    s.multiplierLeft = 0;
    s.magnetLeft = 0;
    s.speedLeft = 0;
    s.stepAccumulator = 0;
    s.laserSpawnCooldown = 4000;
    s.specialOrbTimer = 3000;
    s.screenFlash = 0;
    s.deathReason = '';

    // Always keep multiple blue orbs so magnet feels awesome
    spawnOrb('blue');
    spawnOrb('blue');
    spawnOrb('blue');

    setHud({
      score: 0,
      highScore: s.highScore,
      length: initialSnake.length,
      multiplierLeft: 0,
      magnetLeft: 0,
      speedLeft: 0,
      laserStatus: 'aman',
    });

    soundEngine.playClick();
    setStateSynced('PLAYING');
  }, [setStateSynced]);

  const queueDirection = useCallback((dx: number, dy: number) => {
    if (gameStateRef.current !== 'PLAYING') return;
    const s = simRef.current;
    const lastPlanned = s.inputQueue.length > 0 ? s.inputQueue[s.inputQueue.length - 1] : s.dir;
    // Prevent 180-degree reversal or duplicate direction
    if ((lastPlanned.x === -dx && lastPlanned.y === -dy) || (lastPlanned.x === dx && lastPlanned.y === dy)) {
      return;
    }
    if (s.inputQueue.length < 3) {
      s.inputQueue.push({ x: dx, y: dy });
    }
  }, []);

  // Keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) {
        if (gameStateRef.current === 'PLAYING' || gameStateRef.current === 'PAUSED') {
          e.preventDefault();
        }
      }
      if (key === 'w' || key === 'arrowup') queueDirection(0, -1);
      else if (key === 's' || key === 'arrowdown') queueDirection(0, 1);
      else if (key === 'a' || key === 'arrowleft') queueDirection(-1, 0);
      else if (key === 'd' || key === 'arrowright') queueDirection(1, 0);
      else if (key === ' ' || key === 'escape') {
        if (gameStateRef.current === 'PLAYING') setStateSynced('PAUSED');
        else if (gameStateRef.current === 'PAUSED') setStateSynced('PLAYING');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queueDirection, setStateSynced]);

  // Touch swipe on canvas
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };
  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (!touchStartRef.current) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    if (Math.hypot(dx, dy) > 24) {
      if (Math.abs(dx) > Math.abs(dy)) {
        queueDirection(dx > 0 ? 1 : -1, 0);
      } else {
        queueDirection(0, dy > 0 ? 1 : -1);
      }
      touchStartRef.current = { x: t.clientX, y: t.clientY };
    }
  };

  // Main 60fps loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const triggerGameOver = (reason: string) => {
      const s = simRef.current;
      s.deathReason = reason;
      s.screenFlash = 0.7;
      if (s.snake.length > 0) {
        spawnParticles(s.snake[0].x, s.snake[0].y, '#F43F5E', 28);
      }
      if (s.score > s.highScore) {
        s.highScore = s.score;
        try {
          localStorage.setItem(STORAGE_KEYS.CYBERPUNK_HIGH, String(s.highScore));
        } catch {
          // Ignore storage error
        }
      }
      soundEngine.playGameOver();
      setHud({
        score: s.score,
        highScore: s.highScore,
        length: s.snake.length,
        multiplierLeft: 0,
        magnetLeft: 0,
        speedLeft: 0,
        laserStatus: 'aman',
      });
      setStateSynced('GAME_OVER');
    };

    const spawnDynamicLaser = () => {
      const s = simRef.current;
      const head = s.snake[0];
      const orientation: 'h' | 'v' = Math.random() < 0.5 ? 'h' : 'v';

      for (let attempt = 0; attempt < 20; attempt++) {
        if (orientation === 'h') {
          const row = 2 + Math.floor(Math.random() * (ROWS - 4));
          // Keep safe distance from snake head row so player gets fair reaction
          if (Math.abs(row - head.y) < 3) continue;
          const len = 5 + Math.floor(Math.random() * 6);
          const start = 1 + Math.floor(Math.random() * (COLS - len - 2));
          s.lasers.push({
            id: s.nextId++,
            orientation: 'h',
            index: row,
            start,
            end: start + len,
            phase: 'warning',
            timer: 1800,
          });
          soundEngine.playLaserWarn();
          return;
        } else {
          const col = 2 + Math.floor(Math.random() * (COLS - 4));
          if (Math.abs(col - head.x) < 3) continue;
          const len = 4 + Math.floor(Math.random() * 5);
          const start = 1 + Math.floor(Math.random() * (ROWS - len - 2));
          s.lasers.push({
            id: s.nextId++,
            orientation: 'v',
            index: col,
            start,
            end: start + len,
            phase: 'warning',
            timer: 1800,
          });
          soundEngine.playLaserWarn();
          return;
        }
      }
    };

    const stepSimulation = (dtMs: number) => {
      const s = simRef.current;

      // Update power-up timers
      if (s.multiplierLeft > 0) s.multiplierLeft = Math.max(0, s.multiplierLeft - dtMs);
      if (s.magnetLeft > 0) s.magnetLeft = Math.max(0, s.magnetLeft - dtMs);
      if (s.speedLeft > 0) s.speedLeft = Math.max(0, s.speedLeft - dtMs);
      if (s.screenFlash > 0) s.screenFlash = Math.max(0, s.screenFlash - dtMs / 400);

      // Update lasers
      for (let i = s.lasers.length - 1; i >= 0; i--) {
        const l = s.lasers[i];
        l.timer -= dtMs;
        if (l.timer <= 0) {
          if (l.phase === 'warning') {
            l.phase = 'active';
            l.timer = 4600;
          } else {
            s.lasers.splice(i, 1);
          }
        }
      }

      // Periodically spawn lasers (up to 2 concurrent based on score)
      const maxLasers = s.score >= 250 ? 2 : 1;
      s.laserSpawnCooldown -= dtMs;
      if (s.laserSpawnCooldown <= 0 && s.lasers.length < maxLasers) {
        spawnDynamicLaser();
        s.laserSpawnCooldown = Math.max(3200, 6200 - Math.min(2500, s.score * 3));
      }

      // Periodically spawn special orbs (Gold rare, Purple magnet, Red speed)
      s.specialOrbTimer -= dtMs;
      if (s.specialOrbTimer <= 0) {
        const hasSpecial = s.orbs.filter((o) => o.type !== 'blue').length >= 2;
        if (!hasSpecial) {
          const r = Math.random();
          if (r < 0.25) spawnOrb('gold');
          else if (r < 0.62) spawnOrb('purple');
          else spawnOrb('red');
        }
        s.specialOrbTimer = 4200 + Math.random() * 2800;
      }

      // Expire timed special orbs
      const now = performance.now();
      s.orbs = s.orbs.filter((o) => !o.ttl || now - o.spawnTime < o.ttl);
      // Ensure at least 3 blue orbs
      while (s.orbs.filter((o) => o.type === 'blue').length < 3) {
        spawnOrb('blue');
      }

      // Magnet attraction toward snake head
      if (s.magnetLeft > 0 && s.snake.length > 0) {
        const head = s.snake[0];
        const pullRadius = 7.5;
        for (const orb of s.orbs) {
          const dx = head.x - orb.vx;
          const dy = head.y - orb.vy;
          const dist = Math.hypot(dx, dy);
          if (dist > 0.05 && dist < pullRadius) {
            const pullSpeed = (dtMs / 1000) * 8.5;
            orb.vx += (dx / dist) * Math.min(dist, pullSpeed);
            orb.vy += (dy / dist) * Math.min(dist, pullSpeed);
            orb.x = Math.round(orb.vx);
            orb.y = Math.round(orb.vy);
          }
        }
      }

      // Check step tick
      const baseStep = Math.max(76, 128 - Math.floor(s.score / 80) * 4);
      const stepInterval = s.speedLeft > 0 ? Math.round(baseStep * 0.6) : baseStep;

      s.stepAccumulator += dtMs;
      while (s.stepAccumulator >= stepInterval) {
        s.stepAccumulator -= stepInterval;

        if (s.inputQueue.length > 0) {
          s.dir = s.inputQueue.shift()!;
        }

        s.prevSnake = s.snake.map((p) => ({ ...p }));

        const head = s.snake[0];
        const nextHead = { x: head.x + s.dir.x, y: head.y + s.dir.y };

        // Wall collision
        if (nextHead.x < 0 || nextHead.x >= COLS || nextHead.y < 0 || nextHead.y >= ROWS) {
          triggerGameOver('Menabrak dinding arena');
          return;
        }

        // Laser active collision
        const hitLaser = s.lasers.some((l) => {
          if (l.phase !== 'active') return false;
          if (l.orientation === 'h') return nextHead.y === l.index && nextHead.x >= l.start && nextHead.x <= l.end;
          return nextHead.x === l.index && nextHead.y >= l.start && nextHead.y <= l.end;
        });
        if (hitLaser) {
          triggerGameOver('Terkena dinding laser');
          return;
        }

        // Self collision (immune when Speed Boost / Red Orb active!)
        const isSelfImmune = s.speedLeft > 0;
        if (!isSelfImmune) {
          const bodyToCheck = s.pendingGrowth > 0 ? s.snake : s.snake.slice(0, -1);
          if (bodyToCheck.some((seg) => seg.x === nextHead.x && seg.y === nextHead.y)) {
            triggerGameOver('Menabrak badan sendiri');
            return;
          }
        }

        // Emit glowing trail from tail before moving
        const tail = s.snake[s.snake.length - 1];
        s.trails.push({
          x: tail.x * CELL + CELL / 2,
          y: tail.y * CELL + CELL / 2,
          alpha: 0.75,
          color: s.speedLeft > 0 ? '#F43F5E' : s.multiplierLeft > 0 ? '#FACC15' : '#38BDF8',
        });

        s.snake.unshift(nextHead);
        if (s.pendingGrowth > 0) {
          s.pendingGrowth--;
        } else {
          s.snake.pop();
        }

        // Check orb consumption (allow proximity catch when magnet pulls)
        for (let i = s.orbs.length - 1; i >= 0; i--) {
          const orb = s.orbs[i];
          const hitGrid = orb.x === nextHead.x && orb.y === nextHead.y;
          const hitPull = Math.hypot(orb.vx - nextHead.x, orb.vy - nextHead.y) < 0.75;
          if (hitGrid || hitPull) {
            const mult = s.multiplierLeft > 0 ? 2 : 1;
            const meta = ORB_META[orb.type];
            s.score += meta.points * mult;

            if (orb.type === 'blue') {
              s.pendingGrowth += 1;
              soundEngine.playEat(mult);
            } else if (orb.type === 'gold') {
              s.multiplierLeft = 5000;
              s.pendingGrowth += 1;
              soundEngine.playPowerUp('gold');
            } else if (orb.type === 'purple') {
              s.magnetLeft = 7000;
              soundEngine.playPowerUp('magnet');
            } else if (orb.type === 'red') {
              s.speedLeft = 4000;
              soundEngine.playPowerUp('speed');
            }

            spawnParticles(nextHead.x, nextHead.y, meta.color, orb.type === 'blue' ? 14 : 24);
            s.orbs.splice(i, 1);
            if (orb.type === 'blue') {
              spawnOrb('blue');
            }
            if (s.score > s.highScore) {
              s.highScore = s.score;
              try {
                localStorage.setItem(STORAGE_KEYS.CYBERPUNK_HIGH, String(s.highScore));
              } catch {
                // Ignore
              }
            }
          }
        }
      }

      // Decay trails and particles
      const dtSec = dtMs / 1000;
      for (let i = s.trails.length - 1; i >= 0; i--) {
        s.trails[i].alpha -= dtSec * 1.45;
        if (s.trails[i].alpha <= 0) s.trails.splice(i, 1);
      }
      for (let i = s.particles.length - 1; i >= 0; i--) {
        const p = s.particles[i];
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        p.vx *= 0.94;
        p.vy *= 0.94;
        p.life -= dtSec;
        if (p.life <= 0) s.particles.splice(i, 1);
      }
    };

    const drawFrame = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const s = simRef.current;

      // Dark cyberpunk background
      ctx.fillStyle = '#060A14';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Subtle glowing grid
      const pulse = 0.09 + 0.04 * Math.sin(now * 0.002);
      ctx.strokeStyle = `rgba(56, 189, 248, ${pulse})`;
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

      // Grid intersection glow dots
      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      for (let c = 2; c < COLS; c += 4) {
        for (let r = 2; r < ROWS; r += 4) {
          ctx.fillRect(c * CELL - 1, r * CELL - 1, 2, 2);
        }
      }

      // Draw glowing trails
      for (const tr of s.trails) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, tr.alpha * 0.5);
        ctx.fillStyle = tr.color;
        ctx.shadowColor = tr.color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, CELL * 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw Magnet aura around snake head
      if (s.magnetLeft > 0 && s.snake.length > 0 && gameStateRef.current === 'PLAYING') {
        const hx = s.snake[0].x * CELL + CELL / 2;
        const hy = s.snake[0].y * CELL + CELL / 2;
        const ringRadius = ((now * 0.09) % (CELL * 3.5)) + CELL;
        ctx.save();
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(hx, hy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Draw Laser walls
      for (const l of s.lasers) {
        const x1 = l.orientation === 'h' ? l.start * CELL + 4 : l.index * CELL + CELL / 2;
        const y1 = l.orientation === 'h' ? l.index * CELL + CELL / 2 : l.start * CELL + 4;
        const x2 = l.orientation === 'h' ? (l.end + 1) * CELL - 4 : l.index * CELL + CELL / 2;
        const y2 = l.orientation === 'h' ? l.index * CELL + CELL / 2 : (l.end + 1) * CELL - 4;

        ctx.save();
        if (l.phase === 'warning') {
          const blink = Math.sin(now * 0.025) > 0 ? 0.75 : 0.25;
          ctx.strokeStyle = `rgba(251, 146, 60, ${blink})`;
          ctx.lineWidth = 3;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        } else {
          ctx.strokeStyle = '#FB7185';
          ctx.lineWidth = 10;
          ctx.lineCap = 'round';
          ctx.shadowColor = '#F43F5E';
          ctx.shadowBlur = 18;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          ctx.strokeStyle = '#FFF1F2';
          ctx.lineWidth = 3;
          ctx.shadowBlur = 0;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
        // Emitter nodes
        ctx.fillStyle = l.phase === 'warning' ? '#FDBA74' : '#F43F5E';
        ctx.beginPath();
        ctx.arc(x1, y1, 5, 0, Math.PI * 2);
        ctx.arc(x2, y2, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw Orbs
      for (const orb of s.orbs) {
        const meta = ORB_META[orb.type];
        const cx = orb.vx * CELL + CELL / 2;
        const cy = orb.vy * CELL + CELL / 2;
        const bob = Math.sin(now * 0.006 + orb.id) * 2;
        const radius = orb.type === 'blue' ? CELL * 0.28 : CELL * 0.34;

        ctx.save();
        ctx.shadowColor = meta.glow;
        ctx.shadowBlur = orb.type === 'blue' ? 14 : 22;
        ctx.fillStyle = meta.color;
        ctx.beginPath();
        ctx.arc(cx, cy + bob, radius, 0, Math.PI * 2);
        ctx.fill();

        // Inner bright core
        ctx.fillStyle = '#FFFFFF';
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.arc(cx - radius * 0.22, cy + bob - radius * 0.22, radius * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw Snake with interpolation
      if (s.snake.length > 0) {
        const baseStep = Math.max(76, 128 - Math.floor(s.score / 80) * 4);
        const stepInterval = s.speedLeft > 0 ? Math.round(baseStep * 0.6) : baseStep;
        const t = gameStateRef.current === 'PLAYING' ? Math.min(1, s.stepAccumulator / stepInterval) : 1;

        const isSpeed = s.speedLeft > 0;
        const isMult = s.multiplierLeft > 0;
        const headColor = isSpeed ? '#FB7185' : isMult ? '#FACC15' : '#22D3EE';
        const bodyColor = isSpeed ? '#F43F5E' : isMult ? '#EAB308' : '#0EA5E9';

        for (let i = s.snake.length - 1; i >= 0; i--) {
          const curr = s.snake[i];
          const prev = s.prevSnake[i] || curr;
          const ix = (prev.x + (curr.x - prev.x) * t) * CELL + CELL / 2;
          const iy = (prev.y + (curr.y - prev.y) * t) * CELL + CELL / 2;

          const ratio = 1 - (i / Math.max(1, s.snake.length)) * 0.42;
          const segRadius = (CELL * 0.42) * ratio;

          ctx.save();
          ctx.fillStyle = i === 0 ? headColor : bodyColor;
          ctx.shadowColor = headColor;
          ctx.shadowBlur = i === 0 ? 18 : 10;
          ctx.globalAlpha = isSpeed && i > 0 ? 0.8 : 1;
          ctx.beginPath();
          ctx.arc(ix, iy, segRadius, 0, Math.PI * 2);
          ctx.fill();

          if (i === 0) {
            // Directional eyes
            const ex = s.dir.x * 4;
            const ey = s.dir.y * 4;
            const px = -s.dir.y * 4;
            const py = s.dir.x * 4;
            ctx.fillStyle = '#060A14';
            ctx.shadowBlur = 0;
            ctx.beginPath();
            ctx.arc(ix + ex + px, iy + ey + py, 2.4, 0, Math.PI * 2);
            ctx.arc(ix + ex - px, iy + ey - py, 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }

      // Draw explosion particles
      for (const p of s.particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Screen damage flash
      if (s.screenFlash > 0) {
        ctx.fillStyle = `rgba(244, 63, 94, ${s.screenFlash * 0.3})`;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      }
    };

    const loop = (now: number) => {
      const dt = Math.min(50, now - lastTime);
      lastTime = now;

      if (gameStateRef.current === 'PLAYING') {
        stepSimulation(dt);
        hudTimer += dt;
        if (hudTimer >= 80) {
          hudTimer = 0;
          const s = simRef.current;
          const hasActiveLaser = s.lasers.some((l) => l.phase === 'active');
          const hasWarnLaser = s.lasers.some((l) => l.phase === 'warning');
          setHud({
            score: s.score,
            highScore: s.highScore,
            length: s.snake.length,
            multiplierLeft: s.multiplierLeft,
            magnetLeft: s.magnetLeft,
            speedLeft: s.speedLeft,
            laserStatus: hasActiveLaser ? 'aktif' : hasWarnLaser ? 'peringatan' : 'aman',
          });
        }
      } else {
        // Keep particle decay moving smoothly on Game Over
        const s = simRef.current;
        const dtSec = dt / 1000;
        if (s.screenFlash > 0) s.screenFlash = Math.max(0, s.screenFlash - dt / 400);
        for (let i = s.particles.length - 1; i >= 0; i--) {
          const p = s.particles[i];
          p.x += p.vx * dtSec;
          p.y += p.vy * dtSec;
          p.life -= dtSec;
          if (p.life <= 0) s.particles.splice(i, 1);
        }
      }

      drawFrame(now);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [setStateSynced]);

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-6">
      {/* Mode Header & HUD Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#121826] px-5 py-3.5">
        <div className="flex items-center gap-4">
          <button
            onClick={onBackToMenu}
            className="rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            Kembali ke Lobi
          </button>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">Cyberpunk Neon</h2>
            <p className="text-xs text-slate-400">Grid Bercahaya · Power-Up & Laser Dinamis</p>
          </div>
        </div>

        {/* Live Telemetry */}
        <div className="flex flex-wrap items-center gap-6">
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Skor</div>
            <div className="font-mono text-xl font-bold text-sky-400 tabular-nums">
              {hud.score}
              {hud.multiplierLeft > 0 && <span className="ml-1.5 text-xs text-amber-400">2x</span>}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Skor Tertinggi</div>
            <div className="font-mono text-xl font-bold text-slate-100 tabular-nums">{hud.highScore}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Panjang</div>
            <div className="font-mono text-xl font-bold text-emerald-400 tabular-nums">{hud.length}</div>
          </div>
          {gameState === 'PLAYING' || gameState === 'PAUSED' ? (
            <button
              onClick={() => setStateSynced(gameState === 'PLAYING' ? 'PAUSED' : 'PLAYING')}
              className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {gameState === 'PLAYING' ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {gameState === 'PLAYING' ? 'Jeda' : 'Lanjut'}
            </button>
          ) : null}
        </div>
      </div>

      {/* Main Split: Canvas Arena + Side Rules & Power-up Timers */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_290px]">
        <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-[#060A14]">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            className="block h-auto w-full touch-none select-none"
          />

          {/* Title Overlay */}
          {gameState === 'TITLE_MENU' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#060A14]/88 p-6 text-center backdrop-blur-sm">
              <h3 className="font-display text-3xl font-bold text-white">Cyberpunk Neon Snake</h3>
              <p className="mt-2 max-w-md text-sm text-slate-300">
                Kumpulkan 4 jenis orb energi, manfaatkan mode magnet serta kebal badan sendiri, dan hindari dinding laser berkala.
              </p>
              <button
                onClick={resetAndStart}
                className="mt-6 rounded-lg bg-sky-500 px-7 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400"
              >
                Mulai Bermain
              </button>
            </div>
          )}

          {/* Pause Overlay */}
          {gameState === 'PAUSED' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#060A14]/80 p-6 text-center backdrop-blur-sm">
              <h3 className="font-display text-2xl font-bold text-white">Permainan Dijeda</h3>
              <div className="mt-5 flex items-center gap-3">
                <button
                  onClick={() => setStateSynced('PLAYING')}
                  className="rounded-lg bg-sky-500 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
                >
                  Lanjutkan
                </button>
                <button
                  onClick={resetAndStart}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
                >
                  Ulangi
                </button>
              </div>
            </div>
          )}

          {/* Game Over Overlay */}
          {gameState === 'GAME_OVER' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#060A14]/88 p-6 text-center backdrop-blur-sm">
              <div className="text-xs font-semibold text-rose-400">Game Over</div>
              <h3 className="mt-1 font-display text-3xl font-bold text-white">{simRef.current.deathReason || 'Permainan Selesai'}</h3>
              <div className="mt-5 flex items-center gap-8 border-y border-slate-800 py-4 px-8">
                <div>
                  <div className="text-xs text-slate-400">Skor Akhir</div>
                  <div className="font-mono text-2xl font-bold text-sky-400 tabular-nums">{hud.score}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Skor Tertinggi</div>
                  <div className="font-mono text-2xl font-bold text-amber-400 tabular-nums">{hud.highScore}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Panjang</div>
                  <div className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">{hud.length}</div>
                </div>
              </div>
              <div className="mt-6 flex items-center gap-3">
                <button
                  onClick={resetAndStart}
                  className="flex items-center gap-2 rounded-lg bg-sky-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 whitespace-nowrap"
                >
                  <RotateCcw className="h-4 w-4" />
                  Main Lagi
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

        {/* Right Side Panel: Power-Up Timers & Legend */}
        <div className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-[#121826] p-5">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-100">Status Power-Up Aktif</h3>
            <div className="mt-3 flex flex-col gap-3">
              <div>
                <div className="flex justify-between text-xs">
                  <span className="text-amber-300">2x Multiplier (Emas)</span>
                  <span className="font-mono text-slate-300 tabular-nums">{(hud.multiplierLeft / 1000).toFixed(1)}d</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-amber-400 transition-[width] duration-75"
                    style={{ width: `${Math.min(100, (hud.multiplierLeft / 5000) * 100)}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs">
                  <span className="text-purple-300">Magnet Orb (Ungu)</span>
                  <span className="font-mono text-slate-300 tabular-nums">{(hud.magnetLeft / 1000).toFixed(1)}d</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-purple-400 transition-[width] duration-75"
                    style={{ width: `${Math.min(100, (hud.magnetLeft / 7000) * 100)}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs">
                  <span className="text-rose-300">Speed + Kebal Badan (Merah)</span>
                  <span className="font-mono text-slate-300 tabular-nums">{(hud.speedLeft / 1000).toFixed(1)}d</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-rose-500 transition-[width] duration-75"
                    style={{ width: `${Math.min(100, (hud.speedLeft / 4000) * 100)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Status Dinding Laser</span>
              <span
                className={`font-semibold ${
                  hud.laserStatus === 'aktif'
                    ? 'text-rose-400'
                    : hud.laserStatus === 'peringatan'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {hud.laserStatus === 'aktif' ? 'Bahaya Aktif' : hud.laserStatus === 'peringatan' ? 'Peringatan' : 'Arena Aman'}
              </span>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <h4 className="text-xs font-semibold text-slate-200">Panduan Orb</h4>
            <ul className="mt-2.5 flex flex-col gap-2 text-xs text-slate-400">
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-sky-400" />
                <span>Orb Biru: Skor +10, panjang +1</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-yellow-400" />
                <span>Orb Emas: Skor +50, 2x poin 5 detik</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-purple-400" />
                <span>Orb Ungu: Tarik semua orb 7 detik</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-rose-500" />
                <span>Orb Merah: Laju cepat & kebal badan 4 detik</span>
              </li>
            </ul>
          </div>

          {/* Touch D-Pad for Mobile / Mouse Clickers */}
          <div className="border-t border-slate-800 pt-4 md:hidden">
            <div className="mx-auto grid w-36 grid-cols-3 gap-1.5">
              <div />
              <button
                onClick={() => queueDirection(0, -1)}
                aria-label="Atas"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-sky-500 active:text-slate-950"
              >
                <ArrowUp className="h-5 w-5" />
              </button>
              <div />
              <button
                onClick={() => queueDirection(-1, 0)}
                aria-label="Kiri"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-sky-500 active:text-slate-950"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <button
                onClick={() => queueDirection(0, 1)}
                aria-label="Bawah"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-sky-500 active:text-slate-950"
              >
                <ArrowDown className="h-5 w-5" />
              </button>
              <button
                onClick={() => queueDirection(1, 0)}
                aria-label="Kanan"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-sky-500 active:text-slate-950"
              >
                <ArrowRight className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
