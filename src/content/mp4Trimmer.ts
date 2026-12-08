import {
  buildAvcCFromSpsPps,
  splitAnnexBNalus,
  type Mp4ColorSpace,
} from './mp4Writer';

/**
 * Zero-dependency, faststart (`ftyp` -> `moov` -> `mdat`) ISO BMFF (MP4) parser
 * and stream-copy trimmer/remuxer for TikTok Desktop clips.
 *
 * Supports:
 * - Standard MP4 (`moov` before or after `mdat`) and fragmented MP4 (`moof`/`trun`)
 * - Video (`vide`) + optional Audio (`soun`) track preservation or stripping (`includeAudio: false`)
 * - B-frame composition time offsets (`ctts` v0 unsigned & v1 signed)
 * - Keyframe-safe slicing with `edts`/`elst` Edit Lists for accurate start alignment & A/V lip-sync
 * - Track transform matrix preservation (keeps portrait/rotated video orientation intact)
 * - 32-bit `stco` & 64-bit `co64` source chunk offsets
 */

export interface Mp4TrimOptions {
  startSec: number;
  endSec: number;
  includeAudio: boolean;
}

export interface Mp4TrimResult {
  bytes: Uint8Array;
  actualStartSec: number;
  actualEndSec: number;
  clipDurationSec: number;
  keyframePreRollSec: number;
  hasAudio: boolean;
  videoSampleCount: number;
  audioSampleCount: number;
}

export interface Mp4ReencodedVideoSample {
  data: Uint8Array;
  durationUs: number;
  isKeyFrame: boolean;
  isAnnexB?: boolean;
}

export interface Mp4MuxReencodedOptions {
  width: number;
  height: number;
  avcC?: Uint8Array | null;
  colorSpace?: Mp4ColorSpace | null;
  videoSamples: Mp4ReencodedVideoSample[];
  startSec: number;
  endSec: number;
  includeAudio: boolean;
}

export interface Mp4ProbeInfo {
  durationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  videoCodec: string;
}

export interface Mp4VideoDecodeSample {
  data: Uint8Array;
  timestampUs: number;
  durationUs: number;
  isKey: boolean;
}

export interface Mp4VideoDecodePlan {
  codec: string;
  description?: Uint8Array;
  codedWidth: number;
  codedHeight: number;
  displayWidth: number;
  displayHeight: number;
  rotationDeg: 0 | 90 | 180 | 270;
  startUs: number;
  endUs: number;
  samples: Mp4VideoDecodeSample[];
  keyframeIndices: number[];
}

interface Mp4Box {
  type: string;
  start: number;
  headerSize: number;
  dataStart: number;
  end: number;
}

interface ParsedSample {
  offset: number;
  size: number;
  dts: number;
  duration: number;
  ctsOffset: number;
  isSync: boolean;
}

interface ParsedTrack {
  trackId: number;
  handlerType: 'vide' | 'soun';
  timescale: number;
  duration: number;
  language: number;
  width: number;
  height: number;
  volume: number;
  matrix: Uint8Array;
  stsdBox: Uint8Array;
  codecFourCC: string;
  samples: ParsedSample[];
  hasCtts: boolean;
  hasNegativeCtts: boolean;
}

interface TrexDefaults {
  trackId: number;
  defaultSampleDuration: number;
  defaultSampleSize: number;
  defaultSampleFlags: number;
}

const MOVIE_TIMESCALE = 1000;

const readAscii = (bytes: Uint8Array, offset: number, length: number): string => {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
};

const writeAscii = (out: Uint8Array, offset: number, text: string): void => {
  for (let i = 0; i < text.length; i++) {
    out[offset + i] = text.charCodeAt(i) & 0xff;
  }
};

const readUint64 = (view: DataView, offset: number): number => {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 4294967296 + lo;
};

const makeBox = (type: string, ...payloads: Uint8Array[]): Uint8Array => {
  let payloadSize = 0;
  for (const p of payloads) payloadSize += p.byteLength;
  const totalSize = 8 + payloadSize;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, totalSize, false);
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
  const header = new Uint8Array(4);
  header[0] = version & 0xff;
  header[1] = (flags >>> 16) & 0xff;
  header[2] = (flags >>> 8) & 0xff;
  header[3] = flags & 0xff;
  return makeBox(type, header, ...payloads);
};

const buildUnityMatrix = (): Uint8Array => {
  const mat = new Uint8Array(36);
  const v = new DataView(mat.buffer);
  v.setUint32(0, 0x00010000, false);
  v.setUint32(16, 0x00010000, false);
  v.setUint32(32, 0x40000000, false);
  return mat;
};

const parseChildBoxes = (
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number
): Mp4Box[] => {
  const boxes: Mp4Box[] = [];
  let pos = start;
  const limit = Math.min(end, bytes.byteLength);

  while (pos + 8 <= limit) {
    const rawSize = view.getUint32(pos, false);
    const type = readAscii(bytes, pos + 4, 4);
    let headerSize = 8;
    let boxSize = rawSize;

    if (rawSize === 1) {
      if (pos + 16 > limit) break;
      boxSize = readUint64(view, pos + 8);
      headerSize = 16;
    } else if (rawSize === 0) {
      boxSize = limit - pos;
    }

    if (boxSize < headerSize || pos + boxSize > limit) {
      break;
    }

    boxes.push({
      type,
      start: pos,
      headerSize,
      dataStart: pos + headerSize,
      end: pos + boxSize,
    });
    pos += boxSize;
  }

  return boxes;
};

const findBox = (boxes: Mp4Box[], type: string): Mp4Box | undefined =>
  boxes.find((b) => b.type === type);

const findAllBoxes = (boxes: Mp4Box[], type: string): Mp4Box[] =>
  boxes.filter((b) => b.type === type);

const parseTkhd = (
  bytes: Uint8Array,
  view: DataView,
  box: Mp4Box
): {
  trackId: number;
  width: number;
  height: number;
  volume: number;
  matrix: Uint8Array;
} => {
  const version = bytes[box.dataStart];
  const base = box.dataStart + 4;
  let trackId = 1;
  let volumeOffset = 0;
  let matrixOffset = 0;
  let widthOffset = 0;

  if (version === 1) {
    trackId = view.getUint32(base + 16, false);
    volumeOffset = base + 44;
    matrixOffset = base + 48;
    widthOffset = base + 84;
  } else {
    trackId = view.getUint32(base + 8, false);
    volumeOffset = base + 32;
    matrixOffset = base + 36;
    widthOffset = base + 72;
  }

  const volume =
    volumeOffset + 2 <= box.end ? view.getUint16(volumeOffset, false) : 0;
  const matrix =
    matrixOffset + 36 <= box.end
      ? bytes.slice(matrixOffset, matrixOffset + 36)
      : buildUnityMatrix();
  const width =
    widthOffset + 4 <= box.end ? view.getUint32(widthOffset, false) >>> 16 : 0;
  const height =
    widthOffset + 8 <= box.end ? view.getUint32(widthOffset + 4, false) >>> 16 : 0;

  return { trackId, width, height, volume, matrix };
};

const parseMdhd = (
  bytes: Uint8Array,
  view: DataView,
  box: Mp4Box
): { timescale: number; duration: number; language: number } => {
  const version = bytes[box.dataStart];
  const base = box.dataStart + 4;
  if (version === 1) {
    const timescale = view.getUint32(base + 16, false);
    const duration = readUint64(view, base + 20);
    const language = base + 30 <= box.end ? view.getUint16(base + 28, false) : 0x55c4;
    return { timescale: timescale || 1000, duration, language };
  }
  const timescale = view.getUint32(base + 8, false);
  const duration = view.getUint32(base + 12, false);
  const language = base + 18 <= box.end ? view.getUint16(base + 16, false) : 0x55c4;
  return { timescale: timescale || 1000, duration, language };
};

