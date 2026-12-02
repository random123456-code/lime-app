import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export type DeviceNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

const normalizePermission = (permission: string): DeviceNotificationPermission => {
  if (permission === 'granted' || permission === 'denied') return permission;
  return 'default';
};

export const checkDeviceNotificationPermission = async (): Promise<DeviceNotificationPermission> => {
  if (Capacitor.isNativePlatform()) {
    const { display } = await LocalNotifications.checkPermissions();
    return normalizePermission(display);
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
};

export const requestDeviceNotificationPermission = async (): Promise<DeviceNotificationPermission> => {
  if (Capacitor.isNativePlatform()) {
    const { display } = await LocalNotifications.requestPermissions();
    return normalizePermission(display);
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.requestPermission();
};

export const showDeviceNotification = async (id: number, title: string, body: string): Promise<void> => {
  if (Capacitor.isNativePlatform()) {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== 'granted') return;
    await LocalNotifications.schedule({
      notifications: [{ id, title, body, isExactNotification: false }],
    });
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(title, { body });
  }
};
