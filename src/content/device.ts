/**
 * Device detection and responsive pixel scaling helpers.
 */

export const isMobileDevice = (): boolean => {
  // 1. Standard User-Agent mobile indicators (feed, profiles, etc.)
  const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '') || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return true;
  }

  // 2. Hardware detection for physical smartphones where UA is spoofed to desktop on /messages
  const hasTouch =
    typeof navigator !== 'undefined' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
  const minScreenDim =
    typeof window !== 'undefined' && typeof window.screen !== 'undefined'
      ? Math.min(window.screen.width, window.screen.height)
      : 0;
  const isPhoneScreen = minScreenDim > 0 && minScreenDim <= 600;
  if (hasTouch && isPhoneScreen) {
    return true;
  }

  return false;
};

export const createResponsiveScaler = (isMobile: boolean): ((px: number) => string) => {
  const scaleFactor =
    typeof window !== 'undefined' && window.screen?.width
      ? Math.max(1, window.innerWidth / window.screen.width)
      : 1;
  return (px: number) => (isMobile ? `${px * scaleFactor}px` : `${px}px`);
};