const parseStblSamples = (
  bytes: Uint8Array,
  view: DataView,
  stblBoxes: Mp4Box[],
  handlerType: 'vide' | 'soun'
): { samples: ParsedSample[]; hasCtts: boolean; hasNegativeCtts: boolean } => {
  const sttsBox = findBox(stblBoxes, 'stts');
  const cttsBox = findBox(stblBoxes, 'ctts');
  const stssBox = findBox(stblBoxes, 'stss');
  const stscBox = findBox(stblBoxes, 'stsc');
  const stszBox = findBox(stblBoxes, 'stsz');
  const stcoBox = findBox(stblBoxes, 'stco');
  const co64Box = findBox(stblBoxes, 'co64');

  if (!sttsBox || !stscBox || !stszBox || (!stcoBox && !co64Box)) {
    return { samples: [], hasCtts: false, hasNegativeCtts: false };
  }

  // 1. Sample sizes (stsz)
  const constantSampleSize = view.getUint32(stszBox.dataStart + 4, false);
  const sampleCount = view.getUint32(stszBox.dataStart + 8, false);
  if (sampleCount === 0) {
    return { samples: [], hasCtts: false, hasNegativeCtts: false };
  }

  const sizes = new Uint32Array(sampleCount);
  if (constantSampleSize > 0) {
    sizes.fill(constantSampleSize);
  } else {
    let pos = stszBox.dataStart + 12;
    for (let i = 0; i < sampleCount && pos + 4 <= stszBox.end; i++, pos += 4) {
      sizes[i] = view.getUint32(pos, false);
    }
  }

  // 2. Chunk offsets (stco / co64)
  const chunkOffsets: number[] = [];
  if (stcoBox) {
    const entryCount = view.getUint32(stcoBox.dataStart + 4, false);
    let pos = stcoBox.dataStart + 8;
    for (let i = 0; i < entryCount && pos + 4 <= stcoBox.end; i++, pos += 4) {
      chunkOffsets.push(view.getUint32(pos, false));
    }
  } else if (co64Box) {
    const entryCount = view.getUint32(co64Box.dataStart + 4, false);
    let pos = co64Box.dataStart + 8;
    for (let i = 0; i < entryCount && pos + 8 <= co64Box.end; i++, pos += 8) {
      chunkOffsets.push(readUint64(view, pos));
    }
  }

  // 3. Sample-to-chunk runs (stsc) -> per-sample byte offset
  const stscEntryCount = view.getUint32(stscBox.dataStart + 4, false);
  const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
  let stscPos = stscBox.dataStart + 8;
  for (let i = 0; i < stscEntryCount && stscPos + 12 <= stscBox.end; i++, stscPos += 12) {
    stscEntries.push({
      firstChunk: view.getUint32(stscPos, false),
      samplesPerChunk: view.getUint32(stscPos + 4, false),
    });
  }

  const offsets = new Float64Array(sampleCount);
  let sampleIdx = 0;
  for (let e = 0; e < stscEntries.length && sampleIdx < sampleCount; e++) {
    const firstChunk = stscEntries[e].firstChunk; // 1-based
    const spc = stscEntries[e].samplesPerChunk;
    const nextFirstChunk =
      e + 1 < stscEntries.length ? stscEntries[e + 1].firstChunk : chunkOffsets.length + 1;

    for (let chunk = firstChunk; chunk < nextFirstChunk && sampleIdx < sampleCount; chunk++) {
      const chunkOffset = chunkOffsets[chunk - 1];
      if (chunkOffset === undefined) break;
      let curOffset = chunkOffset;
      for (let s = 0; s < spc && sampleIdx < sampleCount; s++) {
        offsets[sampleIdx] = curOffset;
        curOffset += sizes[sampleIdx];
        sampleIdx++;
      }
    }
  }

  // 4. Decode durations (stts)
  const durations = new Uint32Array(sampleCount);
  const sttsCount = view.getUint32(sttsBox.dataStart + 4, false);
  let sttsPos = sttsBox.dataStart + 8;
  let dIdx = 0;
  for (let i = 0; i < sttsCount && sttsPos + 8 <= sttsBox.end && dIdx < sampleCount; i++) {
    const count = view.getUint32(sttsPos, false);
    const delta = view.getUint32(sttsPos + 4, false);
    sttsPos += 8;
    for (let k = 0; k < count && dIdx < sampleCount; k++) {
      durations[dIdx++] = delta;
    }
  }

  // 5. Composition offsets (ctts v0 unsigned, v1 signed)
  const ctsOffsets = new Int32Array(sampleCount);
  let hasCtts = false;
  let hasNegativeCtts = false;
  if (cttsBox) {
    const cttsVersion = bytes[cttsBox.dataStart];
    const cttsCount = view.getUint32(cttsBox.dataStart + 4, false);
    let cttsPos = cttsBox.dataStart + 8;
    let cIdx = 0;
    for (let i = 0; i < cttsCount && cttsPos + 8 <= cttsBox.end && cIdx < sampleCount; i++) {
      const count = view.getUint32(cttsPos, false);
      const offsetVal =
        cttsVersion === 1
          ? view.getInt32(cttsPos + 4, false)
          : view.getUint32(cttsPos + 4, false);
      cttsPos += 8;
      if (offsetVal !== 0) hasCtts = true;
      if (offsetVal < 0) hasNegativeCtts = true;
      for (let k = 0; k < count && cIdx < sampleCount; k++) {
        ctsOffsets[cIdx++] = offsetVal;
      }
    }
  }

  // 6. Sync / keyframe samples (stss)
  const syncSet = new Set<number>();
  const hasExplicitSync = Boolean(stssBox);
  if (stssBox) {
    const stssCount = view.getUint32(stssBox.dataStart + 4, false);
    let pos = stssBox.dataStart + 8;
    for (let i = 0; i < stssCount && pos + 4 <= stssBox.end; i++, pos += 4) {
      syncSet.add(view.getUint32(pos, false) - 1); // convert 1-based to 0-based
    }
  }

  const samples: ParsedSample[] = [];
  let runningDts = 0;
  for (let i = 0; i < sampleCount; i++) {
    const offset = offsets[i];
    const size = sizes[i];
    if (offset < 0 || size === 0 || offset + size > bytes.byteLength) {
      runningDts += durations[i];
      continue;
    }
    const isSync =
      handlerType === 'soun'
        ? true
        : hasExplicitSync
          ? syncSet.has(i)
          : true;

    samples.push({
      offset,
      size,
      dts: runningDts,
      duration: durations[i] || 1,
      ctsOffset: ctsOffsets[i],
      isSync,
    });
    runningDts += durations[i] || 1;
  }

  return { samples, hasCtts, hasNegativeCtts };
};

