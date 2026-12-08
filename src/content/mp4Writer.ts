/**
 * Zero-dependency, faststart (`ftyp` -> `moov` -> `mdat`) ISO BMFF (MP4) muxer
 * for single-track H.264 / AVC (`avc1`) video streams produced by WebCodecs VideoEncoder.
 *
 * Handles both length-prefixed AVCC samples (with `AVCDecoderConfigurationRecord` metadata)
 * and Annex-B start-code samples (automatically extracting SPS/PPS to synthesize `avcC`
 * and converting NAL units to 4-byte length-prefixed AVCC).
 */

export interface Mp4ColorSpace {
  primaries?: string | null;
  transfer?: string | null;
  matrix?: string | null;
  fullRange?: boolean | null;
}

export interface Mp4SampleInput {
  data: Uint8Array;
  durationUs: number;
  isKeyFrame: boolean;
  isAnnexB?: boolean;
}

interface StoredMp4Sample {
  data: Uint8Array;
  durationTicks: number;
  isKeyFrame: boolean;
}

const DEFAULT_TIMESCALE = 90_000;

const writeAscii = (out: Uint8Array, offset: number, text: string): void => {
  for (let i = 0; i < text.length; i++) {
    out[offset + i] = text.charCodeAt(i) & 0xff;
  }
};

