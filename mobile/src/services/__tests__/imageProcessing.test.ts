/**
 * Unit tests for processStorefrontImage — the client-side resize + WEBP re-encode
 * that also strips EXIF/GPS (the KVKK control) before a user's storefront photo
 * ever leaves the device.
 */
import { Image } from 'react-native';

const mockManipulateAsync = jest.fn(async (..._args: any[]) => ({ uri: 'file:///tmp/out.webp' }));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: any[]) => mockManipulateAsync(...args),
  SaveFormat: { WEBP: 'webp', JPEG: 'jpeg', PNG: 'png' },
}));

import { processStorefrontImage, STOREFRONT_MAX_DIM } from '../imageProcessing';

function mockSize(width: number, height: number) {
  jest.spyOn(Image, 'getSize').mockImplementation(((uri: string, ok: any) => ok(width, height)) as any);
}

beforeEach(() => {
  mockManipulateAsync.mockClear();
});

describe('processStorefrontImage', () => {
  it('always re-encodes to WEBP (drops EXIF/GPS) and returns the processed uri', async () => {
    mockSize(800, 600);
    const out = await processStorefrontImage('file:///orig.jpg');
    expect(out).toBe('file:///tmp/out.webp');
    const [, , opts] = mockManipulateAsync.mock.calls[0];
    expect(opts).toMatchObject({ format: 'webp' });
  });

  it('does NOT resize an image already within the cap', async () => {
    mockSize(1200, 900);
    await processStorefrontImage('file:///small.jpg');
    const [, actions] = mockManipulateAsync.mock.calls[0];
    expect(actions).toEqual([]);
  });

  it('downscales the longest side by WIDTH for a landscape image', async () => {
    mockSize(4000, 3000);
    await processStorefrontImage('file:///wide.jpg');
    const [, actions] = mockManipulateAsync.mock.calls[0];
    expect(actions).toEqual([{ resize: { width: STOREFRONT_MAX_DIM } }]);
  });

  it('downscales the longest side by HEIGHT for a portrait image', async () => {
    mockSize(1500, 4000);
    await processStorefrontImage('file:///tall.jpg');
    const [, actions] = mockManipulateAsync.mock.calls[0];
    expect(actions).toEqual([{ resize: { height: STOREFRONT_MAX_DIM } }]);
  });

  it('still re-encodes (no resize) when measuring fails', async () => {
    jest.spyOn(Image, 'getSize').mockImplementation(((_uri: string, _ok: any, err: any) => err(new Error('nope'))) as any);
    await processStorefrontImage('file:///bad.jpg');
    const [, actions, opts] = mockManipulateAsync.mock.calls[0];
    expect(actions).toEqual([]);
    expect(opts).toMatchObject({ format: 'webp' });
  });
});
