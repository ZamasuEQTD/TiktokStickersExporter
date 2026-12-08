import browser from 'webextension-polyfill';
import { isMobileDevice } from './content/device';

/**
 * Tiny document_start bridge that injects `pageInterceptor.js` (an extension-packaged
 * web_accessible_resource) into the page MAIN world on Desktop TikTok so feed/detail
 * video JSON responses are captured before TikTok finishes initial hydration.
 */

const SCRIPT_ID = 'sticky-page-interceptor-script';

const injectPageInterceptor = (): void => {
  if (typeof document === 'undefined' || isMobileDevice()) return;
  if (document.getElementById(SCRIPT_ID)) return;

  try {
    const scriptUrl = browser.runtime.getURL('pageInterceptor.js');
    if (!scriptUrl) return;

    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = scriptUrl;
    script.async = false;
    script.onload = () => {
      script.remove();
    };
    script.onerror = () => {
      script.remove();
    };

    const target = document.head || document.documentElement;
    if (target) {
      target.appendChild(script);
    }
  } catch {
    // Ignore in environments without extension runtime API
  }
};

injectPageInterceptor();
