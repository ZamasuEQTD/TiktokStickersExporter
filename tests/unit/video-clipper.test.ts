import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
      sendMessage: vi.fn().mockResolvedValue(null),
      getURL: vi.fn((p: string) => `chrome-extension://mock/${p}`),
    },
    tabs: {
      create: vi.fn(),
    },
  },
}));

const writeAscii = (out: Uint8Array, offset: number, text: string): void => {
  for (let i = 0; i < text.length; i++) {
    out[offset + i] = text.charCodeAt(i) & 0xff;
  }
};

const makeBox = (type: string, ...payloads: Uint8Array[]): Uint8Array => {
  let len = 0;
  for (const p of payloads) len += p.byteLength;
  const out = new Uint8Array(8 + len);
  new DataView(out.buffer).setUint32(0, 8 + len, false);
  writeAscii(out, 4, type);
  let pos = 8;
  for (const p of payloads) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
};

const makeFullBox = (
  type: string,
  version: number,
  flags: number,
  ...payloads: Uint8Array[]
): Uint8Array => {
  const hdr = new Uint8Array(4);
  hdr[0] = version;
  hdr[1] = (flags >>> 16) & 0xff;
  hdr[2] = (flags >>> 8) & 0xff;
  hdr[3] = flags & 0xff;
  return makeBox(type, hdr, ...payloads);
};

/**
 * Builds a minimal, spec-compliant dual-track (H.264 video + AAC audio) MP4 buffer
 * with keyframes every `keyInterval` frames and optional B-frame `ctts` offsets.
 */
