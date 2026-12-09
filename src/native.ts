// Device features, with the phone app's native plugins where available and
// web fallbacks in a browser. Everything here fails quietly: a missing
// capability never breaks reading.
import { registerPlugin } from '@capacitor/core';
import { native, platform } from './net';

export { native, platform };

// ---------------------------------------------------------------- haptics
let hapticsMod: typeof import('@capacitor/haptics') | null = null;
export async function haptic(kind: 'light' | 'medium' | 'select' = 'light') {
  try {
    if (native) {
      hapticsMod ??= await import('@capacitor/haptics');
      const { Haptics, ImpactStyle } = hapticsMod;
      if (kind === 'select') await Haptics.selectionStart().then(() => Haptics.selectionEnd());
      else await Haptics.impact({ style: kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light });
    } else navigator.vibrate?.(kind === 'medium' ? 14 : 7);
  } catch {
    /* no vibration motor */
  }
}

// ---------------------------------------------------------------- keep the screen on
let wakeLock: { release(): Promise<void> } | null = null;
export async function keepAwake(on: boolean) {
  try {
    if (native) {
      const { KeepAwake } = await import('@capacitor-community/keep-awake');
      await (on ? KeepAwake.keepAwake() : KeepAwake.allowSleep());
      return;
    }
    if (on && !wakeLock && 'wakeLock' in navigator) wakeLock = await (navigator as any).wakeLock.request('screen');
    else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* not supported */
  }
}
// A web wake lock is dropped when the page is hidden; take it again on return.
document.addEventListener('visibilitychange', () => {
  if (!native && !document.hidden && wakeLock) {
    wakeLock = null;
    keepAwake(true);
  }
});

// ---------------------------------------------------------------- saving & sharing
function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Save a file the reader can keep (notes, backups): the share sheet on a phone, a download on a computer. */
export async function saveFile(name: string, data: Blob | string, mime = 'text/plain'): Promise<void> {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  if (native) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const safe = name.replace(/[\\/:*?"<>|]+/g, '').slice(0, 120) || 'quire-file';
    const res = await Filesystem.writeFile({ path: safe, data: await toBase64(blob), directory: Directory.Cache });
    await Share.share({ title: safe, files: [res.uri] }).catch(() => undefined);
    return;
  }
  const file = new File([blob], name, { type: blob.type || mime });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Share text (and optionally an image) through the system share sheet. Returns false if sharing isn't available. */
export async function shareText(text: string, title = 'Quire', image?: Blob): Promise<boolean> {
  try {
    if (native) {
      const { Share } = await import('@capacitor/share');
      if (image) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const res = await Filesystem.writeFile({ path: `quote-${Date.now()}.png`, data: await toBase64(image), directory: Directory.Cache });
        await Share.share({ title, text, files: [res.uri] });
      } else await Share.share({ title, text });
      return true;
    }
    if (image) {
      const file = new File([image], 'quote.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text, title });
        return true;
      }
    }
    if (navigator.share) {
      await navigator.share({ text, title });
      return true;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return true;
  }
  return false;
}

// ---------------------------------------------------------------- system bars
export async function setSystemBars(opts: { dark: boolean; color: string; hidden?: boolean }) {
  if (!native) {
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', opts.color);
    return;
  }
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setStyle({ style: opts.dark ? Style.Dark : Style.Light });
    if (platform === 'android') await StatusBar.setBackgroundColor({ color: opts.color }).catch(() => undefined);
    await (opts.hidden ? StatusBar.hide() : StatusBar.show());
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------- orientation
export type Rotation = 'auto' | 'portrait' | 'landscape';
export async function lockRotation(r: Rotation) {
  try {
    if (native) {
      const { ScreenOrientation } = await import('@capacitor/screen-orientation');
      if (r === 'auto') await ScreenOrientation.unlock();
      else await ScreenOrientation.lock({ orientation: r });
    } else if (r === 'auto') (screen.orientation as any)?.unlock?.();
    else await (screen.orientation as any)?.lock?.(r);
  } catch {
    /* browsers only lock in fullscreen */
  }
}

// ---------------------------------------------------------------- reading reminder
export async function scheduleReminder(time: string | null, goalMinutes: number): Promise<'ok' | 'denied' | 'unsupported'> {
  if (!native) return 'unsupported';
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.cancel({ notifications: [{ id: 7001 }] });
    if (!time) return 'ok';
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') return 'denied';
    const [hour, minute] = time.split(':').map(Number);
    await LocalNotifications.schedule({
      notifications: [{
        id: 7001,
        title: 'A few pages before bed?',
        body: `Your ${goalMinutes}-minute reading goal is waiting. Your book is right where you left it.`,
        schedule: { on: { hour, minute }, repeats: true, allowWhileIdle: true },
      }],
    });
    return 'ok';
  } catch {
    return 'unsupported';
  }
}

// ---------------------------------------------------------------- volume keys (Android)
interface VolumeKeysPlugin {
  setEnabled(o: { enabled: boolean }): Promise<void>;
}
const VolumeKeys = registerPlugin<VolumeKeysPlugin>('VolumeKeys');
export async function volumeKeysTurnPages(on: boolean, onPress?: (dir: 1 | -1) => void) {
  if (platform !== 'android') return;
  volumeHandler = on ? onPress ?? null : null;
  try {
    await VolumeKeys.setEnabled({ enabled: on });
  } catch {
    /* older build without the plugin */
  }
}
let volumeHandler: ((dir: 1 | -1) => void) | null = null;
window.addEventListener('quireVolumeKey', (e: Event) => {
  const dir = (e as any).dir === 'up' ? -1 : 1;
  volumeHandler?.(dir);
});

// ---------------------------------------------------------------- back button & opened files
export async function onBackButton(handler: () => boolean) {
  if (!native) return;
  const { App } = await import('@capacitor/app');
  App.addListener('backButton', () => {
    if (!handler()) App.minimizeApp();
  });
}

/** Files opened with Quire from another app (Files, Downloads, a browser, share sheet). */
export async function onOpenedFile(handler: (file: File) => void) {
  if (!native) {
    // Installed web app: the File Handling API.
    (window as any).launchQueue?.setConsumer(async (params: any) => {
      for (const h of params.files ?? []) handler(await h.getFile());
    });
    return;
  }
  const { App } = await import('@capacitor/app');
  const { Capacitor } = await import('@capacitor/core');
  const take = async (url?: string) => {
    if (!url || !/^(content|file):/.test(url)) return;
    try {
      const r = await fetch(Capacitor.convertFileSrc(url));
      const blob = await r.blob();
      const name = decodeURIComponent(url.split('/').pop() || 'book').split(':').pop() || 'book';
      handler(new File([blob], name, { type: blob.type }));
    } catch {
      /* unreadable */
    }
  };
  App.addListener('appUrlOpen', (e) => take(e.url));
  const launch = await App.getLaunchUrl();
  if (launch?.url) take(launch.url);
}
