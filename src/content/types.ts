export type SupportedLang = 'en' | 'es' | 'pt_BR' | 'fr' | 'de' | 'it' | 'ja' | 'ko' | 'zh_CN';

export type DownloadAction = 'zip' | 'seq';

export type StaticFormat = 'original' | 'png' | 'jpeg';

export type AnimatedFormat = 'original' | 'gif';

export type CacheMaxCount = 0 | 200 | 500 | 1000 | 2000;

export type CacheRetentionDays = 0 | 30 | 90 | 180 | 365;

export interface StickerCacheConfig {
  enabled: boolean;
  maxCount: CacheMaxCount;
  retentionDays: CacheRetentionDays;
}

export interface StickerCacheStats {
  count: number;
  totalBytes: number;
}

export interface DownloadFormatConfig {
  staticFormat: StaticFormat;
  animatedFormat: AnimatedFormat;
}

export interface CustomConfirmResult {
  action: DownloadAction;
  urls: string[];
  formatConfig: DownloadFormatConfig;
}

export interface ScannedStickerRecord {
  id: string;
  url: string;
  text?: string;
  time?: string;
  dateKey?: string;
  discoveredAt: number;
  deletedFromChat?: boolean;
}

export interface ConversationScanState {
  conversationId: string;
  hasReachedBeginning: boolean;
  lastScanTimestamp: number;
  newestKnownStickerId: string | null;
  guaranteedUntilTimestamp?: number;
  stickers: ScannedStickerRecord[];
}

export interface ChatScanOptions {
  mode?: 'default' | 'untilDate' | 'full';
  targetDateTimestamp?: number;
  targetDateLabel?: string;
}

export interface ProgressModalController {
  update: (current: number, total: number) => void;
  setStatus: (statusText: string) => void;
  complete: (message: string) => void;
  close: () => void;
  isCancelled: () => boolean;
}
