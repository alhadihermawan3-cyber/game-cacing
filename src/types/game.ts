export type GameMode = 'hub' | 'cyberpunk' | 'royale' | 'dungeon' | 'duel';

export type GameState = 'TITLE_MENU' | 'PLAYING' | 'PAUSED' | 'ROUND_SUMMARY' | 'GAME_OVER';

export interface ModeMeta {
  id: Exclude<GameMode, 'hub'>;
  title: string;
  subtitle: string;
  tags: string;
  controls: string;
  accentHex: string;
}

export const GAME_MODES: ModeMeta[] = [
  {
    id: 'cyberpunk',
    title: 'Cyberpunk Neon',
    subtitle: 'Arena grid bercahaya dengan 4 tipe orb energi, dinding laser dinamis, dan partikel ledakan.',
    tags: 'Solo · Grid Klasik · Power-Up & Laser',
    controls: 'WASD / Panah · Spasi untuk Jeda',
    accentHex: '#38BDF8',
  },
  {
    id: 'royale',
    title: 'Battle Royale Arena',
    subtitle: 'Pertarungan 360 derajat melawan 10 bot AI pintar, sistem eliminasi orb besar, dan minimap.',
    tags: '11 Pemain · 360° Smooth · Boost & Eliminasi',
    controls: 'Mouse / Sentuh Arah · Klik / Spasi Boost',
    accentHex: '#10B981',
  },
  {
    id: 'dungeon',
    title: 'Dungeon Adventure',
    subtitle: 'Kumpulkan Kunci Kristal, hindari duri dan racun, dorong batu, hadapi Bos tiap 3 level, dan beli upgrade.',
    tags: 'Level Progresif · Bos Tiap 3 Level · Toko Upgrade',
    controls: 'WASD / Panah · Kumpulkan Bom Energi saat Bos',
    accentHex: '#F59E0B',
  },
  {
    id: 'duel',
    title: 'Duel Lokal 2 Pemain',
    subtitle: 'Mode tarik tambang 1 layar dengan item sabotase tengkorak: kontrol terbalik atau layar kabur.',
    tags: '2 Pemain Lokal · Tarik Tambang · Sabotase',
    controls: 'P1: WASD · P2: Panah',
    accentHex: '#F97316',
  },
];

export const STORAGE_KEYS = {
  CYBERPUNK_HIGH: 'serpentis_cyberpunk_highscore',
  ROYALE_HIGH: 'serpentis_royale_highscore',
  DUNGEON_HIGH: 'serpentis_dungeon_highscore',
  SOUND_MUTED: 'serpentis_sound_muted',
} as const;