const parseFragmentedSamples = (
  bytes: Uint8Array,
  view: DataView,
  topBoxes: Mp4Box[],
  trexMap: Map<number, TrexDefaults>,
  tracksById: Map<number, ParsedTrack>
): void => {
  const moofBoxes = findAllBoxes(topBoxes, 'moof');
  if (moofBoxes.length === 0) return;

  const runningDtsByTrack = new Map<number, number>();

  for (const moof of moofBoxes) {
    const moofChildren = parseChildBoxes(bytes, view, moof.dataStart, moof.end);
    const trafBoxes = findAllBoxes(moofChildren, 'traf');

    for (const traf of trafBoxes) {
      const trafChildren = parseChildBoxes(bytes, view, traf.dataStart, traf.end);
      const tfhd = findBox(trafChildren, 'tfhd');
      if (!tfhd) continue;

      const tfhdFlags =
        (bytes[tfhd.dataStart + 1] << 16) |
        (bytes[tfhd.dataStart + 2] << 8) |
        bytes[tfhd.dataStart + 3];
      let pos = tfhd.dataStart + 4;
      const trackId = view.getUint32(pos, false);
      pos += 4;

      const track = tracksById.get(trackId);
      if (!track) continue;

      const trex = trexMap.get(trackId);
      let baseDataOffset = moof.start;
      if (tfhdFlags & 0x000001) {
        baseDataOffset = readUint64(view, pos);
        pos += 8;
      }
      if (tfhdFlags & 0x000002) {
        pos += 4; // sample_description_index
      }
      let defaultDuration = trex?.defaultSampleDuration ?? 0;
      if (tfhdFlags & 0x000008) {
        defaultDuration = view.getUint32(pos, false);
        pos += 4;
      }
      let defaultSize = trex?.defaultSampleSize ?? 0;
      if (tfhdFlags & 0x000010) {
        defaultSize = view.getUint32(pos, false);
        pos += 4;
      }
      let defaultFlags = trex?.defaultSampleFlags ?? 0;
      if (tfhdFlags & 0x000020) {
        defaultFlags = view.getUint32(pos, false);
        pos += 4;
      }

      const tfdt = findBox(trafChildren, 'tfdt');
      let dts = runningDtsByTrack.get(trackId) ?? 0;
      if (tfdt) {
        const tfdtVer = bytes[tfdt.dataStart];
        dts =
          tfdtVer === 1
            ? readUint64(view, tfdt.dataStart + 4)
            : view.getUint32(tfdt.dataStart + 4, false);
      }

      const trunBoxes = findAllBoxes(trafChildren, 'trun');
      for (const trun of trunBoxes) {
        const trunVer = bytes[trun.dataStart];
        const trunFlags =
          (bytes[trun.dataStart + 1] << 16) |
          (bytes[trun.dataStart + 2] << 8) |
          bytes[trun.dataStart + 3];

        let tPos = trun.dataStart + 4;
        const sampleCount = view.getUint32(tPos, false);
        tPos += 4;

        let dataOffset = baseDataOffset;
        if (trunFlags & 0x000001) {
          dataOffset = baseDataOffset + view.getInt32(tPos, false);
          tPos += 4;
        }
        let firstSampleFlags = defaultFlags;
        const hasFirstFlags = Boolean(trunFlags & 0x000004);
        if (hasFirstFlags) {
          firstSampleFlags = view.getUint32(tPos, false);
          tPos += 4;
        }

        let sampleOffset = dataOffset;
        for (let i = 0; i < sampleCount; i++) {
          let sDur = defaultDuration;
          let sSize = defaultSize;
          let sFlags = i === 0 && hasFirstFlags ? firstSampleFlags : defaultFlags;
          let sCts = 0;

          if (trunFlags & 0x000100) {
            sDur = view.getUint32(tPos, false);
            tPos += 4;
          }
          if (trunFlags & 0x000200) {
            sSize = view.getUint32(tPos, false);
            tPos += 4;
          }
          if (trunFlags & 0x000400) {
            sFlags = view.getUint32(tPos, false);
            tPos += 4;
          }
          if (trunFlags & 0x000800) {
            sCts =
              trunVer === 0
                ? view.getUint32(tPos, false)
                : view.getInt32(tPos, false);
            tPos += 4;
            if (sCts !== 0) track.hasCtts = true;
            if (sCts < 0) track.hasNegativeCtts = true;
          }

          const isNonSync = Boolean((sFlags >>> 16) & 0x0001);
          const isSync = track.handlerType === 'soun' ? true : !isNonSync;

          if (sampleOffset >= 0 && sSize > 0 && sampleOffset + sSize <= bytes.byteLength) {
            track.samples.push({
              offset: sampleOffset,
              size: sSize,
              dts,
              duration: sDur || 1,
              ctsOffset: sCts,
              isSync,
            });
          }

          sampleOffset += sSize;
          dts += sDur || 1;
        }
      }

      runningDtsByTrack.set(trackId, dts);
    }
  }
};

const parseMp4Tracks = (
  bytes: Uint8Array
): { videoTrack: ParsedTrack | null; audioTrack: ParsedTrack | null } => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const topBoxes = parseChildBoxes(bytes, view, 0, bytes.byteLength);
  const moov = findBox(topBoxes, 'moov');
  if (!moov) {
    throw new Error('Invalid MP4: missing moov atom');
  }

  const moovChildren = parseChildBoxes(bytes, view, moov.dataStart, moov.end);

  // Parse optional mvex/trex defaults for fragmented MP4
  const trexMap = new Map<number, TrexDefaults>();
  const mvex = findBox(moovChildren, 'mvex');
  if (mvex) {
    const mvexChildren = parseChildBoxes(bytes, view, mvex.dataStart, mvex.end);
    for (const trex of findAllBoxes(mvexChildren, 'trex')) {
      const p = trex.dataStart + 4;
      if (p + 20 <= trex.end) {
        const trackId = view.getUint32(p, false);
        trexMap.set(trackId, {
          trackId,
          defaultSampleDuration: view.getUint32(p + 8, false),
          defaultSampleSize: view.getUint32(p + 12, false),
          defaultSampleFlags: view.getUint32(p + 16, false),
        });
      }
    }
  }

  let videoTrack: ParsedTrack | null = null;
  let audioTrack: ParsedTrack | null = null;
  const tracksById = new Map<number, ParsedTrack>();

  for (const trak of findAllBoxes(moovChildren, 'trak')) {
    const trakChildren = parseChildBoxes(bytes, view, trak.dataStart, trak.end);
    const tkhdBox = findBox(trakChildren, 'tkhd');
    const mdiaBox = findBox(trakChildren, 'mdia');
    if (!tkhdBox || !mdiaBox) continue;

    const mdiaChildren = parseChildBoxes(bytes, view, mdiaBox.dataStart, mdiaBox.end);
    const mdhdBox = findBox(mdiaChildren, 'mdhd');
    const hdlrBox = findBox(mdiaChildren, 'hdlr');
    const minfBox = findBox(mdiaChildren, 'minf');
    if (!mdhdBox || !hdlrBox || !minfBox) continue;

    const handlerType = readAscii(bytes, hdlrBox.dataStart + 8, 4);
    if (handlerType !== 'vide' && handlerType !== 'soun') continue;

    const minfChildren = parseChildBoxes(bytes, view, minfBox.dataStart, minfBox.end);
    const stblBox = findBox(minfChildren, 'stbl');
    if (!stblBox) continue;

    const stblChildren = parseChildBoxes(bytes, view, stblBox.dataStart, stblBox.end);
    const stsdBox = findBox(stblChildren, 'stsd');
    if (!stsdBox) continue;

    const tkhd = parseTkhd(bytes, view, tkhdBox);
    const mdhd = parseMdhd(bytes, view, mdhdBox);
    const { samples, hasCtts, hasNegativeCtts } = parseStblSamples(
      bytes,
      view,
      stblChildren,
      handlerType
    );

    // Extract sample entry FourCC from inside stsd (after version/flags + entry_count + entry_size)
    let codecFourCC = '';
    if (stsdBox.dataStart + 16 <= stsdBox.end) {
      codecFourCC = readAscii(bytes, stsdBox.dataStart + 12, 4);
    }

    const parsed: ParsedTrack = {
      trackId: tkhd.trackId,
      handlerType,
      timescale: mdhd.timescale,
      duration: mdhd.duration,
      language: mdhd.language,
      width: tkhd.width,
      height: tkhd.height,
      volume: tkhd.volume,
      matrix: tkhd.matrix,
      stsdBox: bytes.slice(stsdBox.start, stsdBox.end),
      codecFourCC,
      samples,
      hasCtts,
      hasNegativeCtts,
    };

    tracksById.set(parsed.trackId, parsed);
    if (handlerType === 'vide' && !videoTrack) {
      videoTrack = parsed;
    } else if (handlerType === 'soun' && !audioTrack) {
      audioTrack = parsed;
    }
  }

  // Fallback for fragmented MP4 (moof/trun)
  if ((videoTrack && videoTrack.samples.length === 0) || (audioTrack && audioTrack.samples.length === 0)) {
    parseFragmentedSamples(bytes, view, topBoxes, trexMap, tracksById);
  }

  return { videoTrack, audioTrack };
};

