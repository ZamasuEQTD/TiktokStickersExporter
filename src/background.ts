import browser from 'webextension-polyfill';

interface HttpHeader {
  name: string;
  value?: string;
}

interface BeforeSendHeadersDetails {
  url?: string;
  requestHeaders?: HttpHeader[];
}

interface WebRequestApi {
  onBeforeSendHeaders?: {
    addListener: (
      callback: (details: BeforeSendHeadersDetails) => { requestHeaders?: HttpHeader[] },
      filter: { urls: string[] },
      extraInfoSpec: string[]
    ) => void;
  };
}

interface RuntimeMessage {
  action?: string;
}

// Listen for installation
browser.runtime.onInstalled.addListener(() => {
  console.log('Sticky: TikTok Stickers Exporter installed.');
});

// Desktop User-Agent to force desktop layout exclusively on /messages (Firefox Android)
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0';

export const shouldApplyDesktopUA = (details: BeforeSendHeadersDetails): boolean => {
  const url = details.url || '';
  if (url.includes('/messages')) {
    return true;
  }
  const headers = details.requestHeaders || [];
  for (const h of headers) {
    if (h.name.toLowerCase() === 'referer' && (h.value || '').includes('/messages')) {
      return true;
    }
  }
  return false;
};

try {
  const webRequest = (browser as unknown as { webRequest?: WebRequestApi }).webRequest;
  if (webRequest?.onBeforeSendHeaders) {
    webRequest.onBeforeSendHeaders.addListener(
      (details: BeforeSendHeadersDetails) => {
        if (!shouldApplyDesktopUA(details)) {
          return {};
        }

        const headers = details.requestHeaders || [];
        let uaFound = false;
        for (const h of headers) {
          if (h.name.toLowerCase() === 'user-agent') {
            h.value = DESKTOP_UA;
            uaFound = true;
          }
        }
        if (!uaFound) {
          headers.push({ name: 'User-Agent', value: DESKTOP_UA });
        }
        return { requestHeaders: headers };
      },
      { urls: ['*://*.tiktok.com/*'] },
      ['blocking', 'requestHeaders']
    );
  }
} catch (e) {
  console.error('Error al configurar simulación de User-Agent de escritorio:', e);
}

browser.runtime.onMessage.addListener((rawMessage: unknown) => {
  const message = rawMessage as RuntimeMessage | null | undefined;
  if (message?.action === 'openMessagesTab') {
    try {
      void browser.tabs.create({ url: 'https://www.tiktok.com/messages', active: true });
    } catch (e) {
      console.error('Error creating tab:', e);
    }
  }
});