const buildSyntheticMp4 = (options: {
  videoFrameCount: number;
  videoFps: number;
  keyInterval: number;
  withCtts?: boolean;
  withAudio?: boolean;
  width?: number;
  height?: number;
}): Uint8Array => {
  const {
    videoFrameCount,
    videoFps,
    keyInterval,
    withCtts = false,
    withAudio = true,
    width = 576,
    height = 1024,
  } = options;

  const vTimescale = 30_000;
  const vDelta = Math.round(vTimescale / videoFps);
  const vDuration = videoFrameCount * vDelta;

  const aTimescale = 48_000;
  const aDelta = 1024;
  const totalSec = videoFrameCount / videoFps;
  const audioFrameCount = withAudio ? Math.ceil((totalSec * aTimescale) / aDelta) : 0;
  const aDuration = audioFrameCount * aDelta;

  // Deterministic tagged sample payloads so we can verify exact byte integrity after trimming
  const vPayloads: Uint8Array[] = [];
  for (let i = 0; i < videoFrameCount; i++) {
    const buf = new Uint8Array(16);
    new DataView(buf.buffer).setUint32(0, 0x56494400 | (i & 0xff), false);
    new DataView(buf.buffer).setUint32(4, i, false);
    vPayloads.push(buf);
  }

  const aPayloads: Uint8Array[] = [];
  for (let i = 0; i < audioFrameCount; i++) {
    const buf = new Uint8Array(12);
    new DataView(buf.buffer).setUint32(0, 0x41554400 | (i & 0xff), false);
    new DataView(buf.buffer).setUint32(4, i, false);
    aPayloads.push(buf);
  }

  const vBytesTotal = vPayloads.reduce((acc, b) => acc + b.byteLength, 0);

  const ftypPayload = new Uint8Array(16);
  writeAscii(ftypPayload, 0, 'isom');
  new DataView(ftypPayload.buffer).setUint32(4, 0x200, false);
  writeAscii(ftypPayload, 8, 'isom');
  writeAscii(ftypPayload, 12, 'mp41');
  const ftyp = makeBox('ftyp', ftypPayload);

  const buildStsd = (fourCC: string): Uint8Array => {
    const entryBody = new Uint8Array(fourCC === 'avc1' ? 78 : 28);
    new DataView(entryBody.buffer).setUint16(6, 1, false);
    if (fourCC === 'avc1') {
      new DataView(entryBody.buffer).setUint16(24, width, false);
      new DataView(entryBody.buffer).setUint16(26, height, false);
      const avcCPayload = new Uint8Array([0x01, 0x64, 0x00, 0x1f, 0xff, 0xe1, 0x00, 0x01, 0x67, 0x01, 0x00, 0x01, 0x68]);
      const avcC = makeBox('avcC', avcCPayload);
      const entry = makeBox(fourCC, entryBody, avcC);
      const count = new Uint8Array(4);
      new DataView(count.buffer).setUint32(0, 1, false);
      return makeFullBox('stsd', 0, 0, count, entry);
    }
    const entry = makeBox(fourCC, entryBody);
    const count = new Uint8Array(4);
    new DataView(count.buffer).setUint32(0, 1, false);
    return makeFullBox('stsd', 0, 0, count, entry);
  };

  const buildTrack = (
    trackId: number,
    handler: 'vide' | 'soun',
    timescale: number,
    duration: number,
    payloads: Uint8Array[],
    delta: number,
    chunkOffset: number
  ): Uint8Array => {
    const tkhdBody = new Uint8Array(80);
    const tv = new DataView(tkhdBody.buffer);
    tv.setUint32(8, trackId, false);
    tv.setUint32(16, Math.round((duration / timescale) * 1000), false);
    if (handler === 'vide') {
      tv.setUint32(72, width << 16, false);
      tv.setUint32(76, height << 16, false);
    } else {
      tv.setUint16(32, 0x0100, false);
    }
    const tkhd = makeFullBox('tkhd', 0, 3, tkhdBody);

    const mdhdBody = new Uint8Array(20);
    const mv = new DataView(mdhdBody.buffer);
    mv.setUint32(8, timescale, false);
    mv.setUint32(12, duration, false);
    mv.setUint16(16, 0x55c4, false);
    const mdhd = makeFullBox('mdhd', 0, 0, mdhdBody);

    const hdlrBody = new Uint8Array(25);
    writeAscii(hdlrBody, 4, handler);
    const hdlr = makeFullBox('hdlr', 0, 0, hdlrBody);

    const mediaHdr =
      handler === 'vide'
        ? makeFullBox('vmhd', 0, 1, new Uint8Array(8))
        : makeFullBox('smhd', 0, 0, new Uint8Array(4));

    const stsd = buildStsd(handler === 'vide' ? 'avc1' : 'mp4a');

    const sttsBody = new Uint8Array(12);
    const sttsv = new DataView(sttsBody.buffer);
    sttsv.setUint32(0, 1, false);
    sttsv.setUint32(4, payloads.length, false);
    sttsv.setUint32(8, delta, false);
    const stts = makeFullBox('stts', 0, 0, sttsBody);

    const stblChildren: Uint8Array[] = [stsd, stts];

    if (handler === 'vide' && withCtts) {
      const cttsBody = new Uint8Array(4 + payloads.length * 8);
      const cv = new DataView(cttsBody.buffer);
      cv.setUint32(0, payloads.length, false);
      for (let i = 0; i < payloads.length; i++) {
        cv.setUint32(4 + i * 8, 1, false);
        cv.setInt32(8 + i * 8, i % 2 === 0 ? delta : 0, false);
      }
      stblChildren.push(makeFullBox('ctts', 1, 0, cttsBody));
    }

    if (handler === 'vide') {
      const syncs: number[] = [];
      for (let i = 0; i < payloads.length; i += keyInterval) {
        syncs.push(i + 1);
      }
      const stssBody = new Uint8Array(4 + syncs.length * 4);
      const ssv = new DataView(stssBody.buffer);
      ssv.setUint32(0, syncs.length, false);
      syncs.forEach((s, idx) => ssv.setUint32(4 + idx * 4, s, false));
      stblChildren.push(makeFullBox('stss', 0, 0, stssBody));
    }

    const stscBody = new Uint8Array(16);
    const scv = new DataView(stscBody.buffer);
    scv.setUint32(0, 1, false);
    scv.setUint32(4, 1, false);
    scv.setUint32(8, payloads.length, false);
    scv.setUint32(12, 1, false);
    const stsc = makeFullBox('stsc', 0, 0, stscBody);

    const stszBody = new Uint8Array(8 + payloads.length * 4);
    const szv = new DataView(stszBody.buffer);
    szv.setUint32(0, 0, false);
    szv.setUint32(4, payloads.length, false);
    payloads.forEach((p, idx) => szv.setUint32(8 + idx * 4, p.byteLength, false));
    const stsz = makeFullBox('stsz', 0, 0, stszBody);

    const stcoBody = new Uint8Array(8);
    const cov = new DataView(stcoBody.buffer);
    cov.setUint32(0, 1, false);
    cov.setUint32(4, chunkOffset, false);
    const stco = makeFullBox('stco', 0, 0, stcoBody);

    stblChildren.push(stsc, stsz, stco);
    const stbl = makeBox('stbl', ...stblChildren);
    const minf = makeBox('minf', mediaHdr, stbl);
    const mdia = makeBox('mdia', mdhd, hdlr, minf);
    return makeBox('trak', tkhd, mdia);
  };

  const buildMoov = (vOff: number, aOff: number): Uint8Array => {
    const mvhdBody = new Uint8Array(96);
    const mv = new DataView(mvhdBody.buffer);
    mv.setUint32(8, 1000, false);
    mv.setUint32(12, Math.round(totalSec * 1000), false);
    mv.setUint32(92, withAudio ? 3 : 2, false);
    const mvhd = makeFullBox('mvhd', 0, 0, mvhdBody);
    const vTrak = buildTrack(1, 'vide', vTimescale, vDuration, vPayloads, vDelta, vOff);
    const tracks = [vTrak];
    if (withAudio) {
      tracks.push(buildTrack(2, 'soun', aTimescale, aDuration, aPayloads, aDelta, aOff));
    }
    return makeBox('moov', mvhd, ...tracks);
  };

  const dummyMoov = buildMoov(0, 0);
  const mdatDataStart = ftyp.byteLength + dummyMoov.byteLength + 8;
  const finalMoov = buildMoov(mdatDataStart, mdatDataStart + vBytesTotal);
  const mdat = makeBox('mdat', ...vPayloads, ...aPayloads);

  const out = new Uint8Array(ftyp.byteLength + finalMoov.byteLength + mdat.byteLength);
  let pos = 0;
  out.set(ftyp, pos);
  pos += ftyp.byteLength;
  out.set(finalMoov, pos);
  pos += finalMoov.byteLength;
  out.set(mdat, pos);
  return out;
};

