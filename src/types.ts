export type ThemeMode = 'dark' | 'light';

export type MicSourceMode = 'phone' | 'local' | 'sim';

export interface Singer {
  id: string;
  name: string;
  createdAt: number;
}

export interface YouTubeSearchResult {
  id: string;
  title: string;
  channel: string;
  duration?: string;
  views?: string;
  thumbnail: string;
}

export interface ConnectedPhone {
  id: string;
  name: string;
  connectedAt: number;
  isActive: boolean;
  color?: string;
}

export interface VoiceFrame {
  freq: number;
  midi: number;
  cents: number;
  rms: number;
  voiced: boolean;
  simulated?: boolean;
  ts: number;
}

export interface VoiceScoreBreakdown {
  pitch: number;    // 0-100 (30% peso)
  sustain: number;  // 0-100 (50% peso)
  dynamics: number; // 0-100 (20% peso)
  total: number;    // 0-100
  voicedSeconds: number;
  usedSimulator: boolean;
}

export interface PerformanceRecord {
  id: string;
  singerName: string;
  songTitle: string;
  youtubeId?: string;
  score: number;
  phrase: string;
  tierLabel: string;
  breakdown: VoiceScoreBreakdown;
  micLabel: string;
  color?: string;
  createdAt: number;
}

export interface StageSettings {
  theme: ThemeMode;
  sound: boolean;
  karaokeFilter: boolean;
}
