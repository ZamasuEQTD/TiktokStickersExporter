/**
 * Centralized DOM selectors, extension element IDs, CSS classes, and storage keys.
 */

export const STORAGE_KEYS = {
  downloadedIds: 'tiktok-stickers-downloaded-ids',
  legacyDownloadedPrefix: 'tiktok-sticker-downloaded-',
  chatScanPrefix: 'tiktok-chat-scan-',
  language: 'tiktok-stickers-exporter-lang',
  delay: 'tiktok-stickers-exporter-delay',
  staticFormat: 'tiktok-stickers-exporter-static-format',
  animatedFormat: 'tiktok-stickers-exporter-animated-format',
  cacheEnabled: 'tiktok-stickers-exporter-cache-enabled',
  cacheMaxCount: 'tiktok-stickers-exporter-cache-max-count',
  cacheRetentionDays: 'tiktok-stickers-exporter-cache-retention-days',
  legacyRedirectDismissedAt: 'tt_stickers_redirect_dialog_dismissed_at',
  legacyRedirectShown: 'tt_stickers_redirect_dialog_shown',
} as const;

export const ELEMENT_IDS = {
  modalAnimationsStyle: 'tt-modal-animations-style',
  messagesLayoutStyles: 'tt-messages-layout-styles',
  mobileEnhancementStyles: 'tt-mobile-enhancement-styles',
  scannerSpinStyle: 'tt-scanner-spin-style',
  downloadOptionsOverlay: 'tt-download-options-overlay',
  formatPopover: 'tt-sticker-format-popover',
  cancelScanDialog: 'tt-cancel-scan-dialog',
  expiredStickerDialog: 'tt-expired-sticker-dialog',
  scanningOverlay: 'tt-stickers-scanning-overlay',
  redirectDialog: 'tt-stickers-redirect-dialog',
  inboxMessagesBanner: 'tt-inbox-messages-banner',
  headerButtons: 'tiktok-stickers-exporter-header-btns',
  settingsButton: 'tiktok-stickers-exporter-settings-btn',
  backHomeButton: 'tiktok-stickers-back-home-btn',
} as const;

export const CSS_CLASSES = {
  indivButton: 'tiktok-sticker-indiv-btn',
  viewButton: 'btn-view',
  mobileBackToList: 'btn-mobile-back-to-list',
  chatActiveBody: 'tt-chat-active',
} as const;

export const TIKTOK_SELECTORS = {
  stickerImg: 'img[alt="sticker"]',
  timeSeparator: '[data-e2e="dm-new-time-separator"]',
  chatHeaderStrict: 'div[class*="--DivChatHeader"]',
  chatHeader: 'div[class*="--DivChatHeader"], div[class*="ChatHeader"], [data-e2e="chat-header"]',
  conversationList:
    '[data-e2e="dm-new-conversation-list"], div[class*="DivConversationList"], div[class*="DivMessageDrawerContainer"]',
  conversationRow: 'div[data-conversation-id]',
  activeConversationItem:
    '[class*="ConversationItem"][class*="active"], [class*="ChatRoomItem"][class*="active"], [aria-selected="true"]',
  chatContainerClosest:
    '#main-content-messages, div[class*="DivChatBox"], div[class*="DivChatRoom"], div[class*="DivMessagesContainer"], div[class*="DivChatContainer"]',
  chatMessageElements: 'div[class*="Message"], div[class*="Chat"], div[data-e2e*="chat"]',
  chatScrollCandidates:
    'div[class*="Message"], div[class*="Chat"], div[data-e2e*="chat-item"], img[alt="sticker"]',
  mobileProfileTab: 'a[data-e2e="profile-icon"]',
  desktopLoginIndicator:
    '[data-e2e="nav-login-button"], [data-e2e="top-login-button"], [data-e2e="login-button"], a[href*="/login"]',
  desktopProfile:
    '[data-e2e="nav-profile"], [data-e2e="user-avatar"], [data-e2e="nav-user-profile"]',
  inboxTab: 'div[class*="DivInboxTab"]',
  inboxContent: 'div[class*="DivInboxContentContainer"]',
} as const;