const makeBox = (type: string, ...payloads: Uint8Array[]): Uint8Array => {
  let payloadSize = 0;
  for (const p of payloads) payloadSize += p.byteLength;
  const totalSize = 8 + payloadSize;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, totalSize, false);
  writeAscii(out, 4, type);
  let offset = 8;
  for (const p of payloads) {
    out.set(p, offset);
    offset += p.byteLength;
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

const hasAnnexBStartCode = (data: Uint8Array): boolean => {
  if (data.byteLength < 4) return false;
  if (data[0] === 0 && data[1] === 0 && data[2] === 1) return true;
  return data[0] === 0 && data[1] === 0 && data[2] === 0 && data[3] === 1;
};

/**
 * Splits an Annex-B H.264 byte stream into individual NAL units (without start codes).
 */
export const splitAnnexBNalus = (data: Uint8Array): Uint8Array[] => {
  const nalus: Uint8Array[] = [];
  const len = data.byteLength;
  let i = 0;

  const findStartCode = (from: number): { pos: number; size: number } | null => {
    for (let idx = from; idx <= len - 3; idx++) {
      if (data[idx] === 0 && data[idx + 1] === 0) {
        if (data[idx + 2] === 1) {
          return { pos: idx, size: 3 };
        }
        if (idx <= len - 4 && data[idx + 2] === 0 && data[idx + 3] === 1) {
          return { pos: idx, size: 4 };
        }
      }
    }
    return null;
  };

  let cur = findStartCode(i);
  while (cur) {
    const nalStart = cur.pos + cur.size;
    const next = findStartCode(nalStart);
    const nalEnd = next ? next.pos : len;
    if (nalEnd > nalStart) {
      nalus.push(data.subarray(nalStart, nalEnd));
    }
    cur = next;
    i = nalEnd;
  }

  return nalus;
};

/**
 * Builds an ISO/IEC 14496-15 `AVCDecoderConfigurationRecord` (`avcC` payload)
 * from raw SPS and PPS NAL units.
 */
export const buildAvcCFromSpsPps = (spsList: Uint8Array[], ppsList: Uint8Array[]): Uint8Array => {
  if (spsList.length === 0 || ppsList.length === 0 || spsList[0].byteLength < 4) {
    throw new Error('Cannot build avcC: missing valid H.264 SPS/PPS NAL units');
  }

  const firstSps = spsList[0];
  const profileIdc = firstSps[1];
  const profileCompat = firstSps[2];
  const levelIdc = firstSps[3];

  const needsHighExt =
    profileIdc === 100 || profileIdc === 110 || profileIdc === 122 || profileIdc === 144;

  let size = 7 + (needsHighExt ? 4 : 0);
  for (const sps of spsList) size += 2 + sps.byteLength;
  for (const pps of ppsList) size += 2 + pps.byteLength;

  const out = new Uint8Array(size);
  let pos = 0;
  out[pos++] = 1; // configurationVersion
  out[pos++] = profileIdc;
  out[pos++] = profileCompat;
  out[pos++] = levelIdc;
  out[pos++] = 0xff; // 6 reserved 1-bits + lengthSizeMinusOne (3 => 4-byte lengths)
  out[pos++] = 0xe0 | (spsList.length & 0x1f);

  for (const sps of spsList) {
    out[pos++] = (sps.byteLength >>> 8) & 0xff;
    out[pos++] = sps.byteLength & 0xff;
    out.set(sps, pos);
    pos += sps.byteLength;
  }

  out[pos++] = ppsList.length & 0xff;
  for (const pps of ppsList) {
    out[pos++] = (pps.byteLength >>> 8) & 0xff;
    out[pos++] = pps.byteLength & 0xff;
    out.set(pps, pos);
    pos += pps.byteLength;
  }

  if (needsHighExt) {
    // 4:2:0 chroma_format (1), 8-bit luma (0), 8-bit chroma (0), 0 SPS ext
    out[pos++] = 0xfd;
    out[pos++] = 0xf8;
    out[pos++] = 0xf8;
    out[pos++] = 0x00;
  }

  return out;
};

const convertNalusToAvccSample = (nalus: Uint8Array[]): Uint8Array => {
  let total = 0;
  for (const nalu of nalus) {
    total += 4 + nalu.byteLength;
  }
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

const mapColorPrimaries = (primaries?: string | null): number | null => {
  if (primaries === 'bt709') return 1;
  if (primaries === 'bt470bg') return 5;
  if (primaries === 'smpte170m') return 6;
  return null;
};

const mapColorTransfer = (transfer?: string | null): number | null => {
  if (transfer === 'bt709') return 1;
  if (transfer === 'smpte170m') return 6;
  if (transfer === 'linear') return 8;
  if (transfer === 'iec61966-2-1') return 13;
  return null;
};

const mapColorMatrix = (matrix?: string | null): number | null => {
  if (matrix === 'rgb') return 0;
  if (matrix === 'bt709') return 1;
  if (matrix === 'bt470bg') return 5;
  if (matrix === 'smpte170m') return 6;
  return null;
};

const buildUnityMatrix = (): Uint8Array => {
  const mat = new Uint8Array(36);
  const v = new DataView(mat.buffer);
  v.setUint32(0, 0x00010000, false);
  v.setUint32(16, 0x00010000, false);
  v.setUint32(32, 0x40000000, false);
  return mat;
};

export const isMp4Bytes = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength < 12) return false;
  return (
    bytes[4] === 0x66 && // f
    bytes[5] === 0x74 && // t
    bytes[6] === 0x79 && // y
    bytes[7] === 0x70 // p
  );
};

export class FastMp4Writer {
  private readonly width: number;
  private readonly height: number;
  private readonly timescale: number;
  private avcC: Uint8Array | null = null;
  private colorSpace: Mp4ColorSpace | null = null;
  private readonly samples: StoredMp4Sample[] = [];
  private readonly spsList: Uint8Array[] = [];
  private readonly ppsList: Uint8Array[] = [];

  constructor(width: number, height: number, timescale = DEFAULT_TIMESCALE) {
    this.width = Math.max(2, width | 0);
    this.height = Math.max(2, height | 0);
    this.timescale = Math.max(1, timescale | 0);
  }

  public setAvcConfig(avcC: Uint8Array): void {
    if (avcC.byteLength >= 7) {
      this.avcC = new Uint8Array(avcC);
    }
  }

  public setColorSpace(colorSpace: Mp4ColorSpace | null | undefined): void {
    if (colorSpace) {
      this.colorSpace = colorSpace;
    }
  }

