export type SupportedLang = 'en' | 'es' | 'pt_BR' | 'fr' | 'de' | 'it' | 'ja' | 'ko' | 'zh_CN';

export type DownloadAction = 'zip' | 'seq';

export type DownloadHistorySource = 'chat' | 'comment' | 'clip' | 'other';

export type DownloadHistoryAction = 'single' | 'zip' | 'seq';

export type DownloadHistoryMediaKind = 'sticker' | 'clip';

export interface DownloadHistoryRecord {
  id: string;
  url: string;
  downloadedAt: number;
  downloadCount: number;
  source: DownloadHistorySource;
  mediaKind?: DownloadHistoryMediaKind;
  conversationId?: string;
  conversationLabel?: string;
  conversationIds?: string[];
  filename?: string;
  sizeBytes?: number;
  lastAction?: DownloadHistoryAction;
  lastFormat?: string;
  isAnimated?: boolean;
}

export interface DownloadHistoryContext {
  source?: DownloadHistorySource;
  conversationId?: string;
  conversationLabel?: string;
  preserveExistingOrigin?: boolean;
}

export interface RecordDownloadInput {
  id?: string;
  url: string;
  source?: DownloadHistorySource;
  mediaKind?: DownloadHistoryMediaKind;
  conversationId?: string;
  conversationLabel?: string;
  filename?: string;
  action?: DownloadHistoryAction;
  format?: string;
  downloadedAt?: number;
  preserveExistingOrigin?: boolean;
  blob?: Blob;
  blobExt?: string;
}

export type StaticFormat = 'original' | 'png' | 'jpeg';

export type AnimatedFormat = 'original' | 'gif' | 'mp4';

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
  complete: (message: string, onClosed?: () => void) => void;
  close: () => void;
  isCancelled: () => boolean;
}