const getTrackDurationSec = (track: ParsedTrack): number => {
  if (track.samples.length === 0) {
    return track.timescale > 0 ? track.duration / track.timescale : 0;
  }
  const last = track.samples[track.samples.length - 1];
  const totalTicks = last.dts + last.duration;
  return totalTicks / track.timescale;
};

/**
 * Probes duration, dimensions, video codec FourCC, and audio track presence
 * from raw MP4 bytes without decoding frames.
 */
export const probeMp4Bytes = (bytes: Uint8Array): Mp4ProbeInfo => {
  const { videoTrack, audioTrack } = parseMp4Tracks(bytes);
  const videoDur = videoTrack ? getTrackDurationSec(videoTrack) : 0;
  const audioDur = audioTrack ? getTrackDurationSec(audioTrack) : 0;
  return {
    durationSec: videoDur > 0 ? videoDur : audioDur,
    hasVideo: Boolean(videoTrack && videoTrack.samples.length > 0),
    hasAudio: Boolean(audioTrack && audioTrack.samples.length > 0),
    width: videoTrack?.width ?? 0,
    height: videoTrack?.height ?? 0,
    videoCodec: videoTrack?.codecFourCC ?? '',
  };
};

interface SerializedTrackSpec {
  trackId: number;
  track: ParsedTrack;
  samples: ParsedSample[];
  editSegmentDurationMovieTicks: number;
  editMediaTimeTrackTicks: number;
  chunkOffset: number;
}

const buildMvhdBox = (movieDurationTicks: number, nextTrackId: number): Uint8Array => {
  const body = new Uint8Array(96);
  const view = new DataView(body.buffer);
  view.setUint32(8, MOVIE_TIMESCALE, false);
  view.setUint32(12, movieDurationTicks >>> 0, false);
  view.setUint32(16, 0x00010000, false); // rate 1.0
  view.setUint16(20, 0x0100, false); // volume 1.0
  body.set(buildUnityMatrix(), 32);
  view.setUint32(92, nextTrackId >>> 0, false);
  return makeFullBox('mvhd', 0, 0, body);
};

const buildElstBox = (segmentDurationMovieTicks: number, mediaTimeTrackTicks: number): Uint8Array => {
  const body = new Uint8Array(16);
  const view = new DataView(body.buffer);
  view.setUint32(0, 1, false); // entry_count = 1
  view.setUint32(4, Math.max(1, segmentDurationMovieTicks) >>> 0, false);
  view.setInt32(8, Math.max(0, Math.round(mediaTimeTrackTicks)), false);
  view.setUint16(12, 1, false); // media_rate_integer = 1
  view.setUint16(14, 0, false); // media_rate_fraction = 0
  return makeBox('edts', makeFullBox('elst', 0, 0, body));
};

const buildSttsBox = (samples: ParsedSample[]): Uint8Array => {
  const runs: Array<{ count: number; delta: number }> = [];
  for (const s of samples) {
    const last = runs[runs.length - 1];
    if (last && last.delta === s.duration) {
      last.count++;
    } else {
      runs.push({ count: 1, delta: s.duration });
    }
  }
  const body = new Uint8Array(4 + runs.length * 8);
  const view = new DataView(body.buffer);
  view.setUint32(0, runs.length, false);
  let pos = 4;
  for (const run of runs) {
    view.setUint32(pos, run.count, false);
    view.setUint32(pos + 4, run.delta >>> 0, false);
    pos += 8;
  }
  return makeFullBox('stts', 0, 0, body);
};

const buildCttsBox = (samples: ParsedSample[], useSignedV1: boolean): Uint8Array | null => {
  let anyNonZero = false;
  for (const s of samples) {
    if (s.ctsOffset !== 0) {
      anyNonZero = true;
      break;
    }
  }
  if (!anyNonZero) return null;

  const runs: Array<{ count: number; offset: number }> = [];
  for (const s of samples) {
    const last = runs[runs.length - 1];
    if (last && last.offset === s.ctsOffset) {
      last.count++;
    } else {
      runs.push({ count: 1, offset: s.ctsOffset });
    }
  }

  const body = new Uint8Array(4 + runs.length * 8);
  const view = new DataView(body.buffer);
  view.setUint32(0, runs.length, false);
  let pos = 4;
  for (const run of runs) {
    view.setUint32(pos, run.count, false);
    if (useSignedV1) {
      view.setInt32(pos + 4, run.offset, false);
    } else {
      view.setUint32(pos + 4, run.offset >>> 0, false);
    }
    pos += 8;
  }
  return makeFullBox('ctts', useSignedV1 ? 1 : 0, 0, body);
};

const buildStssBox = (samples: ParsedSample[]): Uint8Array | null => {
  const syncIndices: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].isSync) {
      syncIndices.push(i + 1);
    }
  }
  if (syncIndices.length === 0 || syncIndices.length === samples.length) {
    return null;
  }
  const body = new Uint8Array(4 + syncIndices.length * 4);
  const view = new DataView(body.buffer);
  view.setUint32(0, syncIndices.length, false);
  let pos = 4;
  for (const idx of syncIndices) {
    view.setUint32(pos, idx, false);
    pos += 4;
  }
  return makeFullBox('stss', 0, 0, body);
};