  public addSample(input: Mp4SampleInput): void {
    const durationUs = input.durationUs > 0 ? input.durationUs : 100_000;
    const durationTicks = Math.max(1, Math.round((durationUs * this.timescale) / 1_000_000));

    let sampleData = input.data;
    const treatAsAnnexB = Boolean(input.isAnnexB) || (!this.avcC && hasAnnexBStartCode(sampleData));

    if (treatAsAnnexB) {
      const nalus = splitAnnexBNalus(sampleData);
      const videoNalus: Uint8Array[] = [];
      for (const nalu of nalus) {
        if (nalu.byteLength === 0) continue;
        const nalType = nalu[0] & 0x1f;
        if (nalType === 7) {
          if (this.spsList.length === 0) {
            this.spsList.push(new Uint8Array(nalu));
          }
        } else if (nalType === 8) {
          if (this.ppsList.length === 0) {
            this.ppsList.push(new Uint8Array(nalu));
          }
        } else {
          videoNalus.push(nalu);
        }
      }
      if (!this.avcC && this.spsList.length > 0 && this.ppsList.length > 0) {
        this.avcC = buildAvcCFromSpsPps(this.spsList, this.ppsList);
      }
      if (videoNalus.length === 0) {
        return;
      }
      sampleData = convertNalusToAvccSample(videoNalus);
    }

    if (sampleData.byteLength === 0) {
      return;
    }

    this.samples.push({
      data: sampleData,
      durationTicks,
      isKeyFrame: input.isKeyFrame,
    });
  }

  public finish(): Uint8Array {
    if (this.samples.length === 0) {
      throw new Error('Cannot finalize MP4: no encoded video samples');
    }
    if (!this.avcC) {
      if (this.spsList.length > 0 && this.ppsList.length > 0) {
        this.avcC = buildAvcCFromSpsPps(this.spsList, this.ppsList);
      } else {
        throw new Error('Cannot finalize MP4: missing H.264 decoder configuration (avcC)');
      }
    }

    let totalDurationTicks = 0;
    let totalMdatBytes = 0;
    for (const s of this.samples) {
      totalDurationTicks += s.durationTicks;
      totalMdatBytes += s.data.byteLength;
    }

    const ftyp = this.buildFtyp();
    const moov = this.buildMoov(totalDurationTicks);

    // Patch the single chunk offset inside the trailing `stco` box so `moov` precedes `mdat` (faststart)
    const mdatPayloadOffset = ftyp.byteLength + moov.byteLength + 8;
    const moovView = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
    moovView.setUint32(moov.byteLength - 4, mdatPayloadOffset, false);

    const mdatHeader = new Uint8Array(8);
    const mdatView = new DataView(mdatHeader.buffer);
    mdatView.setUint32(0, 8 + totalMdatBytes, false);
    writeAscii(mdatHeader, 4, 'mdat');

    const output = new Uint8Array(ftyp.byteLength + moov.byteLength + 8 + totalMdatBytes);
    let pos = 0;
    output.set(ftyp, pos);
    pos += ftyp.byteLength;
    output.set(moov, pos);
    pos += moov.byteLength;
    output.set(mdatHeader, pos);
    pos += 8;
    for (const s of this.samples) {
      output.set(s.data, pos);
      pos += s.data.byteLength;
    }

    return output;
  }

  private buildFtyp(): Uint8Array {
    const payload = new Uint8Array(24);
    const view = new DataView(payload.buffer);
    writeAscii(payload, 0, 'isom');
    view.setUint32(4, 0x00000200, false);
    writeAscii(payload, 8, 'isom');
    writeAscii(payload, 12, 'iso2');
    writeAscii(payload, 16, 'avc1');
    writeAscii(payload, 20, 'mp41');
    return makeBox('ftyp', payload);
  }

  private buildMoov(totalDurationTicks: number): Uint8Array {
    const mvhd = this.buildMvhd(totalDurationTicks);
    const trak = this.buildTrak(totalDurationTicks);
    return makeBox('moov', mvhd, trak);
  }

