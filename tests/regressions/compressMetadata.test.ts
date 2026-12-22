/**
 * Compress must not carry the source photo's EXIF block (GPS position, camera
 * make and model, dates) into its download. agents:t_b7687fe5 measured 4 of 6
 * planted markers surviving Compress in Chrome, because imageService.compress
 * passed preserveExif: true to browser-image-compression.
 *
 * jsdom cannot draw on a canvas, so the library is replaced by a stand-in that
 * keeps the library's own last step: when preserveExif is set and the input is
 * a JPEG, it runs the real copyExifWithoutOrientation from
 * browser-image-compression 2.0.2 (lib/index.js), which pastes the source's
 * EXIF segment into the output. The stand-in's "canvas" output is untagged.jpg,
 * which carries no metadata.
 *
 * Fixtures: tagged.jpg (agents:t_817d8e17) has six planted text markers and
 * orientation 6. gps.jpg (agents:t_2fc3ef44) has GPS latitude, longitude and a
 * datum marker, camera make and model markers, and orientation 6.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

type Options = { preserveExif?: boolean; fileType?: string };

const NOTICE_FIXTURES = join(__dirname, '../fixtures/export-notice');
const GPS_FIXTURES = join(__dirname, '../fixtures/compress-metadata');
const bytes = (dir: string, name: string) => new Uint8Array(readFileSync(join(dir, name)));

const calls: Options[] = [];

vi.mock('browser-image-compression', async (importOriginal) => {
  const actual = (await importOriginal()) as {
    default: { copyExifWithoutOrientation: (src: Blob, dest: Blob) => Promise<Blob> };
  };
  const copyExif = actual.default.copyExifWithoutOrientation;
  const canvasOutput = () =>
    new File([bytes(NOTICE_FIXTURES, 'untagged.jpg')], 'image', { type: 'image/jpeg' });
  return {
    default: async (file: File, options: Options) => {
      calls.push(options);
      const out: Blob = canvasOutput();
      const sameType = !options.fileType || options.fileType === file.type;
      if (options.preserveExif && file.type === 'image/jpeg' && sameType) {
        return copyExif(file, out);
      }
      return out;
    },
  };
});

const MARKERS = [
  'ZQA_EXIF_DESCRIPTION_PLUME_41',
  'ZQA_EXIF_MAKE_SILT_52',
  'ZQA_EXIF_MODEL_LANTERN_63',
  'ZQA_EXIF_SOFTWARE_REED_74',
  'ZQA_JPEG_COMMENT_QUARTZ_85',
  'ZQA_XMP_TITLE_CINDER_96',
  'ZQA_GPS_MAKE_HARBOR_18',
  'ZQA_GPS_MODEL_BEACON_29',
  'ZQA_GPS_DATUM_ORBIT_17',
];

function markersIn(data: Uint8Array) {
  const text = new TextDecoder('latin1').decode(data);
  return MARKERS.filter((marker) => text.includes(marker));
}

/** True when a JPEG has an APP1 segment starting with "Exif\0\0" before its scan data. */
function hasExifSegment(data: Uint8Array) {
  let pos = 2;
  while (pos + 4 <= data.length && data[pos] === 0xff) {
    const marker = data[pos + 1];
    if (marker === 0xda) return false;
    const length = (data[pos + 2] << 8) | data[pos + 3];
    const id = new TextDecoder('latin1').decode(data.slice(pos + 4, pos + 10));
    if (marker === 0xe1 && id === 'Exif\0\0') return true;
    pos += 2 + length;
  }
  return false;
}

async function compress(name: string, dir: string) {
  const { imageService } = await import('@/services/imageService');
  const input = new Blob([bytes(dir, name)], { type: 'image/jpeg' });
  const output = await imageService.compress(input, { quality: 70 });
  return new Uint8Array(await output.arrayBuffer());
}

describe('Compress drops camera and location metadata', () => {
  it('fixtures are the recorded files, and the tagged ones carry their markers', () => {
    const sha = (dir: string, name: string) =>
      createHash('sha256').update(bytes(dir, name)).digest('hex');
    expect(sha(NOTICE_FIXTURES, 'tagged.jpg')).toBe(
      '44dadb3b8a6f19d6045b6b7faecc1ca007d288d9e577181b9f8374c182fc40ed'
    );
    expect(sha(NOTICE_FIXTURES, 'untagged.jpg')).toBe(
      'd1a1cdb6872a5cd2216f9bb188f0dd6799207d6a9492b7e9ffd10102751ed403'
    );
    expect(sha(GPS_FIXTURES, 'gps.jpg')).toBe(
      '6f8dded5c1834359f310ffeef5eece9dc5bcf7afef16db8debe7597df2bf2b18'
    );
    expect(markersIn(bytes(NOTICE_FIXTURES, 'tagged.jpg'))).toHaveLength(6);
    expect(markersIn(bytes(GPS_FIXTURES, 'gps.jpg'))).toEqual([
      'ZQA_GPS_MAKE_HARBOR_18',
      'ZQA_GPS_MODEL_BEACON_29',
      'ZQA_GPS_DATUM_ORBIT_17',
    ]);
    expect(hasExifSegment(bytes(GPS_FIXTURES, 'gps.jpg'))).toBe(true);
    expect(hasExifSegment(bytes(NOTICE_FIXTURES, 'untagged.jpg'))).toBe(false);
    expect(markersIn(bytes(NOTICE_FIXTURES, 'untagged.jpg'))).toEqual([]);
  });

  it('asks the library not to copy EXIF', async () => {
    calls.length = 0;
    await compress('tagged.jpg', NOTICE_FIXTURES);
    expect(calls).toHaveLength(1);
    expect(calls[0].preserveExif).toBeFalsy();
  });

  it('a tagged photo keeps none of its camera markers', async () => {
    const out = await compress('tagged.jpg', NOTICE_FIXTURES);
    expect(markersIn(out)).toEqual([]);
    expect(hasExifSegment(out)).toBe(false);
  });

  it('a photo with GPS keeps no GPS, camera or EXIF block', async () => {
    const out = await compress('gps.jpg', GPS_FIXTURES);
    expect(markersIn(out)).toEqual([]);
    expect(hasExifSegment(out)).toBe(false);
  });
});
