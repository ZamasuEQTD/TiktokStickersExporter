# Privacy Policy for Sticky: TikTok Sticker Downloader

*Last updated: December 2, 2026*

**Sticky: TikTok Sticker Downloader** ("we", "our", or "the extension") is committed to protecting your privacy. This Privacy Policy explains our practices regarding user data.

---

### 1. Data Collection and Usage
**Sticky: TikTok Sticker Downloader does not collect, transmit, store, or sell any personal data.**

- **No Personal Information:** We do not collect names, email addresses, phone numbers, IP addresses, or account credentials.
- **No Browsing History:** We do not monitor, track, or record your web browsing activity.
- **No Telemetry or Analytics:** The extension does not contain third-party tracking tools, analytics SDKs, or advertising networks.

---

### 2. Local Storage & IndexedDB Cache
All data processed by the extension remains strictly on your local device:
- **User Preferences:** Preferred interface language, export formats (WebP, PNG, JPG, GIF), download delay intervals, and cache settings are stored locally via `localStorage`.
- **Download & Chat Scan History:** A local list of sticker identifiers and timestamps is saved in `localStorage` solely to organize stickers by date, detect expired/deleted links, and prevent duplicate downloads.
- **Optional Local Chat Sticker Cache (IndexedDB):** When enabled in Settings (only on `/messages` chats), detected sticker images are cached locally inside your browser's `IndexedDB` (`StickyStickerCacheDB`) so expired or deleted chat stickers remain viewable and downloadable offline. You can configure retention/limits, disable caching, or clear the cache completely at any time from Settings.
- None of this data is ever transmitted to external servers.

---

### 3. Permissions Justification
The extension requests only the minimum necessary permissions required for its functionality:
- `host_permissions (*://*.tiktok.com/*)`: Required solely to detect sticker elements on TikTok chat pages, render the local selection UI, and fetch sticker image data directly from TikTok's CDN for client-side conversion and ZIP packaging.
- `webRequest` & `webRequestBlocking` *(Firefox only)*: Required on Firefox for Android solely to apply a desktop User-Agent on `tiktok.com/messages` so TikTok loads the full messaging interface.

---

### 4. Third-Party Services
The extension does not share any data with third parties. All processing (GIF/PNG/JPG format conversion in local extension Web Workers, ZIP creation, and local caching) occurs 100% client-side within your browser.

---

### 5. Contact
If you have any questions about this Privacy Policy, you can open an issue on GitHub:
https://github.com/ZamasuEQTD/TiktokStickersExporter/issues
