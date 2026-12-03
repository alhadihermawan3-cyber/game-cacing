import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { soundEngine } from './audio/soundEngine';
import { BattleRoyaleSnake } from './components/BattleRoyaleSnake';
import { CyberpunkSnake } from './components/CyberpunkSnake';
import { DungeonAdventureSnake } from './components/DungeonAdventureSnake';
import { LocalDuelSnake } from './components/LocalDuelSnake';
import { GAME_MODES, GameMode, STORAGE_KEYS } from './types/game';

function ModePreviewGraphic({ modeId }: { modeId: Exclude<GameMode, 'hub'> }) {
  if (modeId === 'cyberpunk') {
    return (
      <svg viewBox="0 0 240 96" className="h-24 w-full rounded-lg bg-[#060A14]" aria-hidden="true">
        <defs>
          <pattern id="cyberGrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(56,189,248,0.16)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="240" height="96" fill="url(#cyberGrid)" />
        <line x1="140" y1="24" x2="212" y2="24" stroke="#F43F5E" strokeWidth="4" strokeLinecap="round" />
        <circle cx="180" cy="60" r="6" fill="#FACC15" />
        <circle cx="132" cy="72" r="5" fill="#C084FC" />
        <path d="M 36 48 L 84 48 L 84 24 L 108 24" fill="none" stroke="#22D3EE" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="108" cy="24" r="6" fill="#38BDF8" />
      </svg>
    );
  }
  if (modeId === 'royale') {
    return (
      <svg viewBox="0 0 240 96" className="h-24 w-full rounded-lg bg-[#090D16]" aria-hidden="true">
        <circle cx="48" cy="30" r="3" fill="#38BDF8" />
        <circle cx="190" cy="72" r="4" fill="#FACC15" />
        <circle cx="145" cy="24" r="3" fill="#34D399" />
        <circle cx="92" cy="74" r="3.5" fill="#F472B6" />
        <path d="M 24 68 Q 72 28 124 52 T 196 36" fill="none" stroke="#10B981" strokeWidth="10" strokeLinecap="round" />
        <path d="M 164 80 Q 134 62 112 76" fill="none" stroke="#EC4899" strokeWidth="7" strokeLinecap="round" />
      </svg>
    );
  }
  if (modeId === 'dungeon') {
    return (
      <svg viewBox="0 0 240 96" className="h-24 w-full rounded-lg bg-[#111622]" aria-hidden="true">
        <rect x="24" y="20" width="20" height="20" rx="3" fill="#334155" />
        <circle cx="72" cy="64" r="10" fill="#78716C" />
        <circle cx="188" cy="48" r="14" fill="none" stroke="#34D399" strokeWidth="3" />
        <polygon points="120,20 128,32 120,44 112,32" fill="#38BDF8" />
        <circle cx="152" cy="66" r="12" fill="#9F1239" stroke="#FB7185" strokeWidth="2.5" />
        <path d="M 48 30 L 88 30 L 88 52" fill="none" stroke="#34D399" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 240 96" className="h-24 w-full rounded-lg bg-[#0B101B]" aria-hidden="true">
      <rect x="0" y="0" width="120" height="96" fill="rgba(16,185,129,0.06)" />
      <rect x="120" y="0" width="120" height="96" fill="rgba(249,115,22,0.06)" />
      <circle cx="120" cy="48" r="7" fill="#FACC15" />
      <path d="M 28 32 L 76 32 L 76 58" fill="none" stroke="#10B981" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M 212 64 L 164 64 L 164 38" fill="none" stroke="#F97316" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function App() {
  const [activeMode, setActiveMode] = useState<GameMode>('hub');
  const [muted, setMuted] = useState<boolean>(() => soundEngine.isMuted());
  const [records, setRecords] = useState({ cyberpunk: 0, royale: 0, dungeon: 0 });

  useEffect(() => {
    try {
      setRecords({
        cyberpunk: parseInt(localStorage.getItem(STORAGE_KEYS.CYBERPUNK_HIGH) || '0', 10) || 0,
        royale: parseInt(localStorage.getItem(STORAGE_KEYS.ROYALE_HIGH) || '0', 10) || 0,
        dungeon: parseInt(localStorage.getItem(STORAGE_KEYS.DUNGEON_HIGH) || '0', 10) || 0,
      });
    } catch {
      // Ignore storage failures
    }
  }, [activeMode]);

  const handleSelectMode = (mode: GameMode) => {
    soundEngine.playClick();
    setActiveMode(mode);
  };

  const handleToggleSound = () => {
    const nextMuted = soundEngine.toggleMute();
    setMuted(nextMuted);
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100">
      {/* Strict 3-Zone Single-Row Top Bar */}
      <header className="border-b border-slate-800/80 bg-[#0D121C]">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-6 py-4">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            onClick={() => handleSelectMode('hub')}
            className="font-display text-lg font-bold tracking-tight text-white transition-colors hover:text-emerald-400 whitespace-nowrap shrink-0"
          >
            Serpentis Arcade
          </button>

          {/* Zone 2: 4 Concise Single-Line Mode Links */}
          <nav className="hidden items-center gap-7 text-sm font-medium text-slate-300 md:flex">
            {GAME_MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => handleSelectMode(m.id)}
                className={`border-b-2 pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                  activeMode === m.id
                    ? 'border-emerald-400 text-white'
                    : 'border-transparent text-slate-400 hover:border-slate-600 hover:text-slate-100'
                }`}
              >
                {m.title}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              onClick={handleToggleSound}
              className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5 text-slate-400" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-400" />}
              {muted ? 'Suara Mati' : 'Suara Aktif'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      {activeMode === 'hub' && (
        <main className="mx-auto max-w-[1200px] px-6 py-10">
          {/* Hero Section */}
          <section className="flex flex-col justify-between gap-8 border-b border-slate-800/80 pb-10 lg:flex-row lg:items-end">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-emerald-400">Koleksi HTML5 Canvas · Audio Sintetis Web Audio API</p>
              <h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight text-white [text-wrap:balance] sm:text-5xl">
                Empat Arena Game Cacing dalam Satu Aplikasi
              </h1>
              <p className="mt-3 text-base leading-relaxed text-slate-300">
                Pilih mode permainan mulai dari grid Cyberpunk berkecepatan tinggi, pertarungan Battle Royale 360 derajat melawan 10 bot AI, ekspedisi Dungeon dengan Bos Penjaga, hingga duel tarik tambang 2 pemain dalam satu layar.
              </p>
            </div>

            <div className="flex items-center gap-8 border-t border-slate-800 pt-5 lg:border-t-0 lg:pt-0">
              <div>
                <div className="text-xs text-slate-400">Rekor Cyberpunk</div>
                <div className="font-mono text-2xl font-bold text-sky-400 tabular-nums">{records.cyberpunk}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Rekor Royale</div>
                <div className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">{records.royale}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Rekor Dungeon</div>
                <div className="font-mono text-2xl font-bold text-amber-400 tabular-nums">{records.dungeon}</div>
              </div>
            </div>
          </section>

          {/* 4 Game Modes Grid */}
          <section className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
            {GAME_MODES.map((mode) => (
              <div
                key={mode.id}
                className="flex flex-col justify-between gap-5 rounded-xl border border-slate-800 bg-[#121826] p-6 transition-colors hover:border-slate-700"
              >
                <div>
                  <ModePreviewGraphic modeId={mode.id} />
                  <h2 className="mt-5 font-display text-xl font-bold text-white">{mode.title}</h2>
                  <div className="mt-1 text-xs text-slate-400">{mode.tags}</div>
                  <p className="mt-3 text-sm leading-relaxed text-slate-300">{mode.subtitle}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/90 pt-4">
                  <span className="text-xs text-slate-400">{mode.controls}</span>
                  <button
                    onClick={() => handleSelectMode(mode.id)}
                    style={{ backgroundColor: mode.accentHex }}
                    className="rounded-lg px-4 py-2 text-xs font-bold text-slate-950 transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
                  >
                    Mainkan Mode
                  </button>
                </div>
              </div>
            ))}
          </section>
        </main>
      )}

      {activeMode === 'cyberpunk' && <CyberpunkSnake onBackToMenu={() => handleSelectMode('hub')} />}
      {activeMode === 'royale' && <BattleRoyaleSnake onBackToMenu={() => handleSelectMode('hub')} />}
      {activeMode === 'dungeon' && <DungeonAdventureSnake onBackToMenu={() => handleSelectMode('hub')} />}
      {activeMode === 'duel' && <LocalDuelSnake onBackToMenu={() => handleSelectMode('hub')} />}
    </div>
  );
}
