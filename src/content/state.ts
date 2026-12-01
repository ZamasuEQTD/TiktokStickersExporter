/**
 * Encapsulated mutable runtime state for the content script.
 * Centralizing state eliminates scattered module globals and enables clean resets in tests.
 */

export interface RuntimeState {
  isProcessingBatch: boolean;
  isChatScanning: boolean;
  isObserverProcessing: boolean;
  mobileTouchEventsAttached: boolean;
  lastActiveHeader: Element | null;
  userClosedChatMobile: boolean;
  userIntentionallyFocusedInput: boolean;
  suppressAutofocusUntil: number;
  redirectDialogShownThisPage: boolean;
  userDismissedRedirectDialog: boolean;
}

function createInitialState(): RuntimeState {
  return {
    isProcessingBatch: false,
    isChatScanning: false,
    isObserverProcessing: false,
    mobileTouchEventsAttached: false,
    lastActiveHeader: null,
    userClosedChatMobile: false,
    userIntentionallyFocusedInput: false,
    suppressAutofocusUntil: 0,
    redirectDialogShownThisPage: false,
    userDismissedRedirectDialog: false,
  };
}

export const runtimeState: RuntimeState = createInitialState();

export function resetRuntimeState(): void {
  Object.assign(runtimeState, createInitialState());
}
