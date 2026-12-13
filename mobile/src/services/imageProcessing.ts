import * as ImageManipulator from 'expo-image-manipulator';
import { Image } from 'react-native';

// Longest-side cap for user-contributed storefront photos. Keeps the upload small
// and the served hero light; the bucket byte-cap (6 MB) is the hard backstop.
export const STOREFRONT_MAX_DIM = 1600;

/** Measure an image URI's intrinsic pixel size (RN Image.getSize wrapper). */
function measure(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) =>
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject),
  );
}

/**
 * Prepare a picked image for storefront upload:
 *   1. downscale so the LONGEST side is <= STOREFRONT_MAX_DIM (aspect preserved;
 *      never upscales a smaller image),
 *   2. re-encode as WEBP.
 *
 * The re-encode is also the KVKK control: re-encoding drops all EXIF metadata,
 * including GPS coordinates, from a user's original photo. Returns the processed
 * file URI (a fresh temp file); the caller uploads THAT, never the original.
 */
export async function processStorefrontImage(uri: string): Promise<string> {
  let actions: ImageManipulator.Action[] = [];
  try {
    const { width, height } = await measure(uri);
    if (Math.max(width, height) > STOREFRONT_MAX_DIM) {
      // Resize the longest side to the cap; the other side follows the aspect ratio.
      actions =
        width >= height
          ? [{ resize: { width: STOREFRONT_MAX_DIM } }]
          : [{ resize: { height: STOREFRONT_MAX_DIM } }];
    }
  } catch {
    // Couldn't measure (rare) — still re-encode (strips EXIF) without resizing.
  }
  const result = await ImageManipulator.manipulateAsync(uri, actions, {
    compress: 0.8,
    format: ImageManipulator.SaveFormat.WEBP,
  });
  return result.uri;
}
