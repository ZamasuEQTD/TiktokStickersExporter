export type SupportedLang = 'en' | 'es' | 'pt_BR' | 'fr' | 'de' | 'it' | 'ja' | 'ko' | 'zh_CN';

export type DownloadAction = 'zip' | 'seq';

export type StaticFormat = 'original' | 'png' | 'jpeg';

export type AnimatedFormat = 'original' | 'gif';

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
}

export interface ConversationScanState {
  conversationId: string;
  hasReachedBeginning: boolean;
  lastScanTimestamp: number;
  newestKnownStickerId: string | null;
  guaranteedUntilTimestamp?: number;
  stickers: ScannedStickerRecord[];
}

export interface ProgressModalController {
  update: (current: number, total: number) => void;
  setStatus: (statusText: string) => void;
  complete: (message: string) => void;
  close: () => void;
  isCancelled: () => boolean;
}
