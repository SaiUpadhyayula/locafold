import { describe, expect, it } from 'vitest';
import {
  checkDimensions,
  detectImage,
  inspectImage,
  parseTarget,
  physicalPixels,
  targetStatus,
} from './index';

describe('decimal byte targets', () => {
  it('uses decimal KB and treats equality as failure', () => {
    expect(parseTarget('300')).toBe(300_000);
    expect(targetStatus(299_999, 300_000)).toBe('met');
    expect(targetStatus(300_000, 300_000)).toBe('not-met');
    expect(targetStatus(300_001, 300_000)).toBe('not-met');
    expect(parseTarget('')).toBeUndefined();
  });
  it.each(['-1', '0', 'Infinity', 'no', '0.00001', '99999999999999999'])(
    'rejects invalid target %s',
    (value) => {
      expect(() => parseTarget(value)).toThrow();
    },
  );
});

describe('image validation', () => {
  it('rejects fake extensions and malformed content', () => {
    expect(() =>
      detectImage(new TextEncoder().encode('not an image.jpg')),
    ).toThrow();
    expect(() => inspectImage(new Uint8Array([255, 216, 255]))).toThrow();
  });
  it('reads PNG dimensions and rejects oversized decoded surfaces', () => {
    const bytes = new Uint8Array(33);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer);
    view.setUint32(8, 13);
    bytes.set([73, 72, 68, 82], 12);
    view.setUint32(16, 630);
    view.setUint32(20, 810);
    expect(inspectImage(bytes)).toEqual({
      mime: 'image/png',
      width: 630,
      height: 810,
    });
    view.setUint32(16, 10_001);
    expect(() => inspectImage(bytes)).toThrow();
  });
  it('rejects invalid or over-budget output dimensions', () => {
    expect(() => checkDimensions(0, 100)).toThrow();
    expect(() => checkDimensions(6000, 6000)).toThrow();
    expect(() => checkDimensions(3.5, 4)).toThrow();
  });
  it('rounds physical dimensions to whole pixels without promising density metadata', () => {
    expect(physicalPixels(51, 300)).toBe(602);
    expect(() => physicalPixels(51, 0)).toThrow();
    expect(() => physicalPixels(-1, 300)).toThrow();
  });
});
