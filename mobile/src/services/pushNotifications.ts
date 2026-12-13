import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';

/**
 * Request permission and resolve this device's Expo push token.
 *
 * Best-effort by contract: it is called from the auth flow (on login), so it
 * must NEVER throw. It returns:
 *   - null on a simulator/emulator (remote push only works on real hardware),
 *   - null if the user declines the OS permission,
 *   - null on any SDK/credential error,
 *   - the Expo push token string otherwise.
 *
 * The caller persists the returned token via DatabaseService.registerPushToken.
 */
export async function registerForPushNotificationsAsync(): Promise<string | null> {
  try {
    // Remote push is a no-op on simulators; short-circuit before prompting.
    if (!Device.isDevice) return null;

    const { status: existing } = await Notifications.getPermissionsAsync();
    let status = existing;
    if (existing !== 'granted') {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== 'granted') return null;

    // Android requires an explicit channel before notifications display.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Bilinç',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }

    const projectId =
      (Constants.expoConfig as any)?.extra?.eas?.projectId ??
      (Constants as any).easConfig?.projectId;

    const { data } = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    return data ?? null;
  } catch {
    // Swallow: registration failure must not break login. A missing token just
    // means this device won't receive push until a later successful register.
    return null;
  }
}
