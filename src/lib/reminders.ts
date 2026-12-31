import { Platform } from 'react-native';

type Slot = { hour: number; minute: number; title: string; body: string };

export const REMINDERS: Slot[] = [
  { hour: 8, minute: 0, title: 'وقت التمرين', body: 'ابدأ تمرينك الأول' },
  { hour: 12, minute: 0, title: 'اشرب مياه', body: 'تابع هدف المياه اليومي' },
  { hour: 18, minute: 0, title: 'راجع مهامك', body: 'باقي مهام اليوم في انتظارك' },
  { hour: 21, minute: 0, title: 'مراجعة اليوم', body: 'سجّل إنجازاتك قبل نهاية اليوم' },
];

let timers: ReturnType<typeof setTimeout>[] = [];

function clearTimers() {
  timers.forEach((t) => clearTimeout(t));
  timers = [];
}

function arm(slot: Slot) {
  const now = new Date();
  const next = new Date(now);
  next.setHours(slot.hour, slot.minute, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  const wait = next.getTime() - now.getTime();
  timers.push(
    setTimeout(() => {
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(slot.title, { body: slot.body });
        }
      } catch {
        /* notification display is best effort */
      }
      arm(slot);
    }, wait)
  );
}

/**
 * Browser reminders. There is no push without a server, so these fire while the
 * page is open (background tab included) and re-arm for the next day.
 */
export async function enableReminders(): Promise<string> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'الإشعارات مش مدعومة في المتصفح ده.';
  }
  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return 'المتصفح رافض الإشعارات. فعّلها من إعدادات الموقع وبعدين جرّب تاني.';
  }
  clearTimers();
  REMINDERS.forEach(arm);
  return 'التذكيرات اتفعّلت: ٨ الصبح، ١٢ الضهر، ٦ المغرب، ٩ بالليل. بتشتغل طول ما الصفحة مفتوحة.';
}

export function remindersEnabled(): boolean {
  return Platform.OS === 'web' && typeof Notification !== 'undefined' && Notification.permission === 'granted' && timers.length > 0;
}

export function stopReminders() {
  clearTimers();
}