  private buildMvhd(totalDurationTicks: number): Uint8Array {
    const body = new Uint8Array(96);
    const view = new DataView(body.buffer);
    // creation_time (0), modification_time (4) = 0
    view.setUint32(8, this.timescale, false);
    view.setUint32(12, totalDurationTicks >>> 0, false);
    view.setUint32(16, 0x00010000, false); // rate 1.0
    view.setUint16(20, 0x0100, false); // volume 1.0
    // reserved: 10 bytes [22..31]
    body.set(buildUnityMatrix(), 32); // [32..67]
    // pre_defined: 24 bytes [68..91]
    view.setUint32(92, 2, false); // next_track_ID = 2
    return makeFullBox('mvhd', 0, 0, body);
  }

  private buildTrak(totalDurationTicks: number): Uint8Array {
    const tkhd = this.buildTkhd(totalDurationTicks);
    const mdia = this.buildMdia(totalDurationTicks);
    return makeBox('trak', tkhd, mdia);
  }

  private buildTkhd(totalDurationTicks: number): Uint8Array {
    const body = new Uint8Array(80);
    const view = new DataView(body.buffer);
    // creation_time (0), modification_time (4) = 0
    view.setUint32(8, 1, false); // track_ID = 1
    // reserved (12) = 0
    view.setUint32(16, totalDurationTicks >>> 0, false);
    // reserved (20..27), layer (28), alternate_group (30), volume (32), reserved (34) = 0
    body.set(buildUnityMatrix(), 36); // [36..71]
    view.setUint32(72, (this.width << 16) >>> 0, false);
    view.setUint32(76, (this.height << 16) >>> 0, false);
    // flags = 0x000003 (track_enabled | track_in_movie)
    return makeFullBox('tkhd', 0, 0x000003, body);
  }

  private buildMdia(totalDurationTicks: number): Uint8Array {
    const mdhd = this.buildMdhd(totalDurationTicks);
    const hdlr = this.buildHdlr();
    const minf = this.buildMinf();
    return makeBox('mdia', mdhd, hdlr, minf);
  }

  private buildMdhd(totalDurationTicks: number): Uint8Array {
    const body = new Uint8Array(20);
    const view = new DataView(body.buffer);
    view.setUint32(8, this.timescale, false);
    view.setUint32(12, totalDurationTicks >>> 0, false);
    view.setUint16(16, 0x55c4, false); // 'und'
    return makeFullBox('mdhd', 0, 0, body);
  }

  private buildHdlr(): Uint8Array {
    const name = 'VideoHandler\0';
    const body = new Uint8Array(20 + name.length);
    writeAscii(body, 4, 'vide');
    writeAscii(body, 20, name);
    return makeFullBox('hdlr', 0, 0, body);
  }

  private buildMinf(): Uint8Array {
    const vmhd = makeFullBox('vmhd', 0, 1, new Uint8Array(8));

    const urlBox = makeFullBox('url ', 0, 1);
    const drefCount = new Uint8Array(4);
    new DataView(drefCount.buffer).setUint32(0, 1, false);
    const dref = makeFullBox('dref', 0, 0, drefCount, urlBox);
    const dinf = makeBox('dinf', dref);

    const stbl = this.buildStbl();
    return makeBox('minf', vmhd, dinf, stbl);
  }

  private buildStbl(): Uint8Array {
    const stsd = this.buildStsd();
    const stts = this.buildStts();
    const stss = this.buildStss();
    const stsc = this.buildStsc();
    const stsz = this.buildStsz();
    const stco = this.buildStco();

    // Keep `stco` as the final box so its 4-byte offset sits deterministically at `moov.byteLength - 4`
    return stss
      ? makeBox('stbl', stsd, stts, stss, stsc, stsz, stco)
      : makeBox('stbl', stsd, stts, stsc, stsz, stco);
  }

