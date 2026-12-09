const NOTIFY_LATER = 'postmaennche-notify-later';

export function notificationState(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

export async function askNotifications() {
  await Notification.requestPermission();
  window.dispatchEvent(new Event('notify-permission'));
}

/** Whether to offer notifications: the browser has not asked yet and the user did not postpone it. */
export const notifyAsk = () => notificationState() === 'default' && !notifyLater();

function notifyLater(): boolean {
  try {
    return localStorage.getItem(NOTIFY_LATER) === '1';
  } catch {
    return false;
  }
}

export function setNotifyLater() {
  try {
    localStorage.setItem(NOTIFY_LATER, '1');
  } catch {
    // Storage can be blocked; the bar then returns on the next load.
  }
}