const buildTrakBox = (spec: SerializedTrackSpec): Uint8Array => {
  const { track, samples } = spec;
  const isAudio = track.handlerType === 'soun';

  let mediaDurationTicks = 0;
  for (const s of samples) {
    mediaDurationTicks += s.duration;
  }

  // tkhd
  const tkhdBody = new Uint8Array(80);
  const tkhdView = new DataView(tkhdBody.buffer);
  tkhdView.setUint32(8, spec.trackId >>> 0, false);
  tkhdView.setUint32(16, spec.editSegmentDurationMovieTicks >>> 0, false);
  if (isAudio) {
    tkhdView.setUint16(32, track.volume || 0x0100, false);
  }
  tkhdBody.set(track.matrix.byteLength === 36 ? track.matrix : buildUnityMatrix(), 36);
  if (!isAudio) {
    tkhdView.setUint32(72, (track.width << 16) >>> 0, false);
    tkhdView.setUint32(76, (track.height << 16) >>> 0, false);
  }
  const tkhd = makeFullBox('tkhd', 0, 0x000003, tkhdBody);

  // edts -> elst
  const edts = buildElstBox(spec.editSegmentDurationMovieTicks, spec.editMediaTimeTrackTicks);

  // mdhd
  const mdhdBody = new Uint8Array(20);
  const mdhdView = new DataView(mdhdBody.buffer);
  mdhdView.setUint32(8, track.timescale >>> 0, false);
  mdhdView.setUint32(12, mediaDurationTicks >>> 0, false);
  mdhdView.setUint16(16, track.language || 0x55c4, false);
  const mdhd = makeFullBox('mdhd', 0, 0, mdhdBody);

  // hdlr
  const handlerName = isAudio ? 'SoundHandler\0' : 'VideoHandler\0';
  const hdlrBody = new Uint8Array(20 + handlerName.length);
  writeAscii(hdlrBody, 4, track.handlerType);
  writeAscii(hdlrBody, 20, handlerName);
  const hdlr = makeFullBox('hdlr', 0, 0, hdlrBody);

  // vmhd / smhd
  const mediaHeader = isAudio
    ? makeFullBox('smhd', 0, 0, new Uint8Array(4))
    : makeFullBox('vmhd', 0, 1, new Uint8Array(8));

  // dinf
  const urlBox = makeFullBox('url ', 0, 1);
  const drefCount = new Uint8Array(4);
  new DataView(drefCount.buffer).setUint32(0, 1, false);
  const dinf = makeBox('dinf', makeFullBox('dref', 0, 0, drefCount, urlBox));

  // stbl
  const stts = buildSttsBox(samples);
  const ctts = isAudio ? null : buildCttsBox(samples, track.hasNegativeCtts);
  const stss = isAudio ? null : buildStssBox(samples);

  const stscBody = new Uint8Array(16);
  const stscView = new DataView(stscBody.buffer);
  stscView.setUint32(0, 1, false);
  stscView.setUint32(4, 1, false);
  stscView.setUint32(8, samples.length, false);
  stscView.setUint32(12, 1, false);
  const stsc = makeFullBox('stsc', 0, 0, stscBody);

  const stszBody = new Uint8Array(8 + samples.length * 4);
  const stszView = new DataView(stszBody.buffer);
  stszView.setUint32(0, 0, false);
  stszView.setUint32(4, samples.length, false);
  for (let i = 0; i < samples.length; i++) {
    stszView.setUint32(8 + i * 4, samples[i].size >>> 0, false);
  }
  const stsz = makeFullBox('stsz', 0, 0, stszBody);

  const stcoBody = new Uint8Array(8);
  const stcoView = new DataView(stcoBody.buffer);
  stcoView.setUint32(0, 1, false);
  stcoView.setUint32(4, spec.chunkOffset >>> 0, false);
  const stco = makeFullBox('stco', 0, 0, stcoBody);

  const stblChildren: Uint8Array[] = [track.stsdBox, stts];
  if (ctts) stblChildren.push(ctts);
  if (stss) stblChildren.push(stss);
  stblChildren.push(stsc, stsz, stco);

  const stbl = makeBox('stbl', ...stblChildren);
  const minf = makeBox('minf', mediaHeader, dinf, stbl);
  const mdia = makeBox('mdia', mdhd, hdlr, minf);
  return makeBox('trak', tkhd, edts, mdia);
};

const buildFtypBox = (videoCodec: string): Uint8Array => {
  const brands = ['isom', 'iso2', videoCodec === 'hvc1' || videoCodec === 'hev1' ? videoCodec : 'avc1', 'mp41'];
  const payload = new Uint8Array(8 + brands.length * 4);
  const view = new DataView(payload.buffer);
  writeAscii(payload, 0, 'isom');
  view.setUint32(4, 0x00000200, false);
  for (let i = 0; i < brands.length; i++) {
    writeAscii(payload, 8 + i * 4, brands[i]);
  }
  return makeBox('ftyp', payload);
};

/**
 * Losslessly trims an MP4 file to `[startSec, endSec]` with optional audio removal.
 * Outputs a faststart (`ftyp` -> `moov` -> `mdat`) MP4 with `elst` Edit Lists so
 * playback starts right at `startSec` while preserving keyframe integrity and A/V sync.
 */
export const trimMp4Bytes = (
  sourceBytes: Uint8Array,
  options: Mp4TrimOptions
): Mp4TrimResult => {
  const { videoTrack, audioTrack } = parseMp4Tracks(sourceBytes);
  if (!videoTrack || videoTrack.samples.length === 0) {
    throw new Error('MP4 does not contain a playable video track');
  }

  const totalDurationSec = getTrackDurationSec(videoTrack);
  if (totalDurationSec <= 0) {
    throw new Error('MP4 video track has zero duration');
  }

  const safeStartSec = Math.max(0, Math.min(options.startSec, Math.max(0, totalDurationSec - 0.1)));
  const safeEndSec = Math.max(
    Math.min(totalDurationSec, safeStartSec + 0.1),
    Math.min(options.endSec, totalDurationSec)
  );
  const clipDurationSec = Math.max(0.05, safeEndSec - safeStartSec);

  const vSamples = videoTrack.samples;
  const vStartTick = Math.round(safeStartSec * videoTrack.timescale);
  const vEndTick = Math.round(safeEndSec * videoTrack.timescale);

  // Locate target sample at/before startSec, then rewind to preceding keyframe
  let vTargetIdx = 0;
  for (let i = 0; i < vSamples.length; i++) {
    if (vSamples[i].dts <= vStartTick) {
      vTargetIdx = i;
    } else {
      break;
    }
  }

  let vStartIdx = vTargetIdx;
  while (vStartIdx > 0 && !vSamples[vStartIdx].isSync) {
    vStartIdx--;
  }

  let vEndIdx = vStartIdx;
  for (let i = vStartIdx; i < vSamples.length; i++) {
    if (vSamples[i].dts <= vEndTick) {
      vEndIdx = i;
    } else {
      break;
    }
  }
  // When B-frame composition offsets exist, keep a few trailing samples so
  // B-frames right before endSec still have their reference frames (elst caps playback)
  if (videoTrack.hasCtts && vEndIdx + 1 < vSamples.length) {
    vEndIdx = Math.min(vSamples.length - 1, vEndIdx + 4);
  }

  const trimmedVideoSamples = vSamples.slice(vStartIdx, vEndIdx + 1);
  if (trimmedVideoSamples.length === 0) {
    throw new Error('No video samples in selected range');
  }

  const vKeyDts = trimmedVideoSamples[0].dts;
  // Minimum relative PTS in trimmed video prevents showing a blank frame at start
  let minRelativePts = Infinity;
  const checkLimit = Math.min(trimmedVideoSamples.length, 16);
  for (let i = 0; i < checkLimit; i++) {
    const relPts = trimmedVideoSamples[i].dts - vKeyDts + trimmedVideoSamples[i].ctsOffset;
    if (relPts < minRelativePts) minRelativePts = relPts;
  }
  if (!Number.isFinite(minRelativePts)) minRelativePts = 0;

  const videoEditMediaTime = Math.max(minRelativePts, vStartTick - vKeyDts);
  const movieDurationTicks = Math.max(1, Math.round(clipDurationSec * MOVIE_TIMESCALE));

  // Optional audio slicing
  let trimmedAudioSamples: ParsedSample[] = [];
  let audioEditMediaTime = 0;

  if (options.includeAudio && audioTrack && audioTrack.samples.length > 0) {
    const aSamples = audioTrack.samples;
    const aStartTick = Math.round(safeStartSec * audioTrack.timescale);
    const aEndTick = Math.round(safeEndSec * audioTrack.timescale);

    let aStartIdx = 0;
    for (let i = 0; i < aSamples.length; i++) {
      if (aSamples[i].dts <= aStartTick) {
        aStartIdx = i;
      } else {
        break;
      }
    }

    let aEndIdx = aStartIdx;
    for (let i = aStartIdx; i < aSamples.length; i++) {
      if (aSamples[i].dts < aEndTick) {
        aEndIdx = i;
      } else {
        break;
      }
    }

    trimmedAudioSamples = aSamples.slice(aStartIdx, aEndIdx + 1);
    if (trimmedAudioSamples.length > 0) {
      audioEditMediaTime = Math.max(0, aStartTick - trimmedAudioSamples[0].dts);
    }
  }

  const includeAudioOut = Boolean(audioTrack && trimmedAudioSamples.length > 0);
  let videoPayloadBytes = 0;
  for (const s of trimmedVideoSamples) videoPayloadBytes += s.size;
  let audioPayloadBytes = 0;
  for (const s of trimmedAudioSamples) audioPayloadBytes += s.size;
  const totalMdatPayloadBytes = videoPayloadBytes + audioPayloadBytes;

  const ftyp = buildFtypBox(videoTrack.codecFourCC);

  const buildMoovWithOffsets = (videoOffset: number, audioOffset: number): Uint8Array => {
    const trackSpecs: SerializedTrackSpec[] = [
      {
        trackId: 1,
        track: videoTrack,
        samples: trimmedVideoSamples,
        editSegmentDurationMovieTicks: movieDurationTicks,
        editMediaTimeTrackTicks: videoEditMediaTime,
        chunkOffset: videoOffset,
      },
    ];

    if (includeAudioOut && audioTrack) {
      trackSpecs.push({
        trackId: 2,
        track: audioTrack,
        samples: trimmedAudioSamples,
        editSegmentDurationMovieTicks: movieDurationTicks,
        editMediaTimeTrackTicks: audioEditMediaTime,
        chunkOffset: audioOffset,
      });
    }

    const mvhd = buildMvhdBox(movieDurationTicks, trackSpecs.length + 1);
    const trakBoxes = trackSpecs.map(buildTrakBox);
    return makeBox('moov', mvhd, ...trakBoxes);
  };

  // Pass 1: measure moov size
  const dummyMoov = buildMoovWithOffsets(0, 0);
  const mdatPayloadOffset = ftyp.byteLength + dummyMoov.byteLength + 8;
  const videoChunkOffset = mdatPayloadOffset;
  const audioChunkOffset = mdatPayloadOffset + videoPayloadBytes;

  // Pass 2: finalize moov with exact byte offsets
  const finalMoov = buildMoovWithOffsets(videoChunkOffset, audioChunkOffset);

  const mdatHeader = new Uint8Array(8);
  const mdatView = new DataView(mdatHeader.buffer);
  mdatView.setUint32(0, (8 + totalMdatPayloadBytes) >>> 0, false);
  writeAscii(mdatHeader, 4, 'mdat');

  const output = new Uint8Array(
    ftyp.byteLength + finalMoov.byteLength + 8 + totalMdatPayloadBytes
  );
  let pos = 0;
  output.set(ftyp, pos);
  pos += ftyp.byteLength;
  output.set(finalMoov, pos);
  pos += finalMoov.byteLength;
  output.set(mdatHeader, pos);
  pos += 8;

  for (const s of trimmedVideoSamples) {
    output.set(sourceBytes.subarray(s.offset, s.offset + s.size), pos);
    pos += s.size;
  }
  for (const s of trimmedAudioSamples) {
    output.set(sourceBytes.subarray(s.offset, s.offset + s.size), pos);
    pos += s.size;
  }

  return {
    bytes: output,
    actualStartSec: safeStartSec,
    actualEndSec: safeEndSec,
    clipDurationSec,
    keyframePreRollSec: Math.max(0, (vStartTick - vKeyDts) / videoTrack.timescale),
    hasAudio: includeAudioOut,
    videoSampleCount: trimmedVideoSamples.length,
    audioSampleCount: trimmedAudioSamples.length,
  };
};