  private buildStsd(): Uint8Array {
    const avc1Header = new Uint8Array(78);
    const view = new DataView(avc1Header.buffer);
    view.setUint16(6, 1, false); // data_reference_index = 1
    view.setUint16(24, this.width, false);
    view.setUint16(26, this.height, false);
    view.setUint32(28, 0x00480000, false); // 72 dpi horiz
    view.setUint32(32, 0x00480000, false); // 72 dpi vert
    view.setUint16(40, 1, false); // frame_count = 1
    view.setUint16(74, 0x0018, false); // depth = 24
    view.setInt16(76, -1, false); // pre_defined = -1

    const avcCBox = makeBox('avcC', this.avcC!);

    const paspPayload = new Uint8Array(8);
    const paspView = new DataView(paspPayload.buffer);
    paspView.setUint32(0, 1, false);
    paspView.setUint32(4, 1, false);
    const paspBox = makeBox('pasp', paspPayload);

    const avc1Children: Uint8Array[] = [avc1Header, avcCBox, paspBox];

    const colrBox = this.buildColr();
    if (colrBox) {
      avc1Children.push(colrBox);
    }

    const avc1 = makeBox('avc1', ...avc1Children);
    const entryCount = new Uint8Array(4);
    new DataView(entryCount.buffer).setUint32(0, 1, false);
    return makeFullBox('stsd', 0, 0, entryCount, avc1);
  }

  private buildColr(): Uint8Array | null {
    if (!this.colorSpace) return null;
    const primaries = mapColorPrimaries(this.colorSpace.primaries);
    const transfer = mapColorTransfer(this.colorSpace.transfer);
    const matrix = mapColorMatrix(this.colorSpace.matrix);
    if (primaries === null || transfer === null || matrix === null) {
      return null;
    }
    const payload = new Uint8Array(11);
    const view = new DataView(payload.buffer);
    writeAscii(payload, 0, 'nclx');
    view.setUint16(4, primaries, false);
    view.setUint16(6, transfer, false);
    view.setUint16(8, matrix, false);
    payload[10] = this.colorSpace.fullRange ? 0x80 : 0x00;
    return makeBox('colr', payload);
  }

  private buildStts(): Uint8Array {
    // Run-length encode consecutive samples with equal durationTicks
    const runs: { count: number; delta: number }[] = [];
    for (const s of this.samples) {
      const last = runs[runs.length - 1];
      if (last && last.delta === s.durationTicks) {
        last.count++;
      } else {
        runs.push({ count: 1, delta: s.durationTicks });
      }
    }

    const body = new Uint8Array(4 + runs.length * 8);
    const view = new DataView(body.buffer);
    view.setUint32(0, runs.length, false);
    let pos = 4;
    for (const run of runs) {
      view.setUint32(pos, run.count, false);
      view.setUint32(pos + 4, run.delta, false);
      pos += 8;
    }
    return makeFullBox('stts', 0, 0, body);
  }

  private buildStss(): Uint8Array | null {
    const syncIndices: number[] = [];
    for (let i = 0; i < this.samples.length; i++) {
      if (this.samples[i].isKeyFrame) {
        syncIndices.push(i + 1); // 1-based sample number
      }
    }
    if (syncIndices.length === 0 || syncIndices.length === this.samples.length) {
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
  }

  private buildStsc(): Uint8Array {
    const body = new Uint8Array(16);
    const view = new DataView(body.buffer);
    view.setUint32(0, 1, false); // entry_count = 1
    view.setUint32(4, 1, false); // first_chunk = 1
    view.setUint32(8, this.samples.length, false); // samples_per_chunk = N
    view.setUint32(12, 1, false); // sample_description_index = 1
    return makeFullBox('stsc', 0, 0, body);
  }

  private buildStsz(): Uint8Array {
    const body = new Uint8Array(8 + this.samples.length * 4);
    const view = new DataView(body.buffer);
    view.setUint32(0, 0, false); // variable sample sizes
    view.setUint32(4, this.samples.length, false);
    let pos = 8;
    for (const s of this.samples) {
      view.setUint32(pos, s.data.byteLength, false);
      pos += 4;
    }
    return makeFullBox('stsz', 0, 0, body);
  }

  private buildStco(): Uint8Array {
    const body = new Uint8Array(8);
    const view = new DataView(body.buffer);
    view.setUint32(0, 1, false); // entry_count = 1
    view.setUint32(4, 0, false); // patched in finish()
    return makeFullBox('stco', 0, 0, body);
  }
}