describe('mp4Trimmer (zero-dependency ISO BMFF trimmer)', () => {
  it('probes and trims a dual-track MP4 with audio intact and faststart moov before mdat', async () => {
    const { probeMp4Bytes, trimMp4Bytes } = await import('../../src/content/mp4Trimmer');
    const source = buildSyntheticMp4({
      videoFrameCount: 150, // 5.0 seconds @ 30fps
      videoFps: 30,
      keyInterval: 30, // keyframe every 1.0s
      withCtts: true,
      withAudio: true,
      width: 576,
      height: 1024,
    });

    const probe = probeMp4Bytes(source);
    expect(probe.hasVideo).toBe(true);
    expect(probe.hasAudio).toBe(true);
    expect(probe.width).toBe(576);
    expect(probe.height).toBe(1024);
    expect(probe.videoCodec).toBe('avc1');
    expect(probe.durationSec).toBeCloseTo(5.0, 1);

    const trimmed = trimMp4Bytes(source, {
      startSec: 1.5,
      endSec: 3.5,
      includeAudio: true,
    });

    expect(trimmed.hasAudio).toBe(true);
    expect(trimmed.clipDurationSec).toBeCloseTo(2.0, 2);
    expect(trimmed.videoSampleCount).toBeGreaterThan(60); // Rewound to keyframe at 1.0s
    expect(trimmed.audioSampleCount).toBeGreaterThan(80);
    expect(trimmed.bytes.byteLength).toBeLessThan(source.byteLength);

    // Verify faststart layout: ftyp -> moov -> mdat
    const ascii = (start: number, len: number) =>
      String.fromCharCode(...trimmed.bytes.slice(start, start + len));
    expect(ascii(4, 4)).toBe('ftyp');
    const ftypSize = new DataView(trimmed.bytes.buffer).getUint32(0, false);
    expect(ascii(ftypSize + 4, 4)).toBe('moov');
    const moovSize = new DataView(trimmed.bytes.buffer).getUint32(ftypSize, false);
    expect(ascii(ftypSize + moovSize + 4, 4)).toBe('mdat');

    // Verify trimmed output re-probes cleanly and retains video + audio
    const reProbe = probeMp4Bytes(trimmed.bytes);
    expect(reProbe.hasVideo).toBe(true);
    expect(reProbe.hasAudio).toBe(true);
    expect(reProbe.width).toBe(576);
    expect(reProbe.height).toBe(1024);

    // Verify first sample in mdat is keyframe #30 (0x5649441e, index=30)
    const mdatPayloadPos = ftypSize + moovSize + 8;
    const view = new DataView(trimmed.bytes.buffer);
    expect(view.getUint32(mdatPayloadPos, false)).toBe(0x56494400 | 30);
    expect(view.getUint32(mdatPayloadPos + 4, false)).toBe(30);
  });

  it('strips the audio track cleanly when includeAudio is false', async () => {
    const { probeMp4Bytes, trimMp4Bytes } = await import('../../src/content/mp4Trimmer');
    const source = buildSyntheticMp4({
      videoFrameCount: 90,
      videoFps: 30,
      keyInterval: 30,
      withAudio: true,
    });

    const trimmed = trimMp4Bytes(source, {
      startSec: 0.5,
      endSec: 2.0,
      includeAudio: false,
    });

    expect(trimmed.hasAudio).toBe(false);
    expect(trimmed.audioSampleCount).toBe(0);
    const reProbe = probeMp4Bytes(trimmed.bytes);
    expect(reProbe.hasVideo).toBe(true);
    expect(reProbe.hasAudio).toBe(false);
  });

  it('extracts a linear WebCodecs VideoDecoder feed plan with avcC codec string and keyframes', async () => {
    const { extractMp4VideoDecoderTrack } = await import('../../src/content/mp4Trimmer');
    const { tryExportVideoRangeToGifWebCodecs, tryExportVideoRangeToWebmWebCodecs } = await import(
      '../../src/content/webCodecsClipExport'
    );

    const source = buildSyntheticMp4({
      videoFrameCount: 150,
      videoFps: 30,
      keyInterval: 30,
      withCtts: true,
      withAudio: true,
      width: 576,
      height: 1024,
    });

    const plan = extractMp4VideoDecoderTrack(source, 1.5, 3.5);
    expect(plan).not.toBeNull();
    expect(plan!.codec).toBe('avc1.64001f');
    expect(plan!.description?.byteLength).toBeGreaterThanOrEqual(7);
    expect(plan!.displayWidth).toBe(576);
    expect(plan!.displayHeight).toBe(1024);
    expect(plan!.rotationDeg).toBe(0);
    expect(plan!.samples[0].isKey).toBe(true);
    expect(plan!.keyframeIndices.length).toBeGreaterThanOrEqual(2);

    // In jsdom (no WebCodecs APIs), both fast paths cleanly return null so callers fall back
    expect(
      await tryExportVideoRangeToGifWebCodecs(source, {
        startSec: 1.5,
        endSec: 3.5,
        includeAudio: false,
      })
    ).toBeNull();
    expect(
      await tryExportVideoRangeToWebmWebCodecs(source, {
        startSec: 1.5,
        endSec: 3.5,
        includeAudio: true,
      })
    ).toBeNull();
  });

  it('muxes re-encoded H.264 video with stream-copied source audio into a faststart MP4', async () => {
    const { muxReencodedVideoWithSourceAudioMp4, probeMp4Bytes } = await import(
      '../../src/content/mp4Trimmer'
    );
    const source = buildSyntheticMp4({
      videoFrameCount: 90,
      videoFps: 30,
      keyInterval: 30,
      withAudio: true,
      width: 720,
      height: 1280,
    });

    const avcC = new Uint8Array([0x01, 0x42, 0x00, 0x1f, 0xff, 0xe1, 0x00, 0x01, 0x67, 0x01, 0x00, 0x01, 0x68]);
    const muxedWithAudio = muxReencodedVideoWithSourceAudioMp4(source, {
      width: 480,
      height: 854,
      avcC,
      videoSamples: [
        { data: new Uint8Array([0, 0, 0, 4, 0x65, 1, 2, 3]), durationUs: 33_333, isKeyFrame: true },
        { data: new Uint8Array([0, 0, 0, 4, 0x41, 4, 5, 6]), durationUs: 33_333, isKeyFrame: false },
      ],
      startSec: 0.5,
      endSec: 2.0,
      includeAudio: true,
    });

    const probed = probeMp4Bytes(muxedWithAudio);
    expect(probed.hasVideo).toBe(true);
    expect(probed.hasAudio).toBe(true);
    expect(probed.width).toBe(480);
    expect(probed.height).toBe(854);
    expect(probed.videoCodec).toBe('avc1');

    const muxedMuted = muxReencodedVideoWithSourceAudioMp4(source, {
      width: 360,
      height: 640,
      avcC,
      videoSamples: [
        { data: new Uint8Array([0, 0, 0, 4, 0x65, 1, 2, 3]), durationUs: 33_333, isKeyFrame: true },
      ],
      startSec: 0.5,
      endSec: 2.0,
      includeAudio: false,
    });
    const probedMuted = probeMp4Bytes(muxedMuted);
    expect(probedMuted.hasVideo).toBe(true);
    expect(probedMuted.hasAudio).toBe(false);
    expect(probedMuted.width).toBe(360);
    expect(probedMuted.height).toBe(640);
  });
});

