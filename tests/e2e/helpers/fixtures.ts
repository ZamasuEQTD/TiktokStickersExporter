import zlib from 'zlib';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Generates a deterministic solid-color PNG with a subtle inner border so stickers are visually distinct. */
export function makeTestPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const [r, g, b] = rgb;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      const border = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
      raw[px] = border ? Math.max(0, r - 45) : r;
      raw[px + 1] = border ? Math.max(0, g - 45) : g;
      raw[px + 2] = border ? Math.max(0, b - 45) : b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export const STICKER_URLS = {
  s1: 'https://p16-sign.tiktokcdn.com/stickers/sticker-1.png?x-expires=1893456000',
  s2: 'https://p16-sign.tiktokcdn.com/stickers/sticker-2.png?x-expires=1893456000',
  s3: 'https://p16-sign.tiktokcdn.com/stickers/sticker-3.png?x-expires=1893456000',
  s4: 'https://p16-sign.tiktokcdn.com/stickers/sticker-4.png?x-expires=1893456000',
  staticWebp: 'https://p16-sign.tiktokcdn.com/stickers/static-sample.webp?x-expires=1893456000',
  animatedWebp: 'https://p16-sign.tiktokcdn.com/stickers/animated-sample.webp?x-expires=1893456000',
  avatarAlice: 'https://p16-sign.tiktokcdn.com/avatars/alice.png',
  avatarBob: 'https://p16-sign.tiktokcdn.com/avatars/bob.png',
};

export const STATIC_WEBP_BUFFER = Buffer.from(
  'UklGRpwAAABXRUJQVlA4TJAAAAAvT8ATEBcgEEjyJxh0GIFAksz+VHsIBJL8IUacYf4D7h0wjm0rDcOSUugHIiVQBU1k71om8n5cNxH9Z+S2jSNO23ZdPYJd4rAzGCI2w8HBueAYjQKjm6N7jajw1roTHiKQY0Wg1JiSwZeUOaAI03KG0vH/yGb//rJuLOvLsg4t69Wyri3q37JOLuvpsu5ezWA=',
  'base64'
);

export const ANIMATED_WEBP_BUFFER = Buffer.from(
  'UklGRiQCAABXRUJQVlA4WAoAAAASAAAATwAATwAAQU5JTQYAAAAAAAAAAABBTk1GpgAAAAQAAAQAADgAADgAAGQAAANWUDhMjgAAAC84AA4QFyAQSALaX2Q5AUli/z+HQCBJcskp5z+gewPb2LaivCGkFPsB1BKsgibM9+116fafhmYR/Vfktm2jdI+b9QkgkyRJegAA+WwOt9metiaEEEIIYea1j+HZ6JDP2Zg8cm3RenTH3moFthPrAlsw2TXnT/Oj+/t8jKjMs0y7dEGaIj1SlkkHXxiq/AVBTk1GnAAAAAYAAAQAADgAADgAAGQAAAFWUDhMgwAAAC84AA4QFyAQSALbfsn5n//5D7gJbGPbivKGkFLsB1BLsAqaMN+316XbfxqaRfRfkdu2jdI9btYngEySJOkBAOSzOdxme9qaEEIIIYSZ1z6GZ6NDPmdj8si1RevRHXurFdhOrAtswWTXnD/Nj+7v8zGiMs8y7dIFaYr0SFkmHXxhqPIXAEFOTUamAAAACAAABAAAOAAAOAAAZAAAAFZQOEyOAAAALzgADhAXIBBIAt1uaYFAkvQSUwsJEqr/v5rnP6B/AdvYtqK8IaQU+wHUEqyCJsz37XXp9p+GZhH9V+S2baN0j5v1CSCTJEl6AAD5bA632Z62JoQQQghh5rWP4dnokM/ZmDxybdF6dMfeagW2E+sCWzDZNedP86P7+3yMqMyzTLt0QZoiPVKWSQdfGKr8BQ==',
  'base64'
);

