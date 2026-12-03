import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Zap } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { GameState, STORAGE_KEYS } from '../types/game';

interface Vec2 {
  x: number;
  y: number;
}

interface EnergyOrb {
  id: number;
  x: number;
  y: number;
  value: number;
  radius: number;
  color: string;
  isLoot?: boolean;
}

interface Worm {
  id: number;
  name: string;
  isPlayer: boolean;
  color: string;
  accentColor: string;
  x: number;
  y: number;
  angle: number;
  targetAngle: number;
  speed: number;
  mass: number; // Determines segment count & radius
  boosting: boolean;
  boostDropAccum: number;
  path: Vec2[]; // Dense head-to-tail polyline
  segments: Vec2[]; // Sampled body centers
  alive: boolean;
  respawnTimer: number;
  aiChangeTimer: number;
  aiTargetOrbId: number | null;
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

interface LeaderboardEntry {
  id: number;
  name: string;
  length: number;
  isPlayer: boolean;
  color: string;
}

const CANVAS_W = 960;
const CANVAS_H = 600;
const WORLD_SIZE = 2800;
const WORLD_HALF = WORLD_SIZE / 2;
const SEGMENT_SPACING = 8;
const BASE_SPEED = 175;
const BOOST_SPEED = 315;
const TURN_SPEED = 4.6; // radians per sec
const MIN_BOOST_MASS = 12;

const BOT_NAMES = [
  'ViperX',
  'NagaBiru',
  'KobraID',
  'SancaPro',
  'MambaZero',
  'PitonAlpha',
  'Ouroboros',
  'Beludak',
  'Taipan',
  'Lilitan',
  'Basilisk',
  'Anaconda',
  'Serpent99',
];

const WORM_PALETTES = [
  { color: '#38BDF8', accent: '#BAE6FD' },
  { color: '#F43F5E', accent: '#FECDD3' },
  { color: '#A855F7', accent: '#E9D5FF' },
  { color: '#F59E0B', accent: '#FDE68A' },
  { color: '#EC4899', accent: '#FBCFE8' },
  { color: '#2DD4BF', accent: '#99F6E4' },
  { color: '#FB923C', accent: '#FED7AA' },
  { color: '#818CF8', accent: '#C7D2FE' },
  { color: '#84CC16', accent: '#D9F99D' },
  { color: '#E879F9', accent: '#F5D0FE' },
];

const ORB_COLORS = ['#38BDF8', '#34D399', '#FBBF24', '#F472B6', '#A78BFA', '#2DD4BF'];

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function wormRadius(mass: number): number {
  return Math.min(22, 10 + Math.sqrt(mass) * 0.72);
}

function wormSegmentCount(mass: number): number {
  return Math.max(8, Math.floor(mass * 1.15));
}

interface BattleRoyaleSnakeProps {
  onBackToMenu: () => void;
}

export const BattleRoyaleSnake: React.FC<BattleRoyaleSnakeProps> = ({ onBackToMenu }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [gameState, setGameState] = useState<GameState>('TITLE_MENU');
  const gameStateRef = useRef<GameState>('TITLE_MENU');
  const [playerName, setPlayerName] = useState('Pemain 1');

  const [hud, setHud] = useState<{
    length: number;
    highLength: number;
    kills: number;
    aliveBots: number;
    canBoost: boolean;
    leaderboard: LeaderboardEntry[];
    deathReason: string;
  }>(() => {
    let savedHigh = 0;
    try {
      savedHigh = parseInt(localStorage.getItem(STORAGE_KEYS.ROYALE_HIGH) || '0', 10) || 0;
    } catch {
      savedHigh = 0;
    }
    return {
      length: 15,
      highLength: savedHigh,
      kills: 0,
      aliveBots: 10,
      canBoost: true,
      leaderboard: [],
      deathReason: '',
    };
  });

  const simRef = useRef({
    worms: [] as Worm[],
    orbs: [] as EnergyOrb[],
    particles: [] as Particle[],
    pointer: { x: CANVAS_W / 2 + 120, y: CANVAS_H / 2, active: false },
    mouseDown: false,
    spaceDown: false,
    touchBoosting: false,
    camera: { x: 0, y: 0, zoom: 1 },
    kills: 0,
    highLength: hud.highLength,
    nextId: 1,
    deathReason: '',
  });

  const setStateSynced = useCallback((next: GameState) => {
    gameStateRef.current = next;
    setGameState(next);
  }, []);

  const createWorm = (id: number, name: string, isPlayer: boolean, paletteIdx: number, startMass = 16): Worm => {
    const angle = Math.random() * Math.PI * 2;
    const spawnRange = WORLD_HALF - 320;
    const x = isPlayer ? 0 : (Math.random() * 2 - 1) * spawnRange;
    const y = isPlayer ? 0 : (Math.random() * 2 - 1) * spawnRange;
    const pal = isPlayer ? { color: '#10B981', accent: '#A7F3D0' } : WORM_PALETTES[paletteIdx % WORM_PALETTES.length];
    const segCount = wormSegmentCount(startMass);
    const path: Vec2[] = [];
    const segments: Vec2[] = [];

    for (let i = 0; i < segCount * 2; i++) {
      const px = x - Math.cos(angle) * i * (SEGMENT_SPACING * 0.5);
      const py = y - Math.sin(angle) * i * (SEGMENT_SPACING * 0.5);
      path.push({ x: px, y: py });
    }
    for (let i = 0; i < segCount; i++) {
      segments.push({ ...path[Math.min(path.length - 1, i * 2)] });
    }

    return {
      id,
      name,
      isPlayer,
      color: pal.color,
      accentColor: pal.accent,
      x,
      y,
      angle,
      targetAngle: angle,
      speed: BASE_SPEED,
      mass: startMass,
      boosting: false,
      boostDropAccum: 0,
      path,
      segments,
      alive: true,
      respawnTimer: 0,
      aiChangeTimer: 0,
      aiTargetOrbId: null,
    };
  };

  const spawnOrb = (x?: number, y?: number, value = 1, color?: string, isLoot = false) => {
    const s = simRef.current;
    const margin = 80;
    const ox = x ?? (Math.random() * 2 - 1) * (WORLD_HALF - margin);
    const oy = y ?? (Math.random() * 2 - 1) * (WORLD_HALF - margin);
    s.orbs.push({
      id: s.nextId++,
      x: ox,
      y: oy,
      value,
      radius: isLoot ? Math.min(13, 7 + value * 1.1) : 5 + Math.random() * 2.5,
      color: color || ORB_COLORS[Math.floor(Math.random() * ORB_COLORS.length)],
      isLoot,
    });
  };

  const spawnParticles = (x: number, y: number, color: string, count = 18) => {
    const s = simRef.current;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 240;
      s.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.4 + Math.random() * 0.4,
        maxLife: 0.8,
        color,
        size: 3 + Math.random() * 4,
      });
    }
  };

  const resetAndStart = useCallback(() => {
    const s = simRef.current;
    s.worms = [];
    s.orbs = [];
    s.particles = [];
    s.kills = 0;
    s.deathReason = '';
    s.mouseDown = false;
    s.spaceDown = false;
    s.touchBoosting = false;
    s.camera = { x: 0, y: 0, zoom: 1 };

    const cleanName = playerName.trim() || 'Pemain 1';
    const player = createWorm(s.nextId++, cleanName, true, 0, 18);
    s.worms.push(player);

    // Spawn 10 AI Bots
    for (let i = 0; i < 10; i++) {
      const botMass = 14 + Math.floor(Math.random() * 26);
      const bot = createWorm(s.nextId++, BOT_NAMES[i % BOT_NAMES.length], false, i, botMass);
      // Ensure bots don't spawn directly on top of player
      if (Math.hypot(bot.x - player.x, bot.y - player.y) < 350) {
        bot.x += bot.x >= 0 ? 450 : -450;
        bot.y += bot.y >= 0 ? 450 : -450;
      }
      s.worms.push(bot);
    }

    // Seed dense clusters + scattered orbs across arena
    for (let c = 0; c < 8; c++) {
      const cx = (Math.random() * 2 - 1) * (WORLD_HALF - 260);
      const cy = (Math.random() * 2 - 1) * (WORLD_HALF - 260);
      for (let k = 0; k < 14; k++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = Math.random() * 140;
        spawnOrb(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, 1.5);
      }
    }
    for (let i = 0; i < 240; i++) {
      spawnOrb();
    }

    soundEngine.playClick();
    setStateSynced('PLAYING');
  }, [playerName, setStateSynced]);

  // Keyboard Boost & Pause
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        if (gameStateRef.current === 'PLAYING') {
          e.preventDefault();
          simRef.current.spaceDown = true;
        }
      } else if (e.key === 'Escape' || e.key.toLowerCase() === 'p') {
        if (gameStateRef.current === 'PLAYING') setStateSynced('PAUSED');
        else if (gameStateRef.current === 'PAUSED') setStateSynced('PLAYING');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        simRef.current.spaceDown = false;
      }
    };
    const onMouseUp = () => {
      simRef.current.mouseDown = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [setStateSynced]);

  // Canvas pointer events for 360 steering
  const updatePointerFromClient = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_W / rect.width;
    const scaleY = CANVAS_H / rect.height;
    simRef.current.pointer = {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
      active: true,
    };
  };

  // Main simulation & render loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const eliminateWorm = (victim: Worm, killer: Worm | null, reason: string) => {
      const s = simRef.current;
      if (!victim.alive) return;
      victim.alive = false;
      victim.respawnTimer = 4.0;

      // Explode body into large glowing energy orbs
      const dropStep = Math.max(1, Math.floor(victim.segments.length / 26));
      for (let i = 0; i < victim.segments.length; i += dropStep) {
        const seg = victim.segments[i];
        const jitterX = (Math.random() - 0.5) * 20;
        const jitterY = (Math.random() - 0.5) * 20;
        spawnOrb(seg.x + jitterX, seg.y + jitterY, 4.5, victim.color, true);
      }

      spawnParticles(victim.x, victim.y, victim.color, 30);

      if (killer && killer.isPlayer) {
        s.kills += 1;
        soundEngine.playEliminate();
      } else if (victim.isPlayer) {
        s.deathReason = reason;
        const finalLen = Math.floor(victim.mass * 10);
        if (finalLen > s.highLength) {
          s.highLength = finalLen;
          try {
            localStorage.setItem(STORAGE_KEYS.ROYALE_HIGH, String(s.highLength));
          } catch {
            // Ignore
          }
        }
        soundEngine.playGameOver();
        setStateSynced('GAME_OVER');
      }
    };

    const computeBotSteering = (bot: Worm, dt: number) => {
      const s = simRef.current;
      bot.aiChangeTimer -= dt;

      // 1. Danger avoidance: wall boundary + enemy segments ahead
      let avoidX = 0;
      let avoidY = 0;
      let dangerDetected = false;

      const wallMargin = 220;
      if (bot.x > WORLD_HALF - wallMargin) {
        avoidX -= 1.8;
        dangerDetected = true;
      } else if (bot.x < -WORLD_HALF + wallMargin) {
        avoidX += 1.8;
        dangerDetected = true;
      }
      if (bot.y > WORLD_HALF - wallMargin) {
        avoidY -= 1.8;
        dangerDetected = true;
      } else if (bot.y < -WORLD_HALF + wallMargin) {
        avoidY += 1.8;
        dangerDetected = true;
      }

      const lookAheadDist = bot.boosting ? 180 : 140;
      for (const other of s.worms) {
        if (!other.alive || other.id === bot.id) continue;
        // Quick bounding distance check before segment loop
        if (Math.hypot(other.x - bot.x, other.y - bot.y) > 700) continue;
        const step = Math.max(1, Math.floor(other.segments.length / 22));
        for (let i = 0; i < other.segments.length; i += step) {
          const seg = other.segments[i];
          const dx = seg.x - bot.x;
          const dy = seg.y - bot.y;
          const dist = Math.hypot(dx, dy);
          if (dist < lookAheadDist && dist > 1) {
            // Check if segment is roughly in front
            const angleToSeg = Math.atan2(dy, dx);
            const angleDiff = Math.abs(normalizeAngle(angleToSeg - bot.angle));
            if (angleDiff < Math.PI * 0.65) {
              const weight = (lookAheadDist - dist) / lookAheadDist;
              avoidX -= (dx / dist) * weight * 2.6;
              avoidY -= (dy / dist) * weight * 2.6;
              dangerDetected = true;
            }
          }
        }
      }

      if (dangerDetected && (Math.abs(avoidX) > 0.01 || Math.abs(avoidY) > 0.01)) {
        bot.targetAngle = Math.atan2(avoidY, avoidX);
        bot.boosting = bot.mass > 22 && Math.random() < 0.25;
        return;
      }

      // 2. Seek nearby best orb (prefer loot orbs)
      if (bot.aiChangeTimer <= 0 || bot.aiTargetOrbId === null) {
        bot.aiChangeTimer = 0.45 + Math.random() * 0.55;
        let bestOrb: EnergyOrb | null = null;
        let bestScore = -Infinity;

        for (let i = 0; i < s.orbs.length; i += 2) {
          const orb = s.orbs[i];
          const d = Math.hypot(orb.x - bot.x, orb.y - bot.y);
          if (d > 520) continue;
          const score = (orb.isLoot ? 320 : 80) * orb.value - d;
          if (score > bestScore) {
            bestScore = score;
            bestOrb = orb;
          }
        }

        if (bestOrb) {
          bot.aiTargetOrbId = bestOrb.id;
          bot.targetAngle = Math.atan2(bestOrb.y - bot.y, bestOrb.x - bot.x);
          bot.boosting = Boolean(bestOrb.isLoot) && bot.mass > 24 && Math.hypot(bestOrb.x - bot.x, bestOrb.y - bot.y) < 280;
        } else {
          bot.aiTargetOrbId = null;
          bot.targetAngle = normalizeAngle(bot.angle + (Math.random() - 0.5) * 1.4);
          bot.boosting = false;
        }
      }
    };

    const stepSimulation = (dt: number) => {
      const s = simRef.current;
      const player = s.worms.find((w) => w.isPlayer);

      // Respawn dead AI bots to keep 10 bots active
      for (const w of s.worms) {
        if (!w.alive && !w.isPlayer) {
          w.respawnTimer -= dt;
          if (w.respawnTimer <= 0) {
            const idx = Math.floor(Math.random() * WORM_PALETTES.length);
            const name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
            const fresh = createWorm(w.id, name, false, idx, 14 + Math.floor(Math.random() * 14));
            if (player && Math.hypot(fresh.x - player.x, fresh.y - player.y) < 420) {
              fresh.x = -player.x * 0.7;
              fresh.y = -player.y * 0.7;
            }
            Object.assign(w, fresh);
          }
        }
      }

      // Maintain baseline orb density
      while (s.orbs.length < 320) {
        spawnOrb();
      }

      // Update each alive worm
      for (const w of s.worms) {
        if (!w.alive) continue;

        if (w.isPlayer) {
          // 360 degree steering toward mouse cursor relative to screen center (or camera)
          if (s.pointer.active) {
            const worldMouseX = s.camera.x + (s.pointer.x - CANVAS_W / 2) / s.camera.zoom;
            const worldMouseY = s.camera.y + (s.pointer.y - CANVAS_H / 2) / s.camera.zoom;
            const dx = worldMouseX - w.x;
            const dy = worldMouseY - w.y;
            if (Math.hypot(dx, dy) > 8) {
              w.targetAngle = Math.atan2(dy, dx);
            }
          }
          const wantsBoost = s.mouseDown || s.spaceDown || s.touchBoosting;
          w.boosting = wantsBoost && w.mass > MIN_BOOST_MASS;
        } else {
          computeBotSteering(w, dt);
        }

        // Smooth angular steering
        const diff = normalizeAngle(w.targetAngle - w.angle);
        const maxTurn = TURN_SPEED * dt;
        if (Math.abs(diff) <= maxTurn) {
          w.angle = w.targetAngle;
        } else {
          w.angle = normalizeAngle(w.angle + Math.sign(diff) * maxTurn);
        }

        // Speed & Boost tail orb shedding
        w.speed = w.boosting ? BOOST_SPEED : BASE_SPEED;
        if (w.boosting && w.mass > MIN_BOOST_MASS) {
          const drain = dt * 3.8;
          w.mass = Math.max(MIN_BOOST_MASS, w.mass - drain);
          w.boostDropAccum += drain;
          if (w.boostDropAccum >= 1.4) {
            w.boostDropAccum -= 1.4;
            const tail = w.segments[w.segments.length - 1] || { x: w.x, y: w.y };
            spawnOrb(tail.x + (Math.random() - 0.5) * 8, tail.y + (Math.random() - 0.5) * 8, 1.1, w.color, false);
          }
        }

        // Move head
        w.x += Math.cos(w.angle) * w.speed * dt;
        w.y += Math.sin(w.angle) * w.speed * dt;

        // Arena wall check
        const r = wormRadius(w.mass);
        if (Math.abs(w.x) > WORLD_HALF - r || Math.abs(w.y) > WORLD_HALF - r) {
          eliminateWorm(w, null, 'Menabrak batas arena');
          continue;
        }

        // Update path history & resample segments smoothly
        w.path.unshift({ x: w.x, y: w.y });
        const desiredSegs = wormSegmentCount(w.mass);
        const newSegs: Vec2[] = [{ x: w.x, y: w.y }];
        let pathIdx = 0;
        let accumDist = 0;

        while (newSegs.length < desiredSegs && pathIdx < w.path.length - 1) {
          const p0 = w.path[pathIdx];
          const p1 = w.path[pathIdx + 1];
          const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          if (accumDist + segLen >= SEGMENT_SPACING) {
            const remain = SEGMENT_SPACING - accumDist;
            const ratio = segLen > 0 ? remain / segLen : 0;
            const sx = p0.x + (p1.x - p0.x) * ratio;
            const sy = p0.y + (p1.y - p0.y) * ratio;
            newSegs.push({ x: sx, y: sy });
            // Continue from interpolated point
            w.path[pathIdx] = { x: sx, y: sy };
            accumDist = 0;
          } else {
            accumDist += segLen;
            pathIdx++;
          }
        }
        w.segments = newSegs;
        if (w.path.length > desiredSegs * 4) {
          w.path.length = desiredSegs * 4;
        }

        // Eat nearby orbs (slight magnetic pull right near mouth)
        const eatRadius = r + 16;
        for (let i = s.orbs.length - 1; i >= 0; i--) {
          const orb = s.orbs[i];
          const d = Math.hypot(orb.x - w.x, orb.y - w.y);
          if (d < eatRadius + orb.radius) {
            w.mass += orb.value * 0.48;
            if (w.isPlayer) {
              soundEngine.playEat(orb.isLoot ? 2 : 1);
            }
            s.orbs.splice(i, 1);
          } else if (d < eatRadius + 24) {
            // Pull subtly into mouth
            orb.x += (w.x - orb.x) * 0.18;
            orb.y += (w.y - orb.y) * 0.18;
          }
        }
      }

      // Worm-to-worm body collisions
      for (const attacker of s.worms) {
        if (!attacker.alive) continue;
        const headR = wormRadius(attacker.mass);

        for (const target of s.worms) {
          if (!target.alive || target.id === attacker.id) continue;
          const targetR = wormRadius(target.mass);
          const hitDist = headR * 0.72 + targetR * 0.78;

          // Check head against target's body segments
          for (let i = 0; i < target.segments.length; i++) {
            const seg = target.segments[i];
            if (Math.hypot(attacker.x - seg.x, attacker.y - seg.y) < hitDist) {
              eliminateWorm(attacker, target, `Tereliminasi oleh ${target.name}`);
              break;
            }
          }
          if (!attacker.alive) break;
        }
      }

      // Update camera smoothly following player
      if (player && player.alive) {
        s.camera.x += (player.x - s.camera.x) * Math.min(1, dt * 8);
        s.camera.y += (player.y - s.camera.y) * Math.min(1, dt * 8);
        const targetZoom = Math.max(0.68, Math.min(1.02, 1.04 - Math.sqrt(player.mass) * 0.02));
        s.camera.zoom += (targetZoom - s.camera.zoom) * Math.min(1, dt * 3);
      }

      // Particles
      for (let i = s.particles.length - 1; i >= 0; i--) {
        const p = s.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.93;
        p.vy *= 0.93;
        p.life -= dt;
        if (p.life <= 0) s.particles.splice(i, 1);
      }
    };

    const drawMinimap = (ctx: CanvasRenderingContext2D) => {
      const s = simRef.current;
      const mapSize = 132;
      const pad = 16;
      const mx = CANVAS_W - mapSize - pad;
      const my = CANVAS_H - mapSize - pad;

      ctx.save();
      ctx.fillStyle = 'rgba(11, 15, 23, 0.82)';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(mx, my, mapSize, mapSize, 10);
      ctx.fill();
      ctx.stroke();

      // Dense orb heat spots (loot orbs or clusters)
      for (const orb of s.orbs) {
        if (!orb.isLoot && orb.id % 4 !== 0) continue;
        const ox = mx + ((orb.x + WORLD_HALF) / WORLD_SIZE) * mapSize;
        const oy = my + ((orb.y + WORLD_HALF) / WORLD_SIZE) * mapSize;
        ctx.fillStyle = orb.isLoot ? 'rgba(250, 204, 21, 0.85)' : 'rgba(56, 189, 248, 0.32)';
        ctx.fillRect(ox - 1, oy - 1, orb.isLoot ? 3 : 2, orb.isLoot ? 3 : 2);
      }

      // Worms on minimap
      for (const w of s.worms) {
        if (!w.alive) continue;
        const wx = mx + ((w.x + WORLD_HALF) / WORLD_SIZE) * mapSize;
        const wy = my + ((w.y + WORLD_HALF) / WORLD_SIZE) * mapSize;
        ctx.fillStyle = w.isPlayer ? '#10B981' : w.color;
        ctx.beginPath();
        ctx.arc(wx, wy, w.isPlayer ? 4.2 : 2.6, 0, Math.PI * 2);
        ctx.fill();
        if (w.isPlayer) {
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      ctx.fillStyle = 'rgba(203, 213, 225, 0.75)';
      ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('MINIMAP', mx + 8, my + 14);
      ctx.restore();
    };

    const drawFrame = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const s = simRef.current;

      ctx.fillStyle = '#090D16';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      ctx.save();
      ctx.translate(CANVAS_W / 2, CANVAS_H / 2);
      ctx.scale(s.camera.zoom, s.camera.zoom);
      ctx.translate(-s.camera.x, -s.camera.y);

      // Visible bounds culling
      const halfViewW = (CANVAS_W / 2) / s.camera.zoom + 120;
      const halfViewH = (CANVAS_H / 2) / s.camera.zoom + 120;
      const minX = s.camera.x - halfViewW;
      const maxX = s.camera.x + halfViewW;
      const minY = s.camera.y - halfViewH;
      const maxY = s.camera.y + halfViewH;

      // Subtle arena hex/square grid
      const gridStep = 80;
      const startGX = Math.max(-WORLD_HALF, Math.floor(minX / gridStep) * gridStep);
      const endGX = Math.min(WORLD_HALF, Math.ceil(maxX / gridStep) * gridStep);
      const startGY = Math.max(-WORLD_HALF, Math.floor(minY / gridStep) * gridStep);
      const endGY = Math.min(WORLD_HALF, Math.ceil(maxY / gridStep) * gridStep);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = startGX; gx <= endGX; gx += gridStep) {
        ctx.moveTo(gx, startGY);
        ctx.lineTo(gx, endGY);
      }
      for (let gy = startGY; gy <= endGY; gy += gridStep) {
        ctx.moveTo(startGX, gy);
        ctx.lineTo(endGX, gy);
      }
      ctx.stroke();

      // Arena Danger Border
      ctx.strokeStyle = '#F43F5E';
      ctx.lineWidth = 8;
      ctx.strokeRect(-WORLD_HALF, -WORLD_HALF, WORLD_SIZE, WORLD_SIZE);

      // Draw Energy Orbs (culled)
      for (const orb of s.orbs) {
        if (orb.x < minX || orb.x > maxX || orb.y < minY || orb.y > maxY) continue;
        const pulse = orb.isLoot ? 1 + Math.sin(now * 0.008 + orb.id) * 0.16 : 1;
        ctx.save();
        ctx.fillStyle = orb.color;
        if (orb.isLoot) {
          ctx.shadowColor = orb.color;
          ctx.shadowBlur = 12;
        }
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, orb.radius * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw Worms
      for (const w of s.worms) {
        if (!w.alive) continue;
        const r = wormRadius(w.mass);

        // Draw body from tail to head
        for (let i = w.segments.length - 1; i >= 0; i--) {
          const seg = w.segments[i];
          if (seg.x < minX - 40 || seg.x > maxX + 40 || seg.y < minY - 40 || seg.y > maxY + 40) continue;
          const taper = i > w.segments.length - 5 ? 0.72 + (w.segments.length - i) * 0.06 : 1;
          ctx.fillStyle = i % 3 === 0 ? w.accentColor : w.color;
          if (w.boosting && i % 2 === 0) {
            ctx.save();
            ctx.shadowColor = w.color;
            ctx.shadowBlur = 14;
            ctx.beginPath();
            ctx.arc(seg.x, seg.y, r * taper, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else {
            ctx.beginPath();
            ctx.arc(seg.x, seg.y, r * taper, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Eyes on head
        const ex = Math.cos(w.angle) * (r * 0.42);
        const ey = Math.sin(w.angle) * (r * 0.42);
        const px = -Math.sin(w.angle) * (r * 0.42);
        const py = Math.cos(w.angle) * (r * 0.42);

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(w.x + ex + px, w.y + ey + py, r * 0.28, 0, Math.PI * 2);
        ctx.arc(w.x + ex - px, w.y + ey - py, r * 0.28, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#090D16';
        ctx.beginPath();
        ctx.arc(w.x + ex * 1.15 + px, w.y + ey * 1.15 + py, r * 0.14, 0, Math.PI * 2);
        ctx.arc(w.x + ex * 1.15 - px, w.y + ey * 1.15 - py, r * 0.14, 0, Math.PI * 2);
        ctx.fill();

        // Worm name label
        ctx.fillStyle = w.isPlayer ? '#A7F3D0' : '#E2E8F0';
        ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(w.name, w.x, w.y - r - 10);
      }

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

      ctx.restore();

      // Draw Minimap on screen HUD layer
      if (gameStateRef.current === 'PLAYING' || gameStateRef.current === 'PAUSED') {
        drawMinimap(ctx);
      }
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (gameStateRef.current === 'PLAYING') {
        stepSimulation(dt);
        hudTimer += dt;
        if (hudTimer >= 0.12) {
          hudTimer = 0;
          const s = simRef.current;
          const player = s.worms.find((w) => w.isPlayer);
          const lengthScore = player ? Math.floor(player.mass * 10) : 0;
          if (lengthScore > s.highLength) {
            s.highLength = lengthScore;
            try {
              localStorage.setItem(STORAGE_KEYS.ROYALE_HIGH, String(s.highLength));
            } catch {
              // Ignore
            }
          }

          const board: LeaderboardEntry[] = s.worms
            .filter((w) => w.alive)
            .map((w) => ({
              id: w.id,
              name: w.name,
              length: Math.floor(w.mass * 10),
              isPlayer: w.isPlayer,
              color: w.color,
            }))
            .sort((a, b) => b.length - a.length)
            .slice(0, 5);

          setHud({
            length: lengthScore,
            highLength: s.highLength,
            kills: s.kills,
            aliveBots: s.worms.filter((w) => !w.isPlayer && w.alive).length,
            canBoost: player ? player.mass > MIN_BOOST_MASS : false,
            leaderboard: board,
            deathReason: s.deathReason,
          });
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
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#121826] px-5 py-3.5">
        <div className="flex items-center gap-4">
          <button
            onClick={onBackToMenu}
            className="rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            Kembali ke Lobi
          </button>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">Battle Royale Arena</h2>
            <p className="text-xs text-slate-400">360° Smooth Steering · 10 Bot AI Pintar · Eliminasi Orb</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Panjang</div>
            <div className="font-mono text-xl font-bold text-emerald-400 tabular-nums">{hud.length}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Eliminasi</div>
            <div className="font-mono text-xl font-bold text-amber-400 tabular-nums">{hud.kills}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Rekor</div>
            <div className="font-mono text-xl font-bold text-slate-100 tabular-nums">{hud.highLength}</div>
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
      </div>

      {/* Arena Canvas with Overlay Top-Right Leaderboard & Controls */}
      <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-[#090D16]">
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onMouseMove={(e) => updatePointerFromClient(e.clientX, e.clientY)}
          onMouseDown={(e) => {
            updatePointerFromClient(e.clientX, e.clientY);
            simRef.current.mouseDown = true;
          }}
          onTouchStart={(e) => {
            if (e.touches[0]) updatePointerFromClient(e.touches[0].clientX, e.touches[0].clientY);
          }}
          onTouchMove={(e) => {
            if (e.touches[0]) updatePointerFromClient(e.touches[0].clientX, e.touches[0].clientY);
          }}
          className="block h-auto w-full cursor-crosshair touch-none select-none"
        />

        {/* Top-Right Top 5 Leaderboard */}
        {(gameState === 'PLAYING' || gameState === 'PAUSED') && (
          <div className="pointer-events-none absolute top-4 right-4 w-52 rounded-lg border border-slate-700/70 bg-[#0B0F17]/82 p-3 backdrop-blur-sm">
            <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-300">
              <span>Papan Skor (Top 5)</span>
              <span className="font-mono text-slate-400">{hud.aliveBots} Bot</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {hud.leaderboard.map((entry, idx) => (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between rounded px-2 py-1 text-xs ${
                    entry.isPlayer ? 'bg-emerald-500/20 font-semibold text-emerald-300' : 'text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <span className="font-mono text-[11px] text-slate-400">{idx + 1}.</span>
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                    <span className="truncate">{entry.name}</span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums">{entry.length}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Bottom-Left Touch Boost & Hint */}
        {gameState === 'PLAYING' && (
          <div className="absolute bottom-4 left-4 flex items-center gap-3">
            <button
              onTouchStart={() => (simRef.current.touchBoosting = true)}
              onTouchEnd={() => (simRef.current.touchBoosting = false)}
              onMouseDown={() => (simRef.current.touchBoosting = true)}
              onMouseUp={() => (simRef.current.touchBoosting = false)}
              onMouseLeave={() => (simRef.current.touchBoosting = false)}
              disabled={!hud.canBoost}
              className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs font-semibold transition-colors ${
                hud.canBoost
                  ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200 active:bg-emerald-500 active:text-slate-950'
                  : 'border-slate-700 bg-slate-800/70 text-slate-500'
              }`}
            >
              <Zap className="h-4 w-4" />
              {hud.canBoost ? 'Tahan Boost (Klik / Spasi)' : 'Butuh Panjang 120+'}
            </button>
          </div>
        )}

        {/* Title Overlay */}
        {gameState === 'TITLE_MENU' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D16]/88 p-6 text-center backdrop-blur-sm">
            <h3 className="font-display text-3xl font-bold text-white">Battle Royale Arena</h3>
            <p className="mt-2 max-w-md text-sm text-slate-300">
              Arahkan cacing dengan kursor atau jari. Tahan klik kiri atau Spasi untuk Boost sambil menjatuhkan orb ekor. Potong jalur 10 bot AI agar meledak menjadi energi besar!
            </p>
            <div className="mt-5 flex w-full max-w-xs flex-col gap-3">
              <input
                type="text"
                maxLength={14}
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="Nama Cacing Anda"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-center text-sm text-white outline-none focus:border-emerald-400"
              />
              <button
                onClick={resetAndStart}
                className="w-full rounded-lg bg-emerald-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
              >
                Masuk Arena
              </button>
            </div>
          </div>
        )}

        {/* Pause Overlay */}
        {gameState === 'PAUSED' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D16]/80 p-6 text-center backdrop-blur-sm">
            <h3 className="font-display text-2xl font-bold text-white">Arena Dijeda</h3>
            <div className="mt-5 flex items-center gap-3">
              <button
                onClick={() => setStateSynced('PLAYING')}
                className="rounded-lg bg-emerald-500 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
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
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D16]/88 p-6 text-center backdrop-blur-sm">
            <div className="text-xs font-semibold text-rose-400">Tereliminasi</div>
            <h3 className="mt-1 font-display text-3xl font-bold text-white">{hud.deathReason || 'Pertarungan Berakhir'}</h3>
            <div className="mt-5 flex items-center gap-8 border-y border-slate-800 px-8 py-4">
              <div>
                <div className="text-xs text-slate-400">Panjang Akhir</div>
                <div className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">{hud.length}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Bot Dieliminasi</div>
                <div className="font-mono text-2xl font-bold text-amber-400 tabular-nums">{hud.kills}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Rekor Terbaik</div>
                <div className="font-mono text-2xl font-bold text-slate-100 tabular-nums">{hud.highLength}</div>
              </div>
            </div>
            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={resetAndStart}
                className="flex items-center gap-2 rounded-lg bg-emerald-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 whitespace-nowrap"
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
    </div>
  );
};
