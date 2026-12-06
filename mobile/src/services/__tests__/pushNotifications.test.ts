/**
 * Unit tests for registerForPushNotificationsAsync().
 *
 * Registration is best-effort: it must NEVER throw into the auth flow. It
 * returns the Expo push token on success, or null on any of: not a physical
 * device, permission denied, or an SDK error.
 *
 * expo-notifications / expo-device / expo-constants are mocked so no native
 * code runs and each branch is controllable.
 */

// virtual: expo-notifications / expo-device are not installed in the test env
// (added via `npx expo install` for the app build); the mock stands in for both.
//
// The jest.fns are created INSIDE the factory, not captured from an outer const.
// Babel hoists the `import`→`require` above module-body `const`s, so a factory
// referencing an outer object would value-copy it while still undefined
// (the service's `import * as Notifications` snapshots props at import time).
// Creating them in the factory guarantees they exist when the service imports;
// the test grabs the same object (cached) via require() below.
jest.mock(
  'expo-notifications',
  () => ({
    getPermissionsAsync: jest.fn(),
    requestPermissionsAsync: jest.fn(),
    getExpoPushTokenAsync: jest.fn(),
    setNotificationChannelAsync: jest.fn(),
    AndroidImportance: { DEFAULT: 3 },
  }),
  { virtual: true },
);

// isDevice is exposed as a GETTER, not a plain value: the same wildcard-import
// interop value-copies plain data props once at import time, so a plain
// `{ isDevice }` snapshot can't be mutated per-test. A getter descriptor is
// preserved live, so `mockIsDevice` reassignments take effect.
let mockIsDevice = true;
jest.mock(
  'expo-device',
  () => ({
    get isDevice() {
      return mockIsDevice;
    },
  }),
  { virtual: true },
);

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { eas: { projectId: 'test-project-id' } } } },
}));

import { Platform } from 'react-native';
import { registerForPushNotificationsAsync } from '../pushNotifications';

// The cached mocked module — same jest.fn refs the service copied on import.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const mockNotifications = require('expo-notifications') as any;

function resetDefaults() {
  jest.clearAllMocks();
  mockIsDevice = true;
  (Platform as any).OS = 'ios';
  mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' });
  mockNotifications.requestPermissionsAsync.mockResolvedValue({ status: 'granted' });
  mockNotifications.getExpoPushTokenAsync.mockResolvedValue({ data: 'ExpoPushToken[abc]' });
}

beforeEach(resetDefaults);

describe('registerForPushNotificationsAsync', () => {
  it('returns null on a non-physical device without touching permissions', async () => {
    mockIsDevice = false;

    const token = await registerForPushNotificationsAsync();

    expect(token).toBeNull();
    expect(mockNotifications.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it('returns the token when permission is already granted, without re-requesting', async () => {
    const token = await registerForPushNotificationsAsync();

    expect(token).toBe('ExpoPushToken[abc]');
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockNotifications.getExpoPushTokenAsync).toHaveBeenCalledWith({
      projectId: 'test-project-id',
    });
  });

  it('requests permission when undetermined, then returns the token on grant', async () => {
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'undetermined' });
    mockNotifications.requestPermissionsAsync.mockResolvedValue({ status: 'granted' });

    const token = await registerForPushNotificationsAsync();

    expect(mockNotifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(token).toBe('ExpoPushToken[abc]');
  });

  it('returns null when permission is denied and never fetches a token', async () => {
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'undetermined' });
    mockNotifications.requestPermissionsAsync.mockResolvedValue({ status: 'denied' });

    const token = await registerForPushNotificationsAsync();

    expect(token).toBeNull();
    expect(mockNotifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it('creates the Android notification channel before fetching the token', async () => {
    (Platform as any).OS = 'android';

    await registerForPushNotificationsAsync();

    expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledWith(
      'default',
      expect.objectContaining({ importance: mockNotifications.AndroidImportance.DEFAULT }),
    );
  });

  it('does NOT create an Android channel on iOS', async () => {
    (Platform as any).OS = 'ios';

    await registerForPushNotificationsAsync();

    expect(mockNotifications.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it('returns null (never throws) when the SDK token fetch rejects', async () => {
    mockNotifications.getExpoPushTokenAsync.mockRejectedValue(new Error('no creds'));

    await expect(registerForPushNotificationsAsync()).resolves.toBeNull();
  });
});