const hasAnnexBStartCodePrefix = (data: Uint8Array): boolean => {
  if (data.byteLength < 4) return false;
  if (data[0] === 0 && data[1] === 0 && data[2] === 1) return true;
  return data[0] === 0 && data[1] === 0 && data[2] === 0 && data[3] === 1;
};

const convertNalusToLengthPrefixedAvcc = (nalus: Uint8Array[]): Uint8Array => {
  let total = 0;
  for (const nalu of nalus) total += 4 + nalu.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let pos = 0;
  for (const nalu of nalus) {
    view.setUint32(pos, nalu.byteLength, false);
    pos += 4;
    out.set(nalu, pos);
    pos += nalu.byteLength;
  }
  return out;
};

const buildFreshAvc1StsdBox = (
  width: number,
  height: number,
  avcC: Uint8Array,
  colorSpace?: Mp4ColorSpace | null
): Uint8Array => {
  const avc1Header = new Uint8Array(78);
  const view = new DataView(avc1Header.buffer);
  view.setUint16(6, 1, false);
  view.setUint16(24, width, false);
  view.setUint16(26, height, false);
  view.setUint32(28, 0x00480000, false);
  view.setUint32(32, 0x00480000, false);
  view.setUint16(40, 1, false);
  view.setUint16(74, 0x0018, false);
  view.setInt16(76, -1, false);

  const avcCBox = makeBox('avcC', avcC);
  const paspPayload = new Uint8Array(8);
  const paspView = new DataView(paspPayload.buffer);
  paspView.setUint32(0, 1, false);
  paspView.setUint32(4, 1, false);
  const paspBox = makeBox('pasp', paspPayload);

  const children: Uint8Array[] = [avc1Header, avcCBox, paspBox];
  if (colorSpace?.primaries && colorSpace?.transfer && colorSpace?.matrix) {
    const pMap: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6 };
    const tMap: Record<string, number> = {
      bt709: 1,
      smpte170m: 6,
      linear: 8,
      'iec61966-2-1': 13,
    };
    const mMap: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 };
    const p = pMap[colorSpace.primaries];
    const tr = tMap[colorSpace.transfer];
    const m = mMap[colorSpace.matrix];
    if (p !== undefined && tr !== undefined && m !== undefined) {
      const colrPayload = new Uint8Array(11);
      const colrView = new DataView(colrPayload.buffer);
      writeAscii(colrPayload, 0, 'nclx');
      colrView.setUint16(4, p, false);
      colrView.setUint16(6, tr, false);
      colrView.setUint16(8, m, false);
      colrPayload[10] = colorSpace.fullRange ? 0x80 : 0x00;
      children.push(makeBox('colr', colrPayload));
    }
  }

  const avc1 = makeBox('avc1', ...children);
  const entryCount = new Uint8Array(4);
  new DataView(entryCount.buffer).setUint32(0, 1, false);
  return makeFullBox('stsd', 0, 0, entryCount, avc1);
};

/**
 * Muxes newly WebCodecs-encoded H.264 (`avc1`) video samples (e.g. resized to 720p/480p)
 * together with stream-copied original audio from `sourceBytes` into a faststart MP4.
 */
