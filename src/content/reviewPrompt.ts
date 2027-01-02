import browser from 'webextension-polyfill';
import { STORAGE_KEYS } from './selectors';

export const CHROME_STORE_REVIEW_URL =
  'https://chromewebstore.google.com/detail/sticky-tiktok-sticker-dow/amlhglpalohghohmpcchhapnloiokaoc/reviews';

export const FIREFOX_AMO_REVIEW_URL =
  'https://addons.mozilla.org/firefox/addon/tiktok-sticker-downloader/reviews/';

const FIRST_SINGLE_THRESHOLD = 10;
const FIRST_PACK_THRESHOLD = 3;
const SECOND_SINGLE_DELTA = 20;
const SECOND_PACK_DELTA = 5;
const MAX_PROMPTS = 2;

export interface ReviewPromptState {
  singleCount: number;
  packCount: number;
  promptCount: number;
  nextSingleTarget: number;
  nextPackTarget: number;
  dismissed: boolean;
  rated: boolean;
}

const defaultState = (): ReviewPromptState => ({
  singleCount: 0,
  packCount: 0,
  promptCount: 0,
  nextSingleTarget: FIRST_SINGLE_THRESHOLD,
  nextPackTarget: FIRST_PACK_THRESHOLD,
  dismissed: false,
  rated: false,
});

export const getStoreReviewUrl = (): string => {
  try {
    const extUrl = browser?.runtime?.getURL?.('') || '';
    if (extUrl.startsWith('moz-extension://')) {
      return FIREFOX_AMO_REVIEW_URL;
    }
  } catch {
    // Fallback to userAgent check
  }
  if (typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent)) {
    return FIREFOX_AMO_REVIEW_URL;
  }
  return CHROME_STORE_REVIEW_URL;
};

export const loadReviewPromptState = (): ReviewPromptState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.reviewPromptState);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as Partial<ReviewPromptState>;
    return {
      singleCount: Math.max(0, Number(parsed.singleCount) || 0),
      packCount: Math.max(0, Number(parsed.packCount) || 0),
      promptCount: Math.max(0, Number(parsed.promptCount) || 0),
      nextSingleTarget: Math.max(1, Number(parsed.nextSingleTarget) || FIRST_SINGLE_THRESHOLD),
      nextPackTarget: Math.max(1, Number(parsed.nextPackTarget) || FIRST_PACK_THRESHOLD),
      dismissed: Boolean(parsed.dismissed),
      rated: Boolean(parsed.rated),
    };
  } catch {
    return defaultState();
  }
};

const saveReviewPromptState = (state: ReviewPromptState): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.reviewPromptState, JSON.stringify(state));
  } catch {
    // Ignore quota / storage errors
  }
};

export const markReviewRated = (): void => {
  const state = loadReviewPromptState();
  state.rated = true;
  state.dismissed = true;
  saveReviewPromptState(state);
};

export const markReviewDismissed = (permanent: boolean): void => {
  const state = loadReviewPromptState();
  state.promptCount += 1;
  if (permanent || state.promptCount >= MAX_PROMPTS) {
    state.dismissed = true;
  } else {
    state.nextSingleTarget = state.singleCount + SECOND_SINGLE_DELTA;
    state.nextPackTarget = state.packCount + SECOND_PACK_DELTA;
  }
  saveReviewPromptState(state);
};

export const openStoreReviewPage = (): void => {
  markReviewRated();
  const url = getStoreReviewUrl();
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    // Fallback ignored in restricted environments
  }
};

/**
 * Records a completed single sticker/clip download or bulk pack (ZIP/seq)
 * and returns true if the review prompt milestone has been reached.
 */
export const recordDownloadForReviewPrompt = (kind: 'single' | 'pack'): boolean => {
  const state = loadReviewPromptState();
  if (kind === 'single') {
    state.singleCount += 1;
  } else {
    state.packCount += 1;
  }
  saveReviewPromptState(state);

  if (state.rated || state.dismissed || state.promptCount >= MAX_PROMPTS) {
    return false;
  }
  return state.singleCount >= state.nextSingleTarget || state.packCount >= state.nextPackTarget;
};
