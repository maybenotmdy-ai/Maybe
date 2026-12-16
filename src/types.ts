export type ScreenId =
  | 'home'
  | 'import'
  | 'analyze'
  | 'script'
  | 'voiceover'
  | 'subtitles'
  | 'preview'
  | 'render'
  | 'export'
  | 'history'
  | 'settings';

export type ProjectStatus = 'imported' | 'analyzed' | 'scripted' | 'voiced' | 'rendered';

export interface VideoMetadata {
  fileName: string;
  fileSize: number;
  durationSec: number;
  width: number;
  height: number;
  mimeType: string;
  thumbnailDataUrl: string;
  serverVideoId?: string;
}

export interface AnalyzedCharacter {
  id: string;
  name: string;
  role: string;
  description: string;
}

export interface AnalyzedScene {
  id: string;
  index: number;
  startTime: number;
  endTime: number;
  title: string;
  visualSummary: string;
  speaker: string;
  originalDialogue: string;
  emotion: string;
  importance: 'critical' | 'supporting' | 'filler';
  keep: boolean;
  reason: string;
}

export interface MovieAnalysis {
  storySummaryMm: string;
  storySummaryEn: string;
  genre: string;
  tone: string;
  characters: AnalyzedCharacter[];
  scenes: AnalyzedScene[];
  analyzedAt: number;
}

export type SyncMode = 'fit-video' | 'hold-last-frame' | 'exact';

export interface RecapSegment {
  id: string;
  sceneId: string;
  index: number;
  sourceStart: number;
  sourceEnd: number;
  keep: boolean;
  narrationMm: string;
  emotionStyle: string;
  audioId?: string;
  audioUrl?: string;
  measuredAudioDurationSec?: number;
  timelineStart?: number;
  timelineEnd?: number;
  syncMode: SyncMode;
}

export type VoiceEngineId = 'gemini-tts' | 'nara-mini-v1';

export interface VoiceSettings {
  engine: VoiceEngineId;
  model: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
  gender: 'male' | 'female';
  voiceName: string;
  speed: number;
  volume: number;
  style: 'natural' | 'suspense' | 'calm' | 'energetic';
}

export interface SubtitleCue {
  id: string;
  segmentId: string;
  index: number;
  startTime: number;
  endTime: number;
  textMm: string;
}

export interface SubtitleStyle {
  position: 'bottom' | 'middle' | 'top';
  marginPx: number;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  textColor: string;
  bgOpacity: number;
  outlineWidth: number;
}

export interface RenderSettings {
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
  resolution: '480p' | '720p' | '1080p';
  muteOriginalAudio: boolean;
}

export interface RenderOutput {
  jobId: string;
  renderId: string;
  downloadUrl: string;
  fileSizeBytes: number;
  durationSec: number;
  renderedAt: number;
  width: number;
  height: number;
}

export interface RecapProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  status: ProjectStatus;
  video?: VideoMetadata;
  analysis?: MovieAnalysis;
  scriptStyle: 'natural' | 'suspense' | 'dramatic' | 'light';
  segments: RecapSegment[];
  voiceSettings: VoiceSettings;
  subtitles: SubtitleCue[];
  subtitleStyle: SubtitleStyle;
  renderSettings: RenderSettings;
  renderOutput?: RenderOutput;
}

export interface AppSettings {
  defaultVoice: VoiceSettings;
  defaultSubtitleStyle: SubtitleStyle;
  defaultRenderSettings: RenderSettings;
  naraEndpointUrl: string;
  uiLanguage: 'mm' | 'en';
}

export interface UsageCounters {
  analysisCalls: number;
  scriptCalls: number;
  ttsCalls: number;
  ttsCharacters: number;
  rendersCompleted: number;
}

export interface SystemCapabilities {
  geminiConfigured: boolean;
  ffmpegAvailable: boolean;
  notoMyanmarAvailable: boolean;
  naraBundled: boolean;
  naraConfigured?: boolean;
  freeTierModels: {
    analysis: string;
    script: string;
    ttsStandard: string;
    ttsExpressive: string;
  };
}

export type ProviderId = 'gemini' | 'groq' | 'assemblyai' | 'nara' | 'cloudflare';

export type ProviderStatusState =
  | 'connected'
  | 'not_connected'
  | 'testing'
  | 'failed'
  | 'configuration_required';

export interface ProviderTestResult {
  provider: ProviderId;
  name: string;
  optional: boolean;
  status: ProviderStatusState;
  ok: boolean;
  code?: string;
  message: string;
  details?: string;
  checkedAt?: number;
}