export const muxReencodedVideoWithSourceAudioMp4 = (
  sourceBytes: Uint8Array,
  options: Mp4MuxReencodedOptions
): Uint8Array => {
  const VIDEO_TIMESCALE = 90_000;
  let avcC: Uint8Array | null =
    options.avcC && options.avcC.byteLength >= 7 ? new Uint8Array(options.avcC) : null;
  const spsList: Uint8Array[] = [];
  const ppsList: Uint8Array[] = [];

  const normalizedPayloads: Uint8Array[] = [];
  const parsedVideoSamples: ParsedSample[] = [];
  let runningVideoDts = 0;

  for (const input of options.videoSamples) {
    let data = input.data;
    const treatAsAnnexB = Boolean(input.isAnnexB) || (!avcC && hasAnnexBStartCodePrefix(data));
    if (treatAsAnnexB) {
      const nalus = splitAnnexBNalus(data);
      const frameNalus: Uint8Array[] = [];
      for (const nalu of nalus) {
        if (nalu.byteLength === 0) continue;
        const nalType = nalu[0] & 0x1f;
        if (nalType === 7) {
          if (spsList.length === 0) spsList.push(new Uint8Array(nalu));
        } else if (nalType === 8) {
          if (ppsList.length === 0) ppsList.push(new Uint8Array(nalu));
        } else {
          frameNalus.push(nalu);
        }
      }
      if (!avcC && spsList.length > 0 && ppsList.length > 0) {
        avcC = buildAvcCFromSpsPps(spsList, ppsList);
      }
      if (frameNalus.length === 0) continue;
      data = convertNalusToLengthPrefixedAvcc(frameNalus);
    }

    if (data.byteLength === 0) continue;
    const durUs = input.durationUs > 0 ? input.durationUs : 33_333;
    const durTicks = Math.max(1, Math.round((durUs * VIDEO_TIMESCALE) / 1_000_000));
    normalizedPayloads.push(data);
    parsedVideoSamples.push({
      offset: 0,
      size: data.byteLength,
      dts: runningVideoDts,
      duration: durTicks,
      ctsOffset: 0,
      isSync: input.isKeyFrame,
    });
    runningVideoDts += durTicks;
  }

  if (parsedVideoSamples.length === 0) {
    throw new Error('Cannot mux resized MP4: no encoded video samples');
  }
  if (!avcC) {
    if (spsList.length > 0 && ppsList.length > 0) {
      avcC = buildAvcCFromSpsPps(spsList, ppsList);
    } else {
      throw new Error('Cannot mux resized MP4: missing H.264 avcC configuration');
    }
  }

  const videoDurationSec = runningVideoDts / VIDEO_TIMESCALE;
  const clipDurationSec = Math.max(0.05, options.endSec - options.startSec);
  const movieDurationTicks = Math.max(
    1,
    Math.round(Math.min(videoDurationSec || clipDurationSec, clipDurationSec) * MOVIE_TIMESCALE)
  );

  const syntheticVideoTrack: ParsedTrack = {
    trackId: 1,
    handlerType: 'vide',
    timescale: VIDEO_TIMESCALE,
    duration: runningVideoDts,
    language: 0x55c4,
    width: options.width,
    height: options.height,
    volume: 0,
    matrix: buildUnityMatrix(),
    stsdBox: buildFreshAvc1StsdBox(options.width, options.height, avcC, options.colorSpace),
    codecFourCC: 'avc1',
    samples: parsedVideoSamples,
    hasCtts: false,
    hasNegativeCtts: false,
  };

  let audioTrack: ParsedTrack | null = null;
  let trimmedAudioSamples: ParsedSample[] = [];
  let audioEditMediaTime = 0;

  if (options.includeAudio) {
    try {
      const parsed = parseMp4Tracks(sourceBytes);
      if (parsed.audioTrack && parsed.audioTrack.samples.length > 0) {
        audioTrack = parsed.audioTrack;
        const aSamples = audioTrack.samples;
        const aStartTick = Math.round(Math.max(0, options.startSec) * audioTrack.timescale);
        const aEndTick = Math.round(Math.max(options.startSec + 0.05, options.endSec) * audioTrack.timescale);

        let aStartIdx = 0;
        for (let i = 0; i < aSamples.length; i++) {
          if (aSamples[i].dts <= aStartTick) {
            aStartIdx = i;
          } else {
            break;
          }
        }
        let aEndIdx = aStartIdx;
        for (let i = aStartIdx; i < aSamples.length; i++) {
          if (aSamples[i].dts < aEndTick) {
            aEndIdx = i;
          } else {
            break;
          }
        }
        trimmedAudioSamples = aSamples.slice(aStartIdx, aEndIdx + 1);
        if (trimmedAudioSamples.length > 0) {
          audioEditMediaTime = Math.max(0, aStartTick - trimmedAudioSamples[0].dts);
        }
      }
    } catch {
      audioTrack = null;
      trimmedAudioSamples = [];
    }
  }

  const includeAudioOut = Boolean(audioTrack && trimmedAudioSamples.length > 0);
  let videoPayloadBytes = 0;
  for (const p of normalizedPayloads) videoPayloadBytes += p.byteLength;
  let audioPayloadBytes = 0;
  for (const s of trimmedAudioSamples) audioPayloadBytes += s.size;
  const totalMdatBytes = videoPayloadBytes + audioPayloadBytes;

  const ftyp = buildFtypBox('avc1');

  const buildMoov = (videoOffset: number, audioOffset: number): Uint8Array => {
    const specs: SerializedTrackSpec[] = [
      {
        trackId: 1,
        track: syntheticVideoTrack,
        samples: parsedVideoSamples,
        editSegmentDurationMovieTicks: movieDurationTicks,
        editMediaTimeTrackTicks: 0,
        chunkOffset: videoOffset,
      },
    ];
    if (includeAudioOut && audioTrack) {
      specs.push({
        trackId: 2,
        track: audioTrack,
        samples: trimmedAudioSamples,
        editSegmentDurationMovieTicks: movieDurationTicks,
        editMediaTimeTrackTicks: audioEditMediaTime,
        chunkOffset: audioOffset,
      });
    }
    const mvhd = buildMvhdBox(movieDurationTicks, specs.length + 1);
    return makeBox('moov', mvhd, ...specs.map(buildTrakBox));
  };

  const dummyMoov = buildMoov(0, 0);
  const mdatPayloadOffset = ftyp.byteLength + dummyMoov.byteLength + 8;
  const finalMoov = buildMoov(mdatPayloadOffset, mdatPayloadOffset + videoPayloadBytes);

  const mdatHeader = new Uint8Array(8);
  new DataView(mdatHeader.buffer).setUint32(0, (8 + totalMdatBytes) >>> 0, false);
  writeAscii(mdatHeader, 4, 'mdat');

  const output = new Uint8Array(ftyp.byteLength + finalMoov.byteLength + 8 + totalMdatBytes);
  let pos = 0;
  output.set(ftyp, pos);
  pos += ftyp.byteLength;
  output.set(finalMoov, pos);
  pos += finalMoov.byteLength;
  output.set(mdatHeader, pos);
  pos += 8;

  for (const payload of normalizedPayloads) {
    output.set(payload, pos);
    pos += payload.byteLength;
  }
  for (const s of trimmedAudioSamples) {
    output.set(sourceBytes.subarray(s.offset, s.offset + s.size), pos);
    pos += s.size;
  }

  return output;
};

const toHex2 = (n: number): string => (n & 0xff).toString(16).padStart(2, '0');

const parseTkhdRotationDeg = (matrix: Uint8Array): 0 | 90 | 180 | 270 => {
  if (matrix.byteLength < 20) return 0;
  const view = new DataView(matrix.buffer, matrix.byteOffset, matrix.byteLength);
  const a = view.getInt32(0, false) / 65536;
  const b = view.getInt32(4, false) / 65536;
  const deg = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  const norm = ((deg % 360) + 360) % 360;
  if (norm >= 45 && norm < 135) return 90;
  if (norm >= 135 && norm < 225) return 180;
  if (norm >= 225 && norm < 315) return 270;
  return 0;
};

const buildHevcCodecString = (fourCC: string, hvcC: Uint8Array): string | null => {
  if (hvcC.byteLength < 13) return null;
  const profileByte = hvcC[1];
  const profileSpace = (profileByte >>> 6) & 0x03;
  const tierFlag = (profileByte >>> 5) & 0x01;
  const profileIdc = profileByte & 0x1f;
  const spacePrefix = ['', 'A', 'B', 'C'][profileSpace] || '';

  // Reverse bit order of 32-bit general_profile_compatibility_flags
  const rawCompat =
    ((hvcC[2] << 24) | (hvcC[3] << 16) | (hvcC[4] << 8) | hvcC[5]) >>> 0;
  let reversedCompat = 0;
  for (let i = 0; i < 32; i++) {
    reversedCompat = ((reversedCompat << 1) | ((rawCompat >>> i) & 1)) >>> 0;
  }

  const levelIdc = hvcC[12];
  const constraintBytes: string[] = [];
  let lastNonZero = -1;
  for (let i = 0; i < 6; i++) {
    if (hvcC[6 + i] !== 0) lastNonZero = i;
  }
  for (let i = 0; i <= Math.max(0, lastNonZero); i++) {
    constraintBytes.push(hvcC[6 + i].toString(16).toUpperCase());
  }

  return `${fourCC}.${spacePrefix}${profileIdc}.${reversedCompat.toString(16).toUpperCase()}.${tierFlag ? 'H' : 'L'}${levelIdc}.${constraintBytes.join('.')}`;
};

