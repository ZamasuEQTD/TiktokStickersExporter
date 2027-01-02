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
  seenHubNewBadge: 'sticky-seen-v2-hub-badge',
  seenClipperNewBadge: 'sticky-seen-v2-clipper-badge',
  reviewPromptState: 'sticky-review-prompt-v1',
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
  sidebarHistoryNavItem: 'tiktok-stickers-exporter-history-nav-item',
  sidebarHistoryButton: 'tiktok-stickers-exporter-history-nav-btn',
  sidebarHistoryTooltip: 'tiktok-stickers-exporter-history-tooltip',
  mobileHeaderActions: 'tiktok-stickers-exporter-mobile-header-actions',
  mobileHistoryButton: 'tiktok-stickers-exporter-mobile-history-btn',
  historyModalOverlay: 'tt-download-history-overlay',
  videoClipperOverlay: 'tt-video-clipper-overlay',
  reviewPromptOverlay: 'tt-review-prompt-overlay',
} as const;

export const CSS_CLASSES = {
  indivButton: 'tiktok-sticker-indiv-btn',
  viewButton: 'btn-view',
  mobileBackToList: 'btn-mobile-back-to-list',
  chatActiveBody: 'tt-chat-active',
  videoClipActionItem: 'tt-video-clip-action-item',
  videoClipActionBtn: 'tt-video-clip-action-btn',
} as const;

export const TIKTOK_SELECTORS = {
  stickerImg: 'img[alt="sticker"]',
  commentMediaImg:
    'img[data-e2e="comment-thumbnail"], img[data-e2e="comment-image"], img[data-e2e="comment-photo"], img[data-e2e="comment-sticker"], img[data-e2e="comment-photo-preview"], img[data-e2e="comment-image-preview"], img[src*="comment-sign"]',
  commentContainer:
    '[data-e2e*="comment"], div[class*="CommentItem"], div[class*="CommentContent"], div[class*="CommentList"]',
  ownModalRoot:
    '[data-tt-exporter-modal="true"], #tt-download-history-overlay, #tt-download-options-overlay, #tt-sticker-format-popover',
  chatExcludedContainers:
    '[data-e2e="dm-new-conversation-list"], div[class*="DivConversationList"], div[class*="DivMessageDrawerContainer"], div[class*="--DivChatHeader"], div[class*="ChatHeader"], [data-e2e="chat-header"]',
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
  sidebarMessagesAnchors:
    'a[href="/messages"], a[href^="/messages?"], [data-e2e="nav-messages"], [data-e2e="nav-message"], [data-e2e="message-icon"]',
  sidebarPrimaryAnchors:
    '[data-e2e="nav-for-you"], [data-e2e="nav-explore"], [data-e2e="nav-following"], [data-e2e="nav-friends"], [data-e2e="nav-live"], [data-e2e="nav-profile"], [data-e2e="nav-upload"], a[href="/explore"], a[href="/following"], a[href="/friends"], a[href="/live"]',
  videoActionShareAnchors: '[data-e2e="share-icon"], [data-e2e="browse-share-group"]',
  videoActionFallbackAnchors:
    '[data-e2e="favorite-icon"], [data-e2e="like-icon"], [data-e2e="browse-favorite-icon"], [data-e2e="browse-like-icon"], [data-e2e="browse-comment-icon"]',
} as const;
