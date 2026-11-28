import { Injectable } from '@angular/core';

// Resizing photos in the browser before they upload (FR-2.3, NKB-302), so each is about 100 KB in
// Workers KV (README, Photo storage) and a member on a slow connection sends far less.

/** The longest side of a stored photo, in pixels: plenty for the directory and profile. */
export const MAX_PHOTO_SIDE = 800;

/** The size to aim for. A photo still bigger at the best quality tries the next one down. */
export const TARGET_PHOTO_BYTES = 150 * 1024;

/** JPEG qualities to try, best first. The last one is kept whatever its size. */
export const JPEG_QUALITIES = [0.82, 0.7, 0.6] as const;

/** The width and height that fit within max on the longest side, never larger than the photo. */
export function fitWithin(
  width: number,
  height: number,
  max: number,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** A photo the browser could not open, such as a damaged file or one only named .jpg. */
export class UnreadablePhotoError extends Error {
  constructor() {
    super('This photo could not be opened. Try another one.');
  }
}

/**
 * Shrinks a photo to MAX_PHOTO_SIDE and saves it as JPEG, which every browser can make (Safari
 * before 16 cannot make WebP). Transparent parts of a PNG turn white rather than black. The
 * original is kept when it is already smaller, as a small JPEG would only lose quality.
 */
@Injectable({ providedIn: 'root' })
export class PhotoResizer {
  async resize(file: File): Promise<File> {
    const { image, close } = await this.open(file);
    try {
      return await this.shrink(file, image);
    } finally {
      close();
    }
  }

  private async shrink(file: File, image: HTMLImageElement): Promise<File> {
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, MAX_PHOTO_SIDE);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      return file;
    }
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = 'high';
    // An <img> already turns phone photos the right way up from their EXIF orientation.
    context.drawImage(image, 0, 0, width, height);

    let blob: Blob | null = null;
    for (const quality of JPEG_QUALITIES) {
      blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      );
      if (!blob || blob.size <= TARGET_PHOTO_BYTES) {
        break;
      }
    }
    if (!blob || blob.size >= file.size) {
      return file;
    }
    const name = file.name.replace(/\.[^.]*$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  }

  /** The photo opened as an image, and a function that frees it once drawn. */
  private async open(file: File): Promise<{ image: HTMLImageElement; close: () => void }> {
    const url = URL.createObjectURL(file);
    const close = () => URL.revokeObjectURL(url);
    const image = new Image();
    // The load events rather than image.decode(), which some iOS Safari versions reject for large
    // photos straight from the camera, so a good photo would be refused.
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new UnreadablePhotoError());
        image.src = url;
      });
    } catch (error) {
      close();
      throw error;
    }
    return { image, close };
  }
}