const buildAv1CodecString = (av1C: Uint8Array): string | null => {
  if (av1C.byteLength < 4) return null;
  const seqProfile = (av1C[1] >>> 5) & 0x07;
  const seqLevelIdx0 = av1C[1] & 0x1f;
  const seqTier0 = (av1C[2] >>> 7) & 0x01;
  const highBitdepth = (av1C[2] >>> 6) & 0x01;
  const twelveBit = (av1C[2] >>> 5) & 0x01;
  const bitDepth = highBitdepth ? (twelveBit ? 12 : 10) : 8;
  const tierChar = seqTier0 ? 'H' : 'M';
  return `av01.${seqProfile}.${String(seqLevelIdx0).padStart(2, '0')}${tierChar}.${String(bitDepth).padStart(2, '0')}`;
};

const extractVideoCodecFromStsd = (
  stsdBox: Uint8Array
): { codec: string; description?: Uint8Array; codedWidth: number; codedHeight: number } | null => {
  if (stsdBox.byteLength < 24) return null;
  const view = new DataView(stsdBox.buffer, stsdBox.byteOffset, stsdBox.byteLength);
  // stsd header (8) + version/flags (4) + entry_count (4) = 16
  const entries = parseChildBoxes(stsdBox, view, 16, stsdBox.byteLength);
  if (entries.length === 0) return null;

  const entry = entries[0];
  const fourCC = entry.type;
  if (entry.dataStart + 78 > entry.end) return null;

  const codedWidth = view.getUint16(entry.dataStart + 24, false);
  const codedHeight = view.getUint16(entry.dataStart + 26, false);
  const configBoxes = parseChildBoxes(stsdBox, view, entry.dataStart + 78, entry.end);

  if (fourCC === 'avc1' || fourCC === 'avc3') {
    const avcC = findBox(configBoxes, 'avcC');
    if (!avcC || avcC.end - avcC.dataStart < 4) return null;
    const desc = stsdBox.slice(avcC.dataStart, avcC.end);
    const codec = `${fourCC}.${toHex2(desc[1])}${toHex2(desc[2])}${toHex2(desc[3])}`;
    return { codec, description: desc, codedWidth, codedHeight };
  }

  if (fourCC === 'hvc1' || fourCC === 'hev1') {
    const hvcC = findBox(configBoxes, 'hvcC');
    if (!hvcC || hvcC.end - hvcC.dataStart < 13) return null;
    const desc = stsdBox.slice(hvcC.dataStart, hvcC.end);
    const codec = buildHevcCodecString(fourCC, desc);
    if (!codec) return null;
    return { codec, description: desc, codedWidth, codedHeight };
  }

  if (fourCC === 'av01') {
    const av1C = findBox(configBoxes, 'av1C');
    if (!av1C || av1C.end - av1C.dataStart < 4) return null;
    const desc = stsdBox.slice(av1C.dataStart, av1C.end);
    const codec = buildAv1CodecString(desc);
    if (!codec) return null;
    return { codec, description: desc, codedWidth, codedHeight };
  }

  if (fourCC === 'vp09') {
    const vpcC = findBox(configBoxes, 'vpcC');
    if (!vpcC || vpcC.end - vpcC.dataStart < 8) return null;
    const base = vpcC.dataStart + 4; // skip fullbox version/flags
    const profile = stsdBox[base];
    const level = stsdBox[base + 1];
    const bitDepth = (stsdBox[base + 2] >>> 4) & 0x0f;
    const codec = `vp09.${String(profile).padStart(2, '0')}.${String(level).padStart(2, '0')}.${String(bitDepth || 8).padStart(2, '0')}`;
    return { codec, codedWidth, codedHeight };
  }

  return null;
};

/**
 * Extracts a keyframe-aligned linear WebCodecs `VideoDecoder` feed plan from raw MP4 bytes
 * for `[startSec, endSec]` so GIF and WebM exporters can decode at 200-500fps with zero seeks.
 */
export const extractMp4VideoDecoderTrack = (
  sourceBytes: Uint8Array,
  startSec: number,
  endSec: number
): Mp4VideoDecodePlan | null => {
  const { videoTrack } = parseMp4Tracks(sourceBytes);
  if (!videoTrack || videoTrack.samples.length === 0) return null;

  const codecInfo = extractVideoCodecFromStsd(videoTrack.stsdBox);
  if (!codecInfo) return null;

  const totalDurationSec = getTrackDurationSec(videoTrack);
  if (totalDurationSec <= 0) return null;

  const safeStartSec = Math.max(0, Math.min(startSec, Math.max(0, totalDurationSec - 0.1)));
  const safeEndSec = Math.max(
    Math.min(totalDurationSec, safeStartSec + 0.1),
    Math.min(endSec, totalDurationSec)
  );

  const vSamples = videoTrack.samples;
  const vStartTick = Math.round(safeStartSec * videoTrack.timescale);
  const vEndTick = Math.round(safeEndSec * videoTrack.timescale);

  let vTargetIdx = 0;
  for (let i = 0; i < vSamples.length; i++) {
    if (vSamples[i].dts <= vStartTick) {
      vTargetIdx = i;
    } else {
      break;
    }
  }

  let vStartIdx = vTargetIdx;
  while (vStartIdx > 0 && !vSamples[vStartIdx].isSync) {
    vStartIdx--;
  }

  let vEndIdx = vStartIdx;
  for (let i = vStartIdx; i < vSamples.length; i++) {
    if (vSamples[i].dts <= vEndTick) {
      vEndIdx = i;
    } else {
      break;
    }
  }
  if (videoTrack.hasCtts && vEndIdx + 1 < vSamples.length) {
    vEndIdx = Math.min(vSamples.length - 1, vEndIdx + 6);
  }

  const sliced = vSamples.slice(vStartIdx, vEndIdx + 1);
  if (sliced.length === 0) return null;

  const timescale = videoTrack.timescale;
  const samples: Mp4VideoDecodeSample[] = [];
  const keyframeIndices: number[] = [];

  for (let i = 0; i < sliced.length; i++) {
    const s = sliced[i];
    const ptsTicks = s.dts + s.ctsOffset;
    const timestampUs = Math.round((ptsTicks / timescale) * 1_000_000);
    const durationUs = Math.max(1000, Math.round((s.duration / timescale) * 1_000_000));
    if (s.isSync) {
      keyframeIndices.push(i);
    }
    samples.push({
      data: sourceBytes.subarray(s.offset, s.offset + s.size),
      timestampUs,
      durationUs,
      isKey: s.isSync,
    });
  }

  const rotationDeg = parseTkhdRotationDeg(videoTrack.matrix);
  const codedWidth = codecInfo.codedWidth || videoTrack.width || 576;
  const codedHeight = codecInfo.codedHeight || videoTrack.height || 1024;
  const swapped = rotationDeg === 90 || rotationDeg === 270;
  const displayWidth = swapped ? codedHeight : codedWidth;
  const displayHeight = swapped ? codedWidth : codedHeight;

  return {
    codec: codecInfo.codec,
    description: codecInfo.description,
    codedWidth,
    codedHeight,
    displayWidth,
    displayHeight,
    rotationDeg,
    startUs: Math.round(safeStartSec * 1_000_000),
    endUs: Math.round(safeEndSec * 1_000_000),
    samples,
    keyframeIndices,
  };
};