export const STICKER_WEBPS: Record<string, Buffer> = {
  '/stickers/static-sample.webp': STATIC_WEBP_BUFFER,
  '/stickers/animated-sample.webp': ANIMATED_WEBP_BUFFER,
};

export const STICKER_PNGS: Record<string, Buffer> = {
  '/stickers/sticker-1.png': makeTestPng(120, 120, [254, 44, 85]),
  '/stickers/sticker-2.png': makeTestPng(120, 120, [37, 244, 238]),
  '/stickers/sticker-3.png': makeTestPng(120, 120, [255, 195, 0]),
  '/stickers/sticker-4.png': makeTestPng(120, 120, [138, 92, 246]),
  '/avatars/alice.png': makeTestPng(64, 64, [52, 211, 153]),
  '/avatars/bob.png': makeTestPng(64, 64, [96, 165, 250]),
};

export function buildMessagesHtml(options: { includeActiveChat?: boolean } = {}): string {
  const { includeActiveChat = true } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>TikTok Messages</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #121212;
      color: #ffffff;
      font-family: Arial, Helvetica, sans-serif;
      overflow: hidden;
    }
    #app-header {
      height: 52px;
      background: #181818;
      border-bottom: 1px solid #2a2a2a;
      display: flex;
      align-items: center;
      padding: 0 20px;
      font-weight: 700;
    }
    .tiktok-BaseBodyContainer {
      display: flex;
      height: calc(100vh - 52px);
      width: 100%;
    }
    .tiktok-DivSideNavContainer {
      width: 340px;
      flex-shrink: 0;
      background: #1b1b1b;
      border-right: 1px solid #2b2b2b;
      display: flex;
      flex-direction: column;
    }
    .tiktok-DivMessageDrawerContainer {
      display: flex;
      flex-direction: column;
      height: 100%;
      background: #1f1f1f;
    }
    .tiktok-DivHeaderContainer {
      padding: 16px;
      background: #242424;
      border-bottom: 1px solid #333;
      display: flex;
      align-items: center;
    }
    .tiktok-DivHeaderContainer h2 {
      margin: 0;
      font-size: 20px;
    }
    .conversation-list {
      flex: 1;
      overflow-y: auto;
      padding: 8px;
    }
    .conv-card-inner {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 12px;
      width: 240px;
      cursor: pointer;
    }
    .conv-meta {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .conv-name {
      font-weight: 600;
      font-size: 14px;
      color: #fff;
    }
    .conv-preview {
      font-size: 12px;
      color: #999;
      margin-top: 2px;
    }
    #main-content-messages {
      flex: 1;
      display: flex;
      flex-direction: column;
      height: 100%;
      background: #121212;
      min-width: 0;
    }
    .tiktok-100--DivChatHeader {
      height: 64px;
      padding: 0 20px;
      border-bottom: 1px solid #2a2a2a;
      display: flex;
      align-items: center;
      background: #161616;
      flex-shrink: 0;
    }
    .tiktok-100--DivChatHeader a {
      color: #fff;
      text-decoration: none;
      font-weight: 700;
      font-size: 16px;
    }
    .tiktok-DivMessageList {
      flex: 1;
      overflow-y: auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .time-sep {
      text-align: center;
      color: #888;
      font-size: 12px;
      margin: 8px 0;
    }
    .tiktok-DivMessageItem {
      display: flex;
      align-items: flex-start;
      gap: 10px;
    }
    .sticker-wrap {
      display: inline-block;
      width: 120px;
      height: 120px;
      border-radius: 10px;
      overflow: hidden;
    }
    .sticker-wrap img {
      width: 120px;
      height: 120px;
      display: block;
    }
    .text-bubble {
      background: #252525;
      padding: 10px 14px;
      border-radius: 14px;
      font-size: 14px;
      max-width: 340px;
    }
    .chat-composer {
      padding: 12px 16px;
      border-top: 1px solid #2a2a2a;
      display: flex;
      gap: 8px;
      flex-shrink: 0;
    }
    .chat-composer input {
      flex: 1;
      background: #222;
      border: 1px solid #333;
      color: #fff;
      border-radius: 20px;
      padding: 8px 14px;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div id="app-header">TikTok Web</div>
  <div class="tiktok-BaseBodyContainer">
    <div class="tiktok-DivSideNavContainer">
      <div class="tiktok-DivMessageDrawerContainer">
        <div class="tiktok-DivHeaderContainer">
          <h2 class="H2Semibold">Messages</h2>
        </div>
        <div class="conversation-list" data-e2e="dm-new-conversation-list">
          <div data-conversation-id="alice_dev" class="ConversationItem active" role="listitem">
            <div class="conv-card-inner">
              <img class="Avatar" src="${STICKER_URLS.avatarAlice}" alt="Alice" />
              <div class="conv-meta">
                <span class="conv-name">Alice Dev</span>
                <span class="conv-preview">Sent a sticker</span>
              </div>
            </div>
          </div>
          <div data-conversation-id="bob_art" class="ConversationItem" role="listitem">
            <div class="conv-card-inner">
              <button type="button" class="bob-switch-btn" style="display:flex;align-items:center;gap:12px;color:inherit;background:none;border:none;padding:0;text-align:left;cursor:pointer;width:100%;">
                <img class="Avatar" src="${STICKER_URLS.avatarBob}" alt="Bob" />
                <div class="conv-meta">
                  <span class="conv-name">Bob Art</span>
                  <span class="conv-preview">Hey there!</span>
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div id="main-content-messages" class="DivChatContainer">
      ${includeActiveChat ? buildActiveChatInnerHtml() : ''}
    </div>
  </div>
</body>
</html>`;
}

export function buildActiveChatInnerHtml(): string {
  return `
      <div class="tiktok-100--DivChatHeader">
        <a href="/@alice_dev">Alice Dev</a>
      </div>
      <div class="tiktok-DivMessageList" data-e2e="chat-message-list">
        <div class="time-sep" data-e2e="dm-new-time-separator">October 15, 2026 12:26</div>
        <div class="tiktok-DivMessageItem">
          <div class="text-bubble">Check out these stickers from last week</div>
        </div>
        <div class="tiktok-DivMessageItem">
          <div class="sticker-wrap">
            <img alt="sticker" src="${STICKER_URLS.s1}" />
          </div>
        </div>
        <div class="tiktok-DivMessageItem">
          <div class="sticker-wrap">
            <img alt="sticker" src="${STICKER_URLS.s2}" />
          </div>
        </div>
        <div class="tiktok-DivMessageItem">
          <div class="text-bubble">Scroll spacer message 1</div>
        </div>
        <div class="tiktok-DivMessageItem">
          <div class="text-bubble">Scroll spacer message 2</div>
        </div>
        <div class="tiktok-DivMessageItem">
          <div class="text-bubble">Scroll spacer message 3</div>
        </div>
        <div class="time-sep" data-e2e="dm-new-time-separator">Today 14:10</div>
        <div class="tiktok-DivMessageItem">
          <div class="sticker-wrap">
            <img alt="sticker" src="${STICKER_URLS.s3}" />
          </div>
        </div>
        <div class="tiktok-DivMessageItem">
          <div class="sticker-wrap">
            <img alt="sticker" src="${STICKER_URLS.s4}" />
          </div>
        </div>
      </div>
      <div class="chat-composer">
        <input id="chat-message-input" type="text" placeholder="Send a message..." />
      </div>`;
}

export function buildInboxHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>TikTok Inbox</title>
  <style>
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%;
      background: #121212; color: #fff; font-family: Arial, Helvetica, sans-serif;
    }
    .inbox-root { display: flex; flex-direction: column; min-height: 100vh; }
    .inbox-header { padding: 16px; font-size: 18px; font-weight: 700; text-align: center; border-bottom: 1px solid #2a2a2a; }
    .tiktok-DivInboxTab { display: flex; gap: 8px; padding: 12px 16px; }
    .tab-chip { padding: 6px 12px; border-radius: 16px; background: #262626; font-size: 13px; }
    .tiktok-DivInboxContentContainer { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .notif-row { padding: 12px; border-radius: 10px; background: #1c1c1c; font-size: 14px; color: #ccc; }
  </style>
</head>
<body>
  <div class="inbox-root">
    <div class="inbox-header">Inbox</div>
    <div class="tiktok-DivInboxTab">
      <span class="tab-chip">All activity</span>
      <span class="tab-chip">Likes</span>
      <span class="tab-chip">Comments</span>
    </div>
    <div class="tiktok-DivInboxContentContainer">
      <div class="notif-row">Alice liked your video</div>
      <div class="notif-row">Bob started following you</div>
    </div>
  </div>
</body>
</html>`;
}

export function buildHomeHtml(loggedIn: boolean): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>TikTok Home</title>
  <style>
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%;
      background: #000; color: #fff; font-family: Arial, Helvetica, sans-serif;
    }
    .feed { padding: 24px 16px; }
    .search-box { width: 100%; padding: 10px 14px; border-radius: 20px; border: 1px solid #333; background: #1a1a1a; color: #fff; }
    .bottom-nav {
      position: fixed; bottom: 0; left: 0; right: 0; height: 56px;
      background: #121212; border-top: 1px solid #2a2a2a;
      display: flex; align-items: center; justify-content: space-around;
    }
    .bottom-nav a { color: #fff; text-decoration: none; display: flex; align-items: center; gap: 6px; font-size: 13px; }
    .bottom-nav img { width: 28px; height: 28px; border-radius: 50%; }
  </style>
</head>
<body>
  <div class="feed">
    <input id="home-search-input" class="search-box" type="text" placeholder="Search TikTok" />
    <p style="color:#aaa;margin-top:20px;">For You Feed</p>
    ${!loggedIn ? '<button type="button">Log in</button>' : ''}
  </div>
  <nav class="bottom-nav">
    <a href="/">Home</a>
    <a href="/inbox">Inbox</a>
    ${
      loggedIn
        ? `<a data-e2e="profile-icon" href="/@testuser"><img src="${STICKER_URLS.avatarAlice}" alt="Profile" />Profile</a>`
        : `<a data-e2e="profile-icon" href="/login"><svg width="24" height="24"><circle cx="12" cy="12" r="10" fill="#888"/></svg>Profile</a>`
    }
  </nav>
</body>
</html>`;
}

export function buildMessagesHtmlWithSidebar(): string {
  return buildMessagesHtml({ includeActiveChat: true }).replace(
    '<div class="tiktok-DivSideNavContainer">',
    `<div class="tiktok-DivIconRail" style="width:72px;flex-shrink:0;background:#000000;border-right:1px solid #222;display:flex;flex-direction:column;align-items:center;padding:12px 0;gap:6px;">
      <nav class="tiktok-DivMainNavContainer" style="width:72px;display:flex;flex-direction:column;align-items:center;gap:4px;">
        <div class="nav-slot" style="width:100%;height:44px;display:flex;align-items:center;justify-content:center;">
          <a href="/" data-e2e="nav-for-you" aria-label="For You" style="color:#fff;display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>
          </a>
        </div>
        <div class="nav-slot" style="width:100%;height:44px;display:flex;align-items:center;justify-content:center;">
          <a href="/explore" data-e2e="nav-explore" aria-label="Explore" style="color:#fff;display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5"/></svg>
          </a>
        </div>
        <div class="nav-slot" style="width:100%;height:44px;display:flex;align-items:center;justify-content:center;">
          <a href="/messages" data-e2e="nav-messages" aria-label="Messages" style="color:#fe2c55;display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M21 3L3 10.5l7.5 2.8L13.3 21 21 3z"/></svg>
          </a>
        </div>
        <div class="nav-slot" style="width:100%;height:44px;display:flex;align-items:center;justify-content:center;">
          <button type="button" data-e2e="nav-activity" aria-label="Activity" style="background:none;border:none;color:#fff;display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          </button>
        </div>
      </nav>
    </div>
    <div class="tiktok-DivSideNavContainer">`
  );
}