describe('videoMetaExtract (TikTok JSON & URL prioritization)', () => {
  it('extracts video entries and prioritizes H.264 *.tiktok.com URLs over HEVC/DASH/downloadAddr', async () => {
    const { extractVideoEntriesFromHtml, extractVideoIdFromString } = await import(
      '../../src/content/videoMetaExtract'
    );

    expect(extractVideoIdFromString('xgwrapper-0-7714468030234905864')).toBe('7714468030234905864');
    expect(extractVideoIdFromString('https://www.tiktok.com/@emily/video/7714468030234905864')).toBe(
      '7714468030234905864'
    );

    const payload = {
      __DEFAULT_SCOPE__: {
        'webapp.video-detail': {
          itemInfo: {
            itemStruct: {
              id: '7714468030234905864',
              desc: 'Test clip',
              author: { uniqueId: 'emily' },
              video: {
                duration: 19,
                width: 576,
                height: 1024,
                codecType: 'h265_hvc1',
                playAddr: 'https://v16-webapp-prime.tiktok.com/video/tos/useast/hevc-play/?mime_type=video_mp4&tk=tt_chain_token',
                downloadAddr: 'https://v16-webapp-prime.tiktok.com/video/tos/useast/watermarked/?mime_type=video_mp4',
                bitrateInfo: [
                  {
                    CodecType: 'h265_hvc1',
                    Format: 'mp4',
                    Bitrate: 1_500_000,
                    PlayAddr: {
                      UrlList: [
                        'https://v16-webapp-prime.tiktok.com/video/tos/useast/media-video-hvc1/?mime_type=video_mp4',
                      ],
                    },
                  },
                  {
                    CodecType: 'h264',
                    GearName: 'normal_540_0',
                    Format: 'mp4',
                    Bitrate: 1_200_000,
                    PlayAddr: {
                      Width: 576,
                      Height: 1024,
                      UrlList: [
                        'https://v16m.tiktokcdn.com/video/tos/useast/h264-cdn/?mime_type=video_mp4',
                        'https://v16-webapp-prime.tiktok.com/video/tos/useast/h264-prime-540/?mime_type=video_mp4&tk=tt_chain_token',
                      ],
                    },
                  },
                  {
                    CodecType: 'h264',
                    GearName: 'normal_1080_0',
                    Format: 'mp4',
                    Bitrate: 2_800_000,
                    PlayAddr: {
                      Width: 1080,
                      Height: 1920,
                      UrlList: [
                        'https://v16-webapp-prime.tiktok.com/video/tos/useast/h264-prime-1080/?mime_type=video_mp4&tk=tt_chain_token',
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      },
    };

    const html = `<html><head><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(payload)}</script></head><body></body></html>`;
    const entries = extractVideoEntriesFromHtml(html);

    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('7714468030234905864');
    expect(entries[0].author).toBe('emily');
    expect(entries[0].durationSec).toBe(19);
    // Highest-resolution H.264 on *.tiktok.com (1080p) must rank #1 over 540p & HEVC/DASH
    expect(entries[0].h264Urls[0]).toContain('v16-webapp-prime.tiktok.com/video/tos/useast/h264-prime-1080/');
    expect(entries[0].urls[0]).toContain('v16-webapp-prime.tiktok.com/video/tos/useast/h264-prime-1080/');
  });
});

describe('videoClipButton & videoClipperModal (Desktop-only UI)', () => {
  const originalUa = navigator.userAgent;
  const originalScreen = window.screen;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    window.history.pushState({}, '', '/explore');
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      configurable: true,
    });
    Object.defineProperty(window, 'screen', {
      value: { width: 1280, height: 800 },
      configurable: true,
    });
  });

  afterEach(async () => {
    const { closeVideoClipperModal } = await import('../../src/content/ui/videoClipperModal');
    closeVideoClipperModal();
    Object.defineProperty(navigator, 'userAgent', {
      value: originalUa,
      configurable: true,
    });
    Object.defineProperty(window, 'screen', {
      value: originalScreen,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it('injects Clip button into desktop TikTok right action bar (never on /messages or mobile)', async () => {
    const { syncVideoClipButtons } = await import('../../src/content/ui/videoClipButton');

    document.body.innerHTML = `
      <article>
        <div id="xgwrapper-0-7714468030234905864">
          <video></video>
        </div>
        <section id="action-bar" style="display:flex; flex-direction:column;">
          <button><span data-e2e="like-icon"></span><strong>95.8K</strong></button>
          <button><span data-e2e="comment-icon"></span><strong>315</strong></button>
          <button><span data-e2e="favorite-icon"></span><strong>5530</strong></button>
          <button id="share-btn"><span data-e2e="share-icon"></span><strong>31K</strong></button>
        </section>
      </article>
    `;

    const onOpen = vi.fn();
    syncVideoClipButtons(onOpen);
    syncVideoClipButtons(onOpen); // idempotent

    const buttons = document.querySelectorAll('[data-tt-video-clip-btn="true"]');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].previousElementSibling?.id).toBe('share-btn');

    (buttons[0] as HTMLButtonElement).click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].videoId).toBe('7714468030234905864');

    // On /messages, clip button must be removed
    window.history.pushState({}, '', '/messages');
    syncVideoClipButtons(onOpen);
    expect(document.querySelectorAll('[data-tt-video-clip-btn="true"]')).toHaveLength(0);

    // On mobile UA, clip button must never be injected
    window.history.pushState({}, '', '/explore');
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0',
      configurable: true,
    });
    syncVideoClipButtons(onOpen);
    expect(document.querySelectorAll('[data-tt-video-clip-btn="true"]')).toHaveLength(0);
  });

  it('injects inline Sticker button next to Copy link in TikTok Browse / Video Detail modal', async () => {
    const { syncVideoClipButtons } = await import('../../src/content/ui/videoClipButton');

    window.history.pushState({}, '', '/@te.amo.emily52/video/7714012345678901234');
    document.body.innerHTML = `
      <div role="dialog">
        <div>
          <div id="xgwrapper-2-7714012345678901234">
            <video></video>
          </div>
        </div>
        <div>
          <div id="browse-actions-wrapper">
            <div id="browse-action-row" style="display:flex; flex-direction:row;">
              <div style="display:flex; flex-direction:row;">
                <button><span data-e2e="browse-like-icon"></span><strong>96.4K</strong></button>
                <button><span data-e2e="browse-comment-icon"></span><strong>315</strong></button>
                <button><span data-e2e="browse-favorite-icon"></span><strong>5552</strong></button>
              </div>
              <div data-e2e="browse-share-group" style="display:flex; flex-direction:row;">
                <a data-e2e="video-share-repost"></a>
                <button aria-label="Share"></button>
              </div>
            </div>
            <div id="copy-link-row" style="display:flex; flex-direction:row;">
              <p data-e2e="browse-video-link">https://www.tiktok.com/@te.amo.emily52/video/7714012345678901234</p>
              <button id="copy-btn" data-e2e="browse-copy">Copy link</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const onOpen = vi.fn();
    syncVideoClipButtons(onOpen);
    syncVideoClipButtons(onOpen); // idempotent

    const buttons = document.querySelectorAll('[data-tt-video-clip-btn="true"]');
    expect(buttons).toHaveLength(1);
    const btn = buttons[0] as HTMLButtonElement;
    expect(btn.dataset.layout).toBe('browse-inline');
    expect(btn.previousElementSibling?.id).toBe('copy-btn');
    expect(document.querySelector('#browse-action-row [data-tt-video-clip-btn="true"]')).toBeNull();

    btn.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].videoId).toBe('7714012345678901234');
    expect(onOpen.mock.calls[0][0].videoEl).toBe(document.querySelector('video'));
  });

  it('opens modal, adjusts range via handles, toggles audio/formats, and exports clip', async () => {
    const { showVideoClipperModal } = await import('../../src/content/ui/videoClipperModal');
    const mp4Bytes = buildSyntheticMp4({
      videoFrameCount: 150,
      videoFps: 30,
      keyInterval: 30,
      withAudio: true,
    });

    const bgVideo = document.createElement('video');
    const pauseSpy = vi.spyOn(bgVideo, 'pause').mockImplementation(() => undefined);
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-clip');

    const exportMock = vi.fn(async (_loaded, opts) => {
      opts.onProgress?.(1);
      return {
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' }),
        ext: opts.format,
        filename: `clip.${opts.format}`,
      };
    });
    const exportFrameMock = vi.fn(async (_videoEl, _loaded, opts) => ({
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      ext: opts.format,
      filename: `frame.${opts.format}`,
    }));

    showVideoClipperModal(
      {
        actionBar: document.createElement('div'),
        videoEl: bgVideo,
        videoId: '7714468030234905864',
        videoPageUrl: null,
        directVideoUrl: null,
      },
      {
        loadVideo: async () => ({
          videoId: '7714468030234905864',
          author: 'emily',
          desc: 'Clip test',
          mp4Bytes,
          objectUrl: 'blob:source-video',
          fallbackVideoEl: bgVideo,
          durationSec: 10,
          width: 576,
          height: 1024,
          hasAudio: true,
          sourceMode: 'mp4-bytes',
        }),
        exportClip: exportMock,
        exportFrame: exportFrameMock,
      }
    );

    expect(pauseSpy).toHaveBeenCalledTimes(1);

    // Wait for async loadVideo promise to resolve and render editor
    await vi.waitFor(() => {
      expect(document.querySelector('[data-tt-clip-save-btn="true"]')).not.toBeNull();
    });

    const startHandle = document.querySelector('[data-handle="start"]') as HTMLDivElement;
    const endHandle = document.querySelector('[data-handle="end"]') as HTMLDivElement;
    const sidebar = document.querySelector('[data-tt-clip-sidebar="true"]') as HTMLDivElement;
    const resGroup = document.querySelector('[data-tt-clip-resolution-group="true"]') as HTMLDivElement;
    const audioSwitch = document.querySelector('[role="switch"]') as HTMLButtonElement;
    const gifBtn = document.querySelector('[data-format="gif"]') as HTMLButtonElement;
    const mp4Btn = document.querySelector('[data-format="mp4"]') as HTMLButtonElement;
    const saveBtn = document.querySelector('[data-tt-clip-save-btn="true"]') as HTMLButtonElement;

    // 2-column Studio sidebar is visible immediately with MP4 selected; Resolution section is hidden when only 1 option exists
    expect(sidebar).not.toBeNull();
    expect(mp4Btn.dataset.selected).toBe('true');
    expect((resGroup.parentElement as HTMLElement).style.display).toBe('none');

    // Nudge start +2s (Shift+ArrowRight twice) and end -3s (Shift+ArrowLeft 3 times)
    startHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
    startHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
    endHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true }));
    endHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true }));
    endHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true }));

    // Switch to GIF disables audio switch and reveals FPS & Resolution options
    gifBtn.click();
    expect(audioSwitch.disabled).toBe(true);
    expect(audioSwitch.getAttribute('aria-checked')).toBe('false');
    const fps8Btn = document.querySelector('[data-gif-fps="8"]') as HTMLButtonElement;
    const res360Btn = document.querySelector('[data-resolution="360"]') as HTMLButtonElement;
    expect(fps8Btn).not.toBeNull();
    expect(res360Btn).not.toBeNull();
    fps8Btn.click();
    res360Btn.click();
    expect(gifBtn.dataset.selected).toBe('true');
    expect(fps8Btn.dataset.selected).toBe('true');
    saveBtn.click();
    await vi.waitFor(() => {
      expect(exportMock).toHaveBeenCalledTimes(1);
    });
    expect(exportMock.mock.calls[0][1]).toMatchObject({
      format: 'gif',
      startSec: 2,
      endSec: 7,
      includeAudio: false,
      fps: 8,
      maxShortSide: 360,
    });

    // Switching back to MP4 re-enables audio switch; toggle it off (muted MP4 at Original resolution)
    mp4Btn.click();
    expect(audioSwitch.disabled).toBe(false);
    expect(audioSwitch.getAttribute('aria-checked')).toBe('true');
    audioSwitch.click();
    expect(audioSwitch.getAttribute('aria-checked')).toBe('false');

    // Save muted MP4 clip [2.0s, 7.0s]
    saveBtn.click();
    await vi.waitFor(() => {
      expect(exportMock).toHaveBeenCalledTimes(2);
    });
    expect(exportMock.mock.calls[1][1]).toMatchObject({
      format: 'mp4',
      startSec: 2,
      endSec: 7,
      includeAudio: false,
      maxShortSide: null,
    });

    // Switch to Photo mode inside popover -> shows single-frame scrubber, enables Crop even without H.264, exports PNG frame
    const photoModeBtn = document.querySelector('[data-editor-mode="photo"]') as HTMLButtonElement;
    const frameTrack = document.querySelector('[data-tt-clip-frame-track="true"]') as HTMLDivElement;
    const frameHandle = document.querySelector('[data-handle="frame"]') as HTMLDivElement;
    const cropBtn = document.querySelector('[data-tt-clip-crop-btn="true"]') as HTMLButtonElement;
    photoModeBtn.click();
    expect(frameTrack.style.display).toBe('block');
    expect(cropBtn.disabled).toBe(false);
    frameHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
    (document.querySelector('[data-frame-format="png"]') as HTMLButtonElement).click();
    expect(
      (document.querySelector('[data-frame-format="png"]') as HTMLButtonElement).dataset.selected
    ).toBe('true');
    saveBtn.click();
    await vi.waitFor(() => {
      expect(exportFrameMock).toHaveBeenCalledTimes(1);
    });
    expect(exportFrameMock.mock.calls[0][2]).toMatchObject({
      format: 'png',
      maxShortSide: null,
      crop: null,
    });
    expect(createUrlSpy).toHaveBeenCalled();

    // Pressing Escape closes modal and revokes objectUrl
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('[data-tt-video-clipper-modal="true"]')).toBeNull();
    expect(revokeSpy).toHaveBeenCalledWith('blob:source-video');
  });

  it('normalizes spatial crop boxes and toggles Crop Mode hiding/restoring UI', async () => {
    const { normalizeCropRect, resolveCropPixelBox } = await import(
      '../../src/content/webCodecsClipExport'
    );
    expect(normalizeCropRect(null)).toBeNull();
    expect(normalizeCropRect({ x: 0, y: 0, w: 1, h: 1 })).toBeNull();

    const norm = normalizeCropRect({ x: 0.2, y: 0.25, w: 0.5, h: 0.5 });
    expect(norm).not.toBeNull();
    const px = resolveCropPixelBox(576, 1024, norm);
    expect(px.isCropped).toBe(true);
    expect(px.sw % 2).toBe(0);
    expect(px.sh % 2).toBe(0);
    expect(px.sw).toBeCloseTo(288, 0);
    expect(px.sh).toBeCloseTo(512, 0);

    const { showVideoClipperModal } = await import('../../src/content/ui/videoClipperModal');
    const mp4Bytes = buildSyntheticMp4({
      videoFrameCount: 90,
      videoFps: 30,
      keyInterval: 30,
      withAudio: true,
    });
    const bgVideo = document.createElement('video');
    vi.spyOn(bgVideo, 'pause').mockImplementation(() => undefined);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-cropped');

    const exportMock = vi.fn(async (_loaded, opts) => ({
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/gif' }),
      ext: opts.format,
      filename: `clip.${opts.format}`,
    }));

    showVideoClipperModal(
      {
        actionBar: document.createElement('div'),
        videoEl: bgVideo,
        videoId: '7714468030234905864',
        videoPageUrl: null,
        directVideoUrl: null,
      },
      {
        loadVideo: async () => ({
          videoId: '7714468030234905864',
          author: 'emily',
          desc: 'Crop UI test',
          mp4Bytes,
          objectUrl: 'blob:source-video',
          fallbackVideoEl: bgVideo,
          durationSec: 6,
          width: 576,
          height: 1024,
          hasAudio: true,
          sourceMode: 'mp4-bytes',
        }),
        exportClip: exportMock,
      }
    );

    await vi.waitFor(() => {
      expect(document.querySelector('[data-tt-clip-crop-btn="true"]')).not.toBeNull();
    });

    const cropBtn = document.querySelector('[data-tt-clip-crop-btn="true"]') as HTMLButtonElement;
    const saveBtn = document.querySelector('[data-tt-clip-save-btn="true"]') as HTMLButtonElement;
    const sidebar = document.querySelector('[data-tt-clip-sidebar="true"]') as HTMLDivElement;
    const resGroup = document.querySelector('[data-tt-clip-resolution-group="true"]') as HTMLDivElement;
    const mp4Btn = document.querySelector('[data-format="mp4"]') as HTMLButtonElement;
    const gifBtn = document.querySelector('[data-format="gif"]') as HTMLButtonElement;
    // Save button lives in the right sidebar, and Resolution section stays hidden on MP4 when no other tiers exist
    expect(sidebar.contains(saveBtn)).toBe(true);
    expect((resGroup.parentElement as HTMLElement).style.display).toBe('none');

    // In jsdom (no WebCodecs H.264 encoder), Crop button is auto-disabled on MP4 and enabled on GIF/WebM
    expect(cropBtn.disabled).toBe(true);
    gifBtn.click();
    expect(cropBtn.disabled).toBe(false);

    const bottomOverlay = document.querySelector('[data-tt-clip-bottom-overlay="true"]') as HTMLDivElement;
    const cropLayer = document.querySelector('[data-tt-clip-crop-layer="true"]') as HTMLDivElement;
    const cropBox = document.querySelector('[data-tt-clip-crop-box="true"]') as HTMLDivElement;
    const cropHud = document.querySelector('[data-tt-clip-crop-hud="true"]') as HTMLDivElement;
    const cropPreview = document.querySelector('[data-tt-clip-crop-preview="true"]') as HTMLDivElement;
    const squareBtn = document.querySelector('[data-crop-aspect="1:1"]') as HTMLButtonElement;
    const doneBtn = document.querySelector('[data-tt-clip-crop-done="true"]') as HTMLButtonElement;

    // 1. Entering Crop Mode hides bottom transport bar, shows NO default crop, and keeps Done always visible
    cropBtn.click();
    expect(bottomOverlay.style.display).toBe('none');
    expect(cropLayer.style.display).toBe('block');
    expect(cropHud.style.display).toBe('block');
    expect(cropHud.dataset.hidden).toBe('false');
    expect(cropBox.style.display).toBe('none');
    expect(doneBtn.style.display).not.toBe('none');
    expect(document.querySelector('[data-tt-clip-crop-reset="true"]')).toBeNull();
    expect(squareBtn.dataset.active).toBe('false');

    // Confirming Done without drawing anything exits Crop Mode with no crop applied
    doneBtn.click();
    expect(bottomOverlay.style.display).toBe('flex');
    expect(cropBtn.dataset.active).toBe('false');
    expect(cropPreview.style.display).toBe('none');

    // 2. Pressing Escape exits Crop Mode without closing modal and leaves crop unset
    cropBtn.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('[data-tt-video-clipper-modal="true"]')).not.toBeNull();
    expect(bottomOverlay.style.display).toBe('flex');
    expect(cropBtn.dataset.active).toBe('false');
    expect(cropPreview.style.display).toBe('none');

    // 3. Re-enter Crop Mode, click 1:1 -> turns pink/active and immediately places centered 1:1 square
    cropBtn.click();
    squareBtn.click();
    expect(squareBtn.dataset.active).toBe('true');
    expect(cropBox.style.display).toBe('block');

    // Dragging/resizing hides HUD while active and restores it on pointerup
    vi.spyOn(cropLayer, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 288,
      height: 512,
      right: 288,
      bottom: 512,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const PointerEv = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
    cropLayer.dispatchEvent(new PointerEv('pointerdown', { clientX: 40, clientY: 80, bubbles: true }));
    window.dispatchEvent(new PointerEv('pointermove', { clientX: 200, clientY: 240, bubbles: true }));
    expect(cropHud.dataset.hidden).toBe('true');
    expect(cropBox.style.display).toBe('block');
    window.dispatchEvent(new PointerEv('pointerup', { clientX: 200, clientY: 240, bubbles: true }));
    expect(cropHud.dataset.hidden).toBe('false');

    doneBtn.click();

    expect(bottomOverlay.style.display).toBe('flex');
    expect(cropBtn.dataset.active).toBe('true');
    expect(cropPreview.style.display).toBe('block');

    // Export passes square normalized crop rectangle matching 576x1024 aspect
    saveBtn.click();
    await vi.waitFor(() => {
      expect(exportMock).toHaveBeenCalledTimes(1);
    });
    const passedCrop = exportMock.mock.calls[0][1].crop;
    expect(passedCrop).not.toBeNull();
    const croppedPx = resolveCropPixelBox(576, 1024, passedCrop);
    expect(Math.abs(croppedPx.sw - croppedPx.sh)).toBeLessThanOrEqual(2);

    // Switching back to MP4 when unsupported disables Crop button and hides preview mask cleanly
    mp4Btn.click();
    expect(cropBtn.disabled).toBe(true);
    expect(cropBtn.dataset.active).toBe('false');
    expect(cropPreview.style.display).toBe('none');
    gifBtn.click();
    expect(cropBtn.disabled).toBe(false);
    expect(cropBtn.dataset.active).toBe('true');

    // 4. Re-enter Crop Mode and click top-left chevron-left cancel -> exits Crop Mode keeping active crop intact
    cropBtn.click();
    expect(bottomOverlay.style.display).toBe('none');
    expect(cropBox.style.display).toBe('block');
    (document.querySelector('[data-tt-clip-crop-cancel="true"]') as HTMLButtonElement).click();
    expect(bottomOverlay.style.display).toBe('flex');
    expect(cropBtn.dataset.active).toBe('true');

    // 5. Re-enter Crop Mode, tap dimmed backdrop outside box to clear selection, then click Done -> clears crop
    cropBtn.click();
    cropLayer.dispatchEvent(new PointerEv('pointerdown', { clientX: 5, clientY: 5, bubbles: true }));
    window.dispatchEvent(new PointerEv('pointerup', { clientX: 5, clientY: 5, bubbles: true }));
    expect(cropBox.style.display).toBe('none');
    expect(doneBtn.style.display).not.toBe('none');
    doneBtn.click();
    expect(cropBtn.dataset.active).toBe('false');
    expect(cropPreview.style.display).toBe('none');
  });

  it('opens photo/carousel posts directly in Photo mode with carousel navigation and crop enabled', async () => {
    const { showVideoClipperModal } = await import('../../src/content/ui/videoClipperModal');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo-out');

    const exportFrameMock = vi.fn(async (_el, _loaded, opts) => ({
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      ext: opts.format,
      filename: `photo.${opts.format}`,
    }));

    showVideoClipperModal(
      {
        actionBar: document.createElement('div'),
        videoEl: null,
        videoId: '7714468030234905999',
        videoPageUrl: 'https://www.tiktok.com/@creator/photo/7714468030234905999',
        directVideoUrl: null,
        photoUrls: ['data:image/png;base64,iVBORw0KGgo=', 'data:image/png;base64,iVBORw0KGgo='],
        initialPhotoIndex: 0,
      },
      {
        loadVideo: async () => ({
          videoId: '7714468030234905999',
          author: 'creator',
          desc: 'Carousel post',
          mp4Bytes: null,
          objectUrl: 'data:image/png;base64,iVBORw0KGgo=',
          fallbackVideoEl: null,
          durationSec: 0,
          width: 720,
          height: 960,
          hasAudio: false,
          sourceMode: 'photo',
          mediaType: 'photo',
          photoUrls: ['data:image/png;base64,iVBORw0KGgo=', 'data:image/png;base64,iVBORw0KGgo='],
          initialPhotoIndex: 0,
        }),
        exportFrame: exportFrameMock,
      }
    );

    await vi.waitFor(() => {
      expect(document.querySelector('[data-tt-clip-save-btn="true"]')).not.toBeNull();
    });

    const modeSwitch = document.querySelector('[data-tt-clip-mode-switch="true"]') as HTMLDivElement;
    const webpBtn = document.querySelector('[data-frame-format="webp"]') as HTMLButtonElement;
    const cropBtn = document.querySelector('[data-tt-clip-crop-btn="true"]') as HTMLButtonElement;
    const carouselNav = document.querySelector('[data-tt-clip-carousel-nav="true"]') as HTMLDivElement;
    const frameTrack = document.querySelector('[data-tt-clip-frame-track="true"]') as HTMLDivElement;

    expect(modeSwitch.style.display).toBe('none');
    expect(frameTrack.style.display).toBe('none');
    expect(carouselNav.style.display).toBe('inline-flex');
    expect(carouselNav.textContent).toContain('1 / 2');
    expect(webpBtn.dataset.selected).toBe('true');
    expect(cropBtn.disabled).toBe(false);

    (document.querySelector('[data-tt-clip-save-btn="true"]') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      expect(exportFrameMock).toHaveBeenCalledTimes(1);
    });
    expect(exportFrameMock.mock.calls[0][2]).toMatchObject({ format: 'webp', crop: null });
  });
});

describe('background fetchVideoBytes host guard', () => {
  it('allows strictly https *.tiktok.com video URLs and blocks external hosts', async () => {
    const { isAllowedTikTokVideoUrl } = await import('../../src/background');
    expect(
      isAllowedTikTokVideoUrl('https://v16-webapp-prime.tiktok.com/video/tos/useast/abc/?mime_type=video_mp4')
    ).toBe(true);
    expect(isAllowedTikTokVideoUrl('https://v16-webapp.tiktok.com/123/video/tos/abc/')).toBe(true);
    expect(isAllowedTikTokVideoUrl('http://v16-webapp.tiktok.com/insecure')).toBe(false);
    expect(isAllowedTikTokVideoUrl('https://evil-tiktok.com.attacker.net/video.mp4')).toBe(false);
    expect(isAllowedTikTokVideoUrl('javascript:alert(1)')).toBe(false);
  });
});
