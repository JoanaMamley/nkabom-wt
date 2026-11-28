import { TestBed } from '@angular/core/testing';

import {
  fitWithin,
  JPEG_QUALITIES,
  MAX_PHOTO_SIDE,
  PhotoResizer,
  TARGET_PHOTO_BYTES,
  UnreadablePhotoError,
} from './photo-resize';

describe('fitWithin', () => {
  it('shrinks the longest side to the limit, keeping the shape', () => {
    expect(fitWithin(4000, 3000, 800)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(3024, 4032, 800)).toEqual({ width: 600, height: 800 });
  });

  it('never enlarges a small photo', () => {
    expect(fitWithin(400, 300, 800)).toEqual({ width: 400, height: 300 });
  });
});

// jsdom cannot decode images or draw, so these stand in for the browser: an image of a given size,
// and a canvas whose JPEGs are the sizes listed, one per quality tried.
describe('PhotoResizer (NKB-302)', () => {
  // jsdom never loads images and only pretends to have toBlob, so these replace them for each test
  // and put back what was there after.
  const srcBefore = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  const stubbed: [object, string, PropertyDescriptor | undefined][] = [];
  function stub(target: object, name: string, value: unknown): void {
    stubbed.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
    Object.defineProperty(target, name, { value, configurable: true, writable: true });
  }
  let jpegSizes: number[];
  let qualities: number[];
  let drawn: { width: number; height: number } | null;
  let decodes: boolean;

  beforeEach(() => {
    jpegSizes = [];
    qualities = [];
    drawn = null;
    decodes = true;
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    // Setting src loads the image, or fails as a file that is not one would.
    stubbed.push([HTMLImageElement.prototype, 'src', srcBefore]);
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      set(this: HTMLImageElement) {
        setTimeout(() => this.dispatchEvent(new Event(decodes ? 'load' : 'error')));
      },
    });
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(4000);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(3000);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return {
        fillRect: vi.fn(),
        drawImage: () => (drawn = { width: this.width, height: this.height }),
      } as unknown as CanvasRenderingContext2D;
    } as never);
    stub(
      HTMLCanvasElement.prototype,
      'toBlob',
      (done: BlobCallback, type: string, quality: number) => {
        qualities.push(quality);
        done(new Blob([new Uint8Array(jpegSizes.shift() ?? 1)], { type }));
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [target, name, before] of stubbed.splice(0).reverse()) {
      if (before) {
        Object.defineProperty(target, name, before);
      } else {
        delete (target as Record<string, unknown>)[name];
      }
    }
  });

  const original = (bytes: number, name = 'IMG_0042.png', type = 'image/png') =>
    new File([new Uint8Array(bytes)], name, { type });

  it(`draws the photo ${MAX_PHOTO_SIDE} pixels on its longest side and saves it as JPEG`, async () => {
    jpegSizes = [90_000];
    const resized = await TestBed.inject(PhotoResizer).resize(original(3_000_000));

    expect(drawn).toEqual({ width: 800, height: 600 });
    expect(resized.type).toBe('image/jpeg');
    expect(resized.name).toBe('IMG_0042.jpg');
    expect(resized.size).toBe(90_000);
    expect(qualities).toEqual([JPEG_QUALITIES[0]]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  });

  it('tries lower qualities until the photo is small enough', async () => {
    jpegSizes = [TARGET_PHOTO_BYTES + 1, TARGET_PHOTO_BYTES - 1];
    const resized = await TestBed.inject(PhotoResizer).resize(original(3_000_000));

    expect(qualities).toEqual([JPEG_QUALITIES[0], JPEG_QUALITIES[1]]);
    expect(resized.size).toBe(TARGET_PHOTO_BYTES - 1);
  });

  it('keeps the lowest quality when none reaches the target', async () => {
    jpegSizes = JPEG_QUALITIES.map(() => TARGET_PHOTO_BYTES * 2);
    const resized = await TestBed.inject(PhotoResizer).resize(original(3_000_000));

    expect(qualities).toEqual([...JPEG_QUALITIES]);
    expect(resized.size).toBe(TARGET_PHOTO_BYTES * 2);
  });

  it('keeps the original when it is already smaller', async () => {
    jpegSizes = [60_000];
    const small = original(50_000, 'me.jpg', 'image/jpeg');

    expect(await TestBed.inject(PhotoResizer).resize(small)).toBe(small);
  });

  it('refuses a file the browser cannot open as an image', async () => {
    decodes = false;

    await expect(TestBed.inject(PhotoResizer).resize(original(1000))).rejects.toBeInstanceOf(
      UnreadablePhotoError,
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  });
});
