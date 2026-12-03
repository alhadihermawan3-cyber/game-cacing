import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Pause, Play, RotateCcw, Shield, Sparkles, Zap } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { GameState, STORAGE_KEYS } from '../types/game';

interface Point {
  x: number;
  y: number;
}

interface Projectile {
  id: number;
  x: number; // grid float coords
  y: number;
  vx: number;
  vy: number;
  fromPlayer: boolean;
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

interface Upgrades {
  magnetLevel: number; // 0..3
  shieldStock: number; // consumable/rechargeable charges up to maxShield
  maxShield: number; // 0..3
  speedLevel: number; // 0..3
  vitalityLevel: number; // 0..3 extra length buffer
}

interface DungeonHud {
  level: number;
  isBossLevel: boolean;
  points: number;
  highScore: number;
  length: number;
  keysCollected: number;
  keysRequired: number;
  portalOpen: boolean;
  bossHp: number;
  bossMaxHp: number;
  shields: number;
  upgrades: Upgrades;
  deathReason: string;
}

const COLS = 24;
const ROWS = 17;
const CELL = 32;
const CANVAS_W = COLS * CELL; // 768
const CANVAS_H = ROWS * CELL; // 544

interface DungeonAdventureSnakeProps {
  onBackToMenu: () => void;
}

export const DungeonAdventureSnake: React.FC<DungeonAdventureSnakeProps> = ({ onBackToMenu }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [gameState, setGameState] = useState<GameState>('TITLE_MENU');
  const gameStateRef = useRef<GameState>('TITLE_MENU');

  const [hud, setHud] = useState<DungeonHud>(() => {
    let savedHigh = 0;
    try {
      savedHigh = parseInt(localStorage.getItem(STORAGE_KEYS.DUNGEON_HIGH) || '0', 10) || 0;
    } catch {
      savedHigh = 0;
    }
    return {
      level: 1,
      isBossLevel: false,
      points: 0,
      highScore: savedHigh,
      length: 5,
      keysCollected: 0,
      keysRequired: 3,
      portalOpen: false,
      bossHp: 0,
      bossMaxHp: 0,
      shields: 0,
      upgrades: { magnetLevel: 0, shieldStock: 0, maxShield: 0, speedLevel: 0, vitalityLevel: 0 },
      deathReason: '',
    };
  });

  const simRef = useRef({
    level: 1,
    isBossLevel: false,
    points: 0,
    totalScore: 0,
    highScore: hud.highScore,
    snake: [] as Point[],
    prevSnake: [] as Point[],
    dir: { x: 1, y: 0 },
    inputQueue: [] as Point[],
    pendingGrowth: 0,
    invulnTimer: 0, // ms after shield trigger
    keys: [] as Point[],
    keysCollected: 0,
    keysRequired: 3,
    gems: [] as Point[], // bonus dungeon orbs
    spikes: [] as Point[],
    poisons: [] as Point[],
    boulders: [] as Point[],
    walls: [] as Point[],
    portal: { x: COLS - 3, y: Math.floor(ROWS / 2) },
    portalOpen: false,
    boss: {
      active: false,
      x: Math.floor(COLS / 2),
      y: Math.floor(ROWS / 2),
      hp: 0,
      maxHp: 0,
      shootTimer: 1600,
      moveTimer: 2200,
      hitFlash: 0,
    },
    energyBombs: [] as Point[],
    bombSpawnTimer: 2000,
    projectiles: [] as Projectile[],
    particles: [] as Particle[],
    upgrades: { magnetLevel: 0, shieldStock: 0, maxShield: 0, speedLevel: 0, vitalityLevel: 0 } as Upgrades,
    stepAccumulator: 0,
    nextId: 1,
    deathReason: '',
  });

  const setStateSynced = useCallback((next: GameState) => {
    gameStateRef.current = next;
    setGameState(next);
  }, []);

  const syncHud = useCallback(() => {
    const s = simRef.current;
    setHud({
      level: s.level,
      isBossLevel: s.isBossLevel,
      points: s.points,
      highScore: s.highScore,
      length: s.snake.length,
      keysCollected: s.keysCollected,
      keysRequired: s.keysRequired,
      portalOpen: s.portalOpen,
      bossHp: s.boss.hp,
      bossMaxHp: s.boss.maxHp,
      shields: s.upgrades.shieldStock,
      upgrades: { ...s.upgrades },
      deathReason: s.deathReason,
    });
  }, []);

  const spawnParticles = (gx: number, gy: number, color: string, count = 14) => {
    const cx = gx * CELL + CELL / 2;
    const cy = gy * CELL + CELL / 2;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 170;
      simRef.current.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.3,
        maxLife: 0.65,
        color,
        size: 2.5 + Math.random() * 3.5,
      });
    }
  };

  const buildLevel = useCallback(
    (levelNum: number) => {
      const s = simRef.current;
      s.level = levelNum;
      s.isBossLevel = levelNum % 3 === 0;
      s.keys = [];
      s.gems = [];
      s.spikes = [];
      s.poisons = [];
      s.boulders = [];
      s.walls = [];
      s.energyBombs = [];
      s.projectiles = [];
      s.particles = [];
      s.inputQueue = [];
      s.invulnTimer = 800;
      s.stepAccumulator = 0;
      s.deathReason = '';

      // Recharge shields up to maxShield at level start
      s.upgrades.shieldStock = s.upgrades.maxShield;

      const startY = Math.floor(ROWS / 2);
      const startLen = 5 + s.upgrades.vitalityLevel * 2;
      s.snake = [];
      for (let i = 0; i < startLen; i++) {
        s.snake.push({ x: Math.max(1, 5 - i), y: startY });
      }
      s.prevSnake = s.snake.map((p) => ({ ...p }));
      s.dir = { x: 1, y: 0 };
      s.pendingGrowth = 0;

      s.portal = { x: COLS - 3, y: startY };
      s.portalOpen = false;
      s.keysCollected = 0;

      const isReserved = (x: number, y: number) => {
        if (x <= 6 && Math.abs(y - startY) <= 2) return true; // Spawn safe zone
        if (Math.abs(x - s.portal.x) <= 1 && Math.abs(y - s.portal.y) <= 1) return true; // Portal safe zone
        if (s.isBossLevel && Math.abs(x - Math.floor(COLS / 2)) <= 3 && Math.abs(y - Math.floor(ROWS / 2)) <= 3) {
          return true; // Boss center arena
        }
        return false;
      };

      const isOccupied = (x: number, y: number) => {
        if (isReserved(x, y)) return true;
        return (
          s.walls.some((p) => p.x === x && p.y === y) ||
          s.spikes.some((p) => p.x === x && p.y === y) ||
          s.poisons.some((p) => p.x === x && p.y === y) ||
          s.boulders.some((p) => p.x === x && p.y === y) ||
          s.keys.some((p) => p.x === x && p.y === y) ||
          s.gems.some((p) => p.x === x && p.y === y) ||
          s.energyBombs.some((p) => p.x === x && p.y === y)
        );
      };

      const findFree = (): Point => {
        for (let attempt = 0; attempt < 250; attempt++) {
          const x = 1 + Math.floor(Math.random() * (COLS - 2));
          const y = 1 + Math.floor(Math.random() * (ROWS - 2));
          if (!isOccupied(x, y)) return { x, y };
        }
        return { x: 8, y: 3 };
      };

      // Corner stone pillars for dungeon structure
      const pillarCount = s.isBossLevel ? 4 : Math.min(10, 3 + levelNum);
      for (let i = 0; i < pillarCount; i++) {
        s.walls.push(findFree());
      }

      if (s.isBossLevel) {
        // Boss Fight Setup
        const tier = Math.floor(levelNum / 3);
        const maxHp = 75 + tier * 25;
        s.boss = {
          active: true,
          x: Math.floor(COLS / 2),
          y: Math.floor(ROWS / 2),
          hp: maxHp,
          maxHp,
          shootTimer: 1800,
          moveTimer: 2600,
          hitFlash: 0,
        };
        s.keysRequired = 0;
        // Spawn 2 initial Energy Bombs & some spikes on perimeter
        for (let i = 0; i < 4 + tier; i++) s.spikes.push(findFree());
        for (let i = 0; i < 3; i++) s.poisons.push(findFree());
        for (let i = 0; i < 2; i++) s.boulders.push(findFree());
        s.energyBombs.push(findFree(), findFree());
        s.bombSpawnTimer = 2500;
      } else {
        s.boss.active = false;
        s.boss.hp = 0;
        s.boss.maxHp = 0;
        s.keysRequired = Math.min(6, 2 + Math.ceil(levelNum * 0.7));

        // Environmental hazards: Spikes, Poison Pools, Pushable Boulders
        const spikeCount = Math.min(16, 4 + levelNum * 2);
        const poisonCount = Math.min(14, 3 + Math.floor(levelNum * 1.5));
        const boulderCount = Math.min(8, 3 + Math.floor(levelNum * 0.8));

        for (let i = 0; i < spikeCount; i++) s.spikes.push(findFree());
        for (let i = 0; i < poisonCount; i++) s.poisons.push(findFree());
        for (let i = 0; i < boulderCount; i++) s.boulders.push(findFree());
        for (let i = 0; i < s.keysRequired; i++) s.keys.push(findFree());
      }

      // Bonus dungeon gems for extra upgrade points
      for (let i = 0; i < 4; i++) {
        s.gems.push(findFree());
      }

      syncHud();
    },
    [syncHud]
  );

  const startNewRun = useCallback(() => {
    const s = simRef.current;
    s.points = 0;
    s.totalScore = 0;
    s.upgrades = {
      magnetLevel: 0,
      shieldStock: 0,
      maxShield: 0,
      speedLevel: 0,
      vitalityLevel: 0,
    };
    buildLevel(1);
    soundEngine.playClick();
    setStateSynced('PLAYING');
  }, [buildLevel, setStateSynced]);

  const queueDirection = useCallback((dx: number, dy: number) => {
    if (gameStateRef.current !== 'PLAYING') return;
    const s = simRef.current;
    const lastPlanned = s.inputQueue.length > 0 ? s.inputQueue[s.inputQueue.length - 1] : s.dir;
    if ((lastPlanned.x === -dx && lastPlanned.y === -dy) || (lastPlanned.x === dx && lastPlanned.y === dy)) {
      return;
    }
    if (s.inputQueue.length < 3) {
      s.inputQueue.push({ x: dx, y: dy });
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
        if (gameStateRef.current === 'PLAYING' || gameStateRef.current === 'PAUSED') {
          e.preventDefault();
        }
      }
      if (k === 'w' || k === 'arrowup') queueDirection(0, -1);
      else if (k === 's' || k === 'arrowdown') queueDirection(0, 1);
      else if (k === 'a' || k === 'arrowleft') queueDirection(-1, 0);
      else if (k === 'd' || k === 'arrowright') queueDirection(1, 0);
      else if (k === ' ' || k === 'escape') {
        if (gameStateRef.current === 'PLAYING') setStateSynced('PAUSED');
        else if (gameStateRef.current === 'PAUSED') setStateSynced('PLAYING');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queueDirection, setStateSynced]);

  // Upgrade Shop handlers
  const buyUpgrade = (type: 'magnet' | 'shield' | 'speed' | 'vitality') => {
    const s = simRef.current;
    const costs = {
      magnet: 45 + s.upgrades.magnetLevel * 35,
      shield: 60 + s.upgrades.maxShield * 50,
      speed: 50 + s.upgrades.speedLevel * 40,
      vitality: 40 + s.upgrades.vitalityLevel * 30,
    };

    if (type === 'magnet' && s.upgrades.magnetLevel < 3 && s.points >= costs.magnet) {
      s.points -= costs.magnet;
      s.upgrades.magnetLevel += 1;
      soundEngine.playPowerUp('magnet');
    } else if (type === 'shield' && s.upgrades.maxShield < 3 && s.points >= costs.shield) {
      s.points -= costs.shield;
      s.upgrades.maxShield += 1;
      s.upgrades.shieldStock = s.upgrades.maxShield;
      soundEngine.playPowerUp('shield');
    } else if (type === 'speed' && s.upgrades.speedLevel < 3 && s.points >= costs.speed) {
      s.points -= costs.speed;
      s.upgrades.speedLevel += 1;
      soundEngine.playPowerUp('speed');
    } else if (type === 'vitality' && s.upgrades.vitalityLevel < 3 && s.points >= costs.vitality) {
      s.points -= costs.vitality;
      s.upgrades.vitalityLevel += 1;
      soundEngine.playPowerUp('gold');
    }
    syncHud();
  };

  const proceedNextLevel = () => {
    const nextLv = simRef.current.level + 1;
    buildLevel(nextLv);
    soundEngine.playClick();
    setStateSynced('PLAYING');
  };

  // Main 60fps loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const recordHighScore = () => {
      const s = simRef.current;
      if (s.totalScore > s.highScore) {
        s.highScore = s.totalScore;
        try {
          localStorage.setItem(STORAGE_KEYS.DUNGEON_HIGH, String(s.highScore));
        } catch {
          // Ignore
        }
      }
    };

    const handleDamage = (reason: string, bounceBack = false): boolean => {
      const s = simRef.current;
      if (s.invulnTimer > 0) return false;

      if (s.upgrades.shieldStock > 0) {
        s.upgrades.shieldStock -= 1;
        s.invulnTimer = 1400;
        spawnParticles(s.snake[0].x, s.snake[0].y, '#38BDF8', 20);
        soundEngine.playPowerUp('shield');
        if (bounceBack && s.snake.length > 1) {
          // Reverse direction safely if hitting solid wall
          s.dir = { x: -s.dir.x, y: -s.dir.y };
        }
        syncHud();
        return false; // survived via shield!
      }

      s.deathReason = reason;
      spawnParticles(s.snake[0].x, s.snake[0].y, '#F43F5E', 28);
      recordHighScore();
      soundEngine.playGameOver();
      syncHud();
      setStateSynced('GAME_OVER');
      return true;
    };

    const stepSimulation = (dtMs: number) => {
      const s = simRef.current;
      if (s.invulnTimer > 0) s.invulnTimer = Math.max(0, s.invulnTimer - dtMs);
      if (s.boss.hitFlash > 0) s.boss.hitFlash = Math.max(0, s.boss.hitFlash - dtMs);

      // Magnet pull on keys, gems, and energy bombs
      if (s.upgrades.magnetLevel > 0 && s.snake.length > 0) {
        const head = s.snake[0];
        const pullRadius = 1.8 + s.upgrades.magnetLevel * 1.4;
        const pullItems = (arr: Point[]) => {
          for (let i = arr.length - 1; i >= 0; i--) {
            const item = arr[i];
            const dist = Math.hypot(item.x - head.x, item.y - head.y);
            if (dist > 0 && dist <= pullRadius) {
              // Step item closer along cardinal axis every ~250ms or snap if close
              if (dist <= 1.5) {
                item.x = head.x;
                item.y = head.y;
              }
            }
          }
        };
        pullItems(s.keys);
        pullItems(s.gems);
        pullItems(s.energyBombs);
      }

      // Boss AI: shoots projectiles & spawns energy bombs
      if (s.boss.active && s.boss.hp > 0) {
        s.boss.shootTimer -= dtMs;
        if (s.boss.shootTimer <= 0) {
          const tier = Math.floor(s.level / 3);
          s.boss.shootTimer = Math.max(950, 1750 - tier * 180);
          // Fire aimed burst + cardinal bolts
          const head = s.snake[0];
          const baseAng = Math.atan2(head.y - s.boss.y, head.x - s.boss.x);
          const angles = [baseAng, baseAng - 0.35, baseAng + 0.35];
          for (const ang of angles) {
            s.projectiles.push({
              id: s.nextId++,
              x: s.boss.x,
              y: s.boss.y,
              vx: Math.cos(ang) * 5.2,
              vy: Math.sin(ang) * 5.2,
              fromPlayer: false,
              color: '#F43F5E',
            });
          }
        }

        // Periodically spawn Energy Bombs in arena
        s.bombSpawnTimer -= dtMs;
        if (s.bombSpawnTimer <= 0 && s.energyBombs.length < 3) {
          s.bombSpawnTimer = 2600;
          for (let attempt = 0; attempt < 50; attempt++) {
            const bx = 2 + Math.floor(Math.random() * (COLS - 4));
            const by = 2 + Math.floor(Math.random() * (ROWS - 4));
            if (
              Math.hypot(bx - s.boss.x, by - s.boss.y) > 3.5 &&
              !s.walls.some((w) => w.x === bx && w.y === by) &&
              !s.spikes.some((sp) => sp.x === bx && sp.y === by)
            ) {
              s.energyBombs.push({ x: bx, y: by });
              break;
            }
          }
        }
      }

      // Update projectiles
      const dtSec = dtMs / 1000;
      for (let i = s.projectiles.length - 1; i >= 0; i--) {
        const proj = s.projectiles[i];
        if (proj.fromPlayer && s.boss.active) {
          // Homing energy bomb toward boss
          const dx = s.boss.x - proj.x;
          const dy = s.boss.y - proj.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 1.1) {
            s.boss.hp = Math.max(0, s.boss.hp - 25);
            s.boss.hitFlash = 260;
            s.points += 35;
            s.totalScore += 35;
            spawnParticles(s.boss.x, s.boss.y, '#FACC15', 22);
            s.projectiles.splice(i, 1);

            if (s.boss.hp <= 0) {
              s.boss.active = false;
              s.portalOpen = true;
              s.points += 120;
              s.totalScore += 120;
              recordHighScore();
              soundEngine.playBossDefeat();
              soundEngine.playPortalOpen();
              spawnParticles(s.boss.x, s.boss.y, '#10B981', 36);
            } else {
              soundEngine.playEliminate();
            }
            continue;
          }
          proj.x += (dx / dist) * 14 * dtSec;
          proj.y += (dy / dist) * 14 * dtSec;
        } else {
          proj.x += proj.vx * dtSec;
          proj.y += proj.vy * dtSec;

          // Check out of bounds or wall/boulder block
          const gx = Math.round(proj.x);
          const gy = Math.round(proj.y);
          if (gx < 0 || gx >= COLS || gy < 0 || gy >= ROWS) {
            s.projectiles.splice(i, 1);
            continue;
          }
          if (s.walls.some((w) => w.x === gx && w.y === gy) || s.boulders.some((b) => b.x === gx && b.y === gy)) {
            spawnParticles(gx, gy, '#FB7185', 6);
            s.projectiles.splice(i, 1);
            continue;
          }
          // Hit snake head or upper body
          if (s.snake.slice(0, 3).some((seg) => Math.hypot(seg.x - proj.x, seg.y - proj.y) < 0.65)) {
            s.projectiles.splice(i, 1);
            if (handleDamage('Terkena proyektil Bos Dungeon')) return;
          }
        }
      }

      // Snake grid movement tick
      const speedBonus = s.upgrades.speedLevel * 12;
      const stepInterval = Math.max(88, 145 - speedBonus);
      s.stepAccumulator += dtMs;

      while (s.stepAccumulator >= stepInterval) {
        s.stepAccumulator -= stepInterval;
        if (s.inputQueue.length > 0) {
          s.dir = s.inputQueue.shift()!;
        }

        s.prevSnake = s.snake.map((p) => ({ ...p }));
        const head = s.snake[0];
        const nx = head.x + s.dir.x;
        const ny = head.y + s.dir.y;

        // Border collision
        if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) {
          if (handleDamage('Menabrak dinding dungeon', true)) return;
          continue;
        }

        // Stone pillar collision
        if (s.walls.some((w) => w.x === nx && w.y === ny)) {
          if (handleDamage('Menabrak pilar batu dungeon')) return;
          continue;
        }

        // Boss body collision (2x2 footprint centered on boss.x, boss.y)
        if (s.boss.active && Math.abs(nx - s.boss.x) <= 1 && Math.abs(ny - s.boss.y) <= 1) {
          if (handleDamage('Menabrak Penjaga Dungeon')) return;
          continue;
        }

        // Pushable boulder check!
        const boulderIdx = s.boulders.findIndex((b) => b.x === nx && b.y === ny);
        if (boulderIdx !== -1) {
          const pushX = nx + s.dir.x;
          const pushY = ny + s.dir.y;
          const blocked =
            pushX < 0 ||
            pushX >= COLS ||
            pushY < 0 ||
            pushY >= ROWS ||
            s.walls.some((w) => w.x === pushX && w.y === pushY) ||
            s.boulders.some((b) => b.x === pushX && b.y === pushY) ||
            (pushX === s.portal.x && pushY === s.portal.y) ||
            (s.boss.active && Math.abs(pushX - s.boss.x) <= 1 && Math.abs(pushY - s.boss.y) <= 1);

          if (blocked) {
            if (handleDamage('Terhimpit batu dungeon')) return;
            continue;
          } else {
            // Push boulder forward! If pushed onto spike/poison, it neutralizes the trap!
            s.boulders[boulderIdx].x = pushX;
            s.boulders[boulderIdx].y = pushY;
            const spikeHitIdx = s.spikes.findIndex((sp) => sp.x === pushX && sp.y === pushY);
            if (spikeHitIdx !== -1) {
              s.spikes.splice(spikeHitIdx, 1);
              spawnParticles(pushX, pushY, '#94A3B8', 10);
            }
            const poisonHitIdx = s.poisons.findIndex((po) => po.x === pushX && po.y === pushY);
            if (poisonHitIdx !== -1) {
              s.poisons.splice(poisonHitIdx, 1);
              spawnParticles(pushX, pushY, '#4ADE80', 10);
            }
            soundEngine.playClick();
          }
        }

        // Self collision
        const bodyToCheck = s.pendingGrowth > 0 ? s.snake : s.snake.slice(0, -1);
        if (bodyToCheck.some((seg) => seg.x === nx && seg.y === ny)) {
          if (handleDamage('Menabrak badan sendiri')) return;
          continue;
        }

        // Move snake
        s.snake.unshift({ x: nx, y: ny });
        if (s.pendingGrowth > 0) {
          s.pendingGrowth--;
        } else {
          s.snake.pop();
        }

        // Spike trap check
        if (s.spikes.some((sp) => sp.x === nx && sp.y === ny)) {
          if (handleDamage('Tertusuk jebakan duri')) return;
        }

        // Poison pool check (reduces snake length!)
        if (s.poisons.some((po) => po.x === nx && po.y === ny)) {
          spawnParticles(nx, ny, '#4ADE80', 10);
          soundEngine.playHazardHit();
          if (s.snake.length > 2) {
            s.snake.pop();
          } else {
            if (handleDamage('Kehabisan segmen di genangan racun')) return;
          }
        }

        // Collect Crystal Keys
        for (let i = s.keys.length - 1; i >= 0; i--) {
          if (s.keys[i].x === nx && s.keys[i].y === ny) {
            s.keys.splice(i, 1);
            s.keysCollected += 1;
            const bonus = 25 + s.upgrades.speedLevel * 5;
            s.points += bonus;
            s.totalScore += bonus;
            s.pendingGrowth += 1;
            spawnParticles(nx, ny, '#38BDF8', 18);
            soundEngine.playKeyCollect();

            if (s.keysCollected >= s.keysRequired && !s.portalOpen) {
              s.portalOpen = true;
              soundEngine.playPortalOpen();
              spawnParticles(s.portal.x, s.portal.y, '#10B981', 28);
            }
            recordHighScore();
          }
        }

        // Collect Bonus Gems
        for (let i = s.gems.length - 1; i >= 0; i--) {
          if (s.gems[i].x === nx && s.gems[i].y === ny) {
            s.gems.splice(i, 1);
            const bonus = 20 + s.upgrades.speedLevel * 5;
            s.points += bonus;
            s.totalScore += bonus;
            s.pendingGrowth += 1;
            spawnParticles(nx, ny, '#FACC15', 14);
            soundEngine.playEat(1);
            recordHighScore();
          }
        }

        // Collect Energy Bombs during Boss Fight -> shoot homing blast at Boss!
        for (let i = s.energyBombs.length - 1; i >= 0; i--) {
          if (s.energyBombs[i].x === nx && s.energyBombs[i].y === ny) {
            s.energyBombs.splice(i, 1);
            spawnParticles(nx, ny, '#F59E0B', 16);
            soundEngine.playShootBomb();
            s.projectiles.push({
              id: s.nextId++,
              x: nx,
              y: ny,
              vx: 0,
              vy: 0,
              fromPlayer: true,
              color: '#FACC15',
            });
          }
        }

        // Enter Open Portal -> Level Complete!
        if (s.portalOpen && nx === s.portal.x && ny === s.portal.y) {
          s.points += 40 + s.level * 10;
          s.totalScore += 40 + s.level * 10;
          recordHighScore();
          soundEngine.playVictory();
          syncHud();
          setStateSynced('ROUND_SUMMARY');
          return;
        }
      }

      // Particles decay
      for (let i = s.particles.length - 1; i >= 0; i--) {
        const p = s.particles[i];
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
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

      // Dungeon stone floor
      ctx.fillStyle = '#111622';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Tile checkerboard subtly etched
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#141B29' : '#101622';
          ctx.fillRect(c * CELL + 1, r * CELL + 1, CELL - 2, CELL - 2);
        }
      }

      // Poison pools
      for (const po of s.poisons) {
        const cx = po.x * CELL + CELL / 2;
        const cy = po.y * CELL + CELL / 2;
        const wave = Math.sin(now * 0.005 + po.x) * 2;
        ctx.save();
        ctx.fillStyle = 'rgba(34, 197, 94, 0.28)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, CELL * 0.44, CELL * 0.36 + wave * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(74, 222, 128, 0.65)';
        ctx.beginPath();
        ctx.arc(cx - 4 + wave * 0.5, cy - 2, 3, 0, Math.PI * 2);
        ctx.arc(cx + 5, cy + 3 - wave * 0.4, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Static Spikes
      for (const sp of s.spikes) {
        const x = sp.x * CELL;
        const y = sp.y * CELL;
        ctx.fillStyle = '#334155';
        ctx.fillRect(x + 3, y + 3, CELL - 6, CELL - 6);
        ctx.fillStyle = '#E2E8F0';
        const pts = [
          [x + 8, y + 10],
          [x + CELL - 8, y + 10],
          [x + CELL / 2, y + CELL / 2],
          [x + 8, y + CELL - 8],
          [x + CELL - 8, y + CELL - 8],
        ];
        for (const [px, py] of pts) {
          ctx.beginPath();
          ctx.moveTo(px, py - 5);
          ctx.lineTo(px + 4, py + 3);
          ctx.lineTo(px - 4, py + 3);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Stone Pillars
      for (const w of s.walls) {
        const x = w.x * CELL + 2;
        const y = w.y * CELL + 2;
        ctx.fillStyle = '#334155';
        ctx.fillRect(x, y, CELL - 4, CELL - 4);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 2, y + 2, CELL - 8, CELL - 8);
      }

      // Pushable Boulders
      for (const b of s.boulders) {
        const cx = b.x * CELL + CELL / 2;
        const cy = b.y * CELL + CELL / 2;
        ctx.save();
        ctx.fillStyle = '#78716C';
        ctx.beginPath();
        ctx.arc(cx, cy, CELL * 0.41, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#A8A29E';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx - 3, cy - 3, CELL * 0.25, Math.PI, Math.PI * 1.6);
        ctx.stroke();
        ctx.restore();
      }

      // Portal Door
      {
        const px = s.portal.x * CELL + CELL / 2;
        const py = s.portal.y * CELL + CELL / 2;
        ctx.save();
        if (s.portalOpen) {
          const rot = now * 0.004;
          ctx.shadowColor = '#10B981';
          ctx.shadowBlur = 18;
          ctx.strokeStyle = '#34D399';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(px, py, CELL * 0.44, rot, rot + Math.PI * 1.5);
          ctx.stroke();
          ctx.fillStyle = 'rgba(16, 185, 129, 0.35)';
          ctx.beginPath();
          ctx.arc(px, py, CELL * 0.35, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(px, py, CELL * 0.4, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#1E293B';
          ctx.beginPath();
          ctx.arc(px, py, CELL * 0.28, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Crystal Keys
      for (const k of s.keys) {
        const cx = k.x * CELL + CELL / 2;
        const cy = k.y * CELL + CELL / 2 + Math.sin(now * 0.006 + k.x) * 2;
        ctx.save();
        ctx.shadowColor = '#38BDF8';
        ctx.shadowBlur = 14;
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 11);
        ctx.lineTo(cx + 8, cy);
        ctx.lineTo(cx, cy + 11);
        ctx.lineTo(cx - 8, cy);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#E0F2FE';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 6);
        ctx.lineTo(cx + 3, cy);
        ctx.lineTo(cx, cy + 6);
        ctx.lineTo(cx - 3, cy);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Bonus Gems
      for (const g of s.gems) {
        const cx = g.x * CELL + CELL / 2;
        const cy = g.y * CELL + CELL / 2;
        ctx.save();
        ctx.fillStyle = '#FACC15';
        ctx.shadowColor = '#FACC15';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Energy Bombs (Boss level weapon)
      for (const eb of s.energyBombs) {
        const cx = eb.x * CELL + CELL / 2;
        const cy = eb.y * CELL + CELL / 2;
        const pulse = 1 + Math.sin(now * 0.01) * 0.18;
        ctx.save();
        ctx.shadowColor = '#F59E0B';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(cx, cy, 10 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Boss Guardian
      if (s.boss.active && s.boss.hp > 0) {
        const bx = s.boss.x * CELL + CELL / 2;
        const by = s.boss.y * CELL + CELL / 2;
        const r = CELL * 1.25;
        ctx.save();
        ctx.shadowColor = s.boss.hitFlash > 0 ? '#FFFFFF' : '#F43F5E';
        ctx.shadowBlur = 24;
        ctx.fillStyle = s.boss.hitFlash > 0 ? '#FECDD3' : '#9F1239';
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#FB7185';
        ctx.lineWidth = 4;
        ctx.stroke();

        // Boss glowing core & eyes
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.arc(bx - 12, by - 6, 5.5, 0, Math.PI * 2);
        ctx.arc(bx + 12, by - 6, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFE4E6';
        ctx.beginPath();
        ctx.arc(bx, by + 10, 8, 0, Math.PI);
        ctx.stroke();
        ctx.restore();
      }

      // Projectiles
      for (const proj of s.projectiles) {
        const px = proj.x * CELL + CELL / 2;
        const py = proj.y * CELL + CELL / 2;
        ctx.save();
        ctx.shadowColor = proj.color;
        ctx.shadowBlur = 14;
        ctx.fillStyle = proj.color;
        ctx.beginPath();
        ctx.arc(px, py, proj.fromPlayer ? 8 : 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Snake
      if (s.snake.length > 0) {
        const speedBonus = s.upgrades.speedLevel * 12;
        const stepInterval = Math.max(88, 145 - speedBonus);
        const t = gameStateRef.current === 'PLAYING' ? Math.min(1, s.stepAccumulator / stepInterval) : 1;
        const blink = s.invulnTimer > 0 && Math.floor(now / 80) % 2 === 0;

        for (let i = s.snake.length - 1; i >= 0; i--) {
          const curr = s.snake[i];
          const prev = s.prevSnake[i] || curr;
          const ix = (prev.x + (curr.x - prev.x) * t) * CELL + CELL / 2;
          const iy = (prev.y + (curr.y - prev.y) * t) * CELL + CELL / 2;
          const segR = CELL * 0.4 * (1 - (i / Math.max(1, s.snake.length)) * 0.35);

          ctx.save();
          ctx.globalAlpha = blink ? 0.55 : 1;
          ctx.fillStyle = i === 0 ? '#34D399' : '#059669';
          ctx.beginPath();
          ctx.arc(ix, iy, segR, 0, Math.PI * 2);
          ctx.fill();

          if (i === 0 && s.upgrades.shieldStock > 0) {
            ctx.strokeStyle = '#38BDF8';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(ix, iy, segR + 4, 0, Math.PI * 2);
            ctx.stroke();
          }

          if (i === 0) {
            const ex = s.dir.x * 4;
            const ey = s.dir.y * 4;
            const px = -s.dir.y * 4;
            const py = s.dir.x * 4;
            ctx.fillStyle = '#060A14';
            ctx.beginPath();
            ctx.arc(ix + ex + px, iy + ey + py, 2.3, 0, Math.PI * 2);
            ctx.arc(ix + ex - px, iy + ey - py, 2.3, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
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
    };

    const loop = (now: number) => {
      const dt = Math.min(50, now - lastTime);
      lastTime = now;

      if (gameStateRef.current === 'PLAYING') {
        stepSimulation(dt);
        hudTimer += dt;
        if (hudTimer >= 90) {
          hudTimer = 0;
          syncHud();
        }
      }
      drawFrame(now);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [setStateSynced, syncHud]);

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-6">
      {/* Mode Header & HUD */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#121826] px-5 py-3.5">
        <div className="flex items-center gap-4">
          <button
            onClick={onBackToMenu}
            className="rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            Kembali ke Lobi
          </button>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-100">Dungeon Adventure</h2>
            <p className="text-xs text-slate-400">
              Level {hud.level} · {hud.isBossLevel ? 'Pertarungan Bos Penjaga' : 'Kumpulkan Kunci Kristal'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          {hud.isBossLevel ? (
            <div className="min-w-[140px]">
              <div className="flex justify-between text-[11px] font-semibold text-rose-400">
                <span>HP Bos</span>
                <span className="font-mono tabular-nums">
                  {hud.bossHp}/{hud.bossMaxHp}
                </span>
              </div>
              <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-rose-500 transition-[width] duration-150"
                  style={{ width: `${hud.bossMaxHp > 0 ? (hud.bossHp / hud.bossMaxHp) * 100 : 0}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="text-right">
              <div className="text-[11px] font-medium text-slate-400">Kunci Kristal</div>
              <div className="font-mono text-xl font-bold text-sky-400 tabular-nums">
                {hud.keysCollected}/{hud.keysRequired}
              </div>
            </div>
          )}

          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Poin Upgrade</div>
            <div className="font-mono text-xl font-bold text-amber-400 tabular-nums">{hud.points}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Pelindung</div>
            <div className="font-mono text-xl font-bold text-cyan-300 tabular-nums">{hud.shields}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-400">Panjang</div>
            <div className="font-mono text-xl font-bold text-emerald-400 tabular-nums">{hud.length}</div>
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

      {/* Main Layout */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_290px]">
        <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-[#111622]">
          <canvas ref={canvasRef} width={CANVAS_W} height={CANVAS_H} className="block h-auto w-full select-none" />

          {/* Title Screen */}
          {gameState === 'TITLE_MENU' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0F17]/90 p-6 text-center backdrop-blur-sm">
              <h3 className="font-display text-3xl font-bold text-white">Dungeon Adventure & Boss Fight</h3>
              <p className="mt-2 max-w-md text-sm text-slate-300">
                Kumpulkan Kunci Kristal untuk membuka portal keluar. Waspadai duri statis dan genangan racun, dorong batu untuk menutup jebakan, dan kalahkan Bos tiap 3 level dengan Bom Energi!
              </p>
              <button
                onClick={startNewRun}
                className="mt-6 rounded-lg bg-amber-500 px-7 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400"
              >
                Mulai Ekspedisi
              </button>
            </div>
          )}

          {/* Pause Overlay */}
          {gameState === 'PAUSED' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0F17]/82 p-6 text-center backdrop-blur-sm">
              <h3 className="font-display text-2xl font-bold text-white">Ekspedisi Dijeda</h3>
              <div className="mt-5 flex items-center gap-3">
                <button
                  onClick={() => setStateSynced('PLAYING')}
                  className="rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Lanjutkan
                </button>
                <button
                  onClick={startNewRun}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
                >
                  Ulangi Level 1
                </button>
              </div>
            </div>
          )}

          {/* Upgrade Shop Between Levels */}
          {gameState === 'ROUND_SUMMARY' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0F17]/94 p-6 backdrop-blur-sm">
              <div className="text-xs font-semibold text-emerald-400">Level {hud.level} Selesai</div>
              <h3 className="mt-1 font-display text-2xl font-bold text-white">Toko Upgrade Dungeon</h3>
              <p className="mt-1 text-xs text-slate-300">
                Poin Tersedia: <span className="font-mono text-sm font-bold text-amber-400">{hud.points}</span>
              </p>

              <div className="mt-5 grid w-full max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  onClick={() => buyUpgrade('magnet')}
                  disabled={hud.upgrades.magnetLevel >= 3 || hud.points < 45 + hud.upgrades.magnetLevel * 35}
                  className="flex flex-col items-start rounded-lg border border-slate-700 bg-slate-900 p-3.5 text-left transition-colors hover:border-sky-500/60 disabled:opacity-45"
                >
                  <div className="flex w-full items-center justify-between text-sm font-semibold text-sky-300">
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4" /> Magnet Kristal
                    </span>
                    <span className="font-mono text-xs text-amber-400">
                      {hud.upgrades.magnetLevel >= 3 ? 'Maks' : `${45 + hud.upgrades.magnetLevel * 35} Poin`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Menarik kunci & bom dari jarak dekat · Lv {hud.upgrades.magnetLevel}/3
                  </p>
                </button>

                <button
                  onClick={() => buyUpgrade('shield')}
                  disabled={hud.upgrades.maxShield >= 3 || hud.points < 60 + hud.upgrades.maxShield * 50}
                  className="flex flex-col items-start rounded-lg border border-slate-700 bg-slate-900 p-3.5 text-left transition-colors hover:border-cyan-500/60 disabled:opacity-45"
                >
                  <div className="flex w-full items-center justify-between text-sm font-semibold text-cyan-300">
                    <span className="flex items-center gap-1.5">
                      <Shield className="h-4 w-4" /> Kulit Pelindung
                    </span>
                    <span className="font-mono text-xs text-amber-400">
                      {hud.upgrades.maxShield >= 3 ? 'Maks' : `${60 + hud.upgrades.maxShield * 50} Poin`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Kebal 1x tabrakan tiap level · Lv {hud.upgrades.maxShield}/3
                  </p>
                </button>

                <button
                  onClick={() => buyUpgrade('speed')}
                  disabled={hud.upgrades.speedLevel >= 3 || hud.points < 50 + hud.upgrades.speedLevel * 40}
                  className="flex flex-col items-start rounded-lg border border-slate-700 bg-slate-900 p-3.5 text-left transition-colors hover:border-amber-500/60 disabled:opacity-45"
                >
                  <div className="flex w-full items-center justify-between text-sm font-semibold text-amber-300">
                    <span className="flex items-center gap-1.5">
                      <Zap className="h-4 w-4" /> Kecepatan Ekstra
                    </span>
                    <span className="font-mono text-xs text-amber-400">
                      {hud.upgrades.speedLevel >= 3 ? 'Maks' : `${50 + hud.upgrades.speedLevel * 40} Poin`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Gerak lebih responsif + bonus poin · Lv {hud.upgrades.speedLevel}/3
                  </p>
                </button>

                <button
                  onClick={() => buyUpgrade('vitality')}
                  disabled={hud.upgrades.vitalityLevel >= 3 || hud.points < 40 + hud.upgrades.vitalityLevel * 30}
                  className="flex flex-col items-start rounded-lg border border-slate-700 bg-slate-900 p-3.5 text-left transition-colors hover:border-emerald-500/60 disabled:opacity-45"
                >
                  <div className="flex w-full items-center justify-between text-sm font-semibold text-emerald-300">
                    <span>Ketahanan Racun</span>
                    <span className="font-mono text-xs text-amber-400">
                      {hud.upgrades.vitalityLevel >= 3 ? 'Maks' : `${40 + hud.upgrades.vitalityLevel * 30} Poin`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Panjang awal +2 segmen tiap level · Lv {hud.upgrades.vitalityLevel}/3
                  </p>
                </button>
              </div>

              <button
                onClick={proceedNextLevel}
                className="mt-6 rounded-lg bg-emerald-500 px-7 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
              >
                Masuk Level {hud.level + 1} {(hud.level + 1) % 3 === 0 ? '(Bos Penjaga!)' : ''}
              </button>
            </div>
          )}

          {/* Game Over */}
          {gameState === 'GAME_OVER' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0F17]/90 p-6 text-center backdrop-blur-sm">
              <div className="text-xs font-semibold text-rose-400">Ekspedisi Gagal</div>
              <h3 className="mt-1 font-display text-3xl font-bold text-white">{hud.deathReason || 'Cacing Terkalahkan'}</h3>
              <div className="mt-5 flex items-center gap-8 border-y border-slate-800 px-8 py-4">
                <div>
                  <div className="text-xs text-slate-400">Level Tercapai</div>
                  <div className="font-mono text-2xl font-bold text-amber-400 tabular-nums">{hud.level}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Rekor Skor</div>
                  <div className="font-mono text-2xl font-bold text-slate-100 tabular-nums">{hud.highScore}</div>
                </div>
              </div>
              <div className="mt-6 flex items-center gap-3">
                <button
                  onClick={startNewRun}
                  className="flex items-center gap-2 rounded-lg bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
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

        {/* Right Panel: Dungeon Guide & Upgrade Summary */}
        <div className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-[#121826] p-5">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-100">Status Misi</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              {hud.portalOpen
                ? 'Portal terbuka! Segera masuki pusaran hijau di sisi kanan arena.'
                : hud.isBossLevel
                ? 'Makan Bom Energi oranye untuk menembak balik dan mengalahkan Bos Dungeon!'
                : `Kumpulkan ${hud.keysRequired} Kunci Kristal biru untuk membuka pintu portal.`}
            </p>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <h4 className="text-xs font-semibold text-slate-200">Elemen Dungeon</h4>
            <ul className="mt-2.5 flex flex-col gap-2 text-xs text-slate-400">
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rotate-45 bg-sky-400" />
                <span>Kunci Kristal: Buka portal & +25 poin</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-amber-500" />
                <span>Bom Energi: Tembak Bos (25 DMG)</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-stone-500" />
                <span>Batu Dorong: Tutup duri atau racun</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded bg-slate-300" />
                <span>Duri Statis: Bahaya fatal tanpa perisai</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-green-500/70" />
                <span>Genangan Racun: Kurangi panjang cacing</span>
              </li>
            </ul>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <h4 className="text-xs font-semibold text-slate-200">Upgrade Aktif</h4>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded bg-slate-900 px-2.5 py-1.5 text-slate-300">
                Magnet <span className="font-mono text-sky-400">Lv.{hud.upgrades.magnetLevel}</span>
              </div>
              <div className="rounded bg-slate-900 px-2.5 py-1.5 text-slate-300">
                Perisai <span className="font-mono text-cyan-300">Lv.{hud.upgrades.maxShield}</span>
              </div>
              <div className="rounded bg-slate-900 px-2.5 py-1.5 text-slate-300">
                Laju <span className="font-mono text-amber-400">Lv.{hud.upgrades.speedLevel}</span>
              </div>
              <div className="rounded bg-slate-900 px-2.5 py-1.5 text-slate-300">
                Panjang <span className="font-mono text-emerald-400">Lv.{hud.upgrades.vitalityLevel}</span>
              </div>
            </div>
          </div>

          {/* Mobile D-pad */}
          <div className="border-t border-slate-800 pt-4 md:hidden">
            <div className="mx-auto grid w-36 grid-cols-3 gap-1.5">
              <div />
              <button
                onClick={() => queueDirection(0, -1)}
                aria-label="Atas"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-amber-500 active:text-slate-950"
              >
                <ArrowUp className="h-5 w-5" />
              </button>
              <div />
              <button
                onClick={() => queueDirection(-1, 0)}
                aria-label="Kiri"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-amber-500 active:text-slate-950"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <button
                onClick={() => queueDirection(0, 1)}
                aria-label="Bawah"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-amber-500 active:text-slate-950"
              >
                <ArrowDown className="h-5 w-5" />
              </button>
              <button
                onClick={() => queueDirection(1, 0)}
                aria-label="Kanan"
                className="flex h-11 items-center justify-center rounded-lg bg-slate-800 text-slate-200 active:bg-amber-500 active:text-slate-950"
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
