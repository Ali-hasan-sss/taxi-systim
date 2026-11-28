import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY = "driver-app-sound-muted";

let muted = false;
const listeners = new Set<(value: boolean) => void>();

function publish() {
  for (const listener of listeners) listener(muted);
}

export function isAppSoundMuted(): boolean {
  return muted;
}

export function subscribeAppSoundMuted(listener: (value: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadAppSoundMuted(): Promise<void> {
  try {
    muted = (await AsyncStorage.getItem(KEY)) === "1";
  } catch {
    muted = false;
  }
  publish();
}

export async function setAppSoundMuted(next: boolean): Promise<void> {
  muted = next;
  publish();
  try {
    await AsyncStorage.setItem(KEY, next ? "1" : "0");
  } catch {
    /* الإعداد يبقى في الذاكرة حتى لو فشل الحفظ */
  }
}

void loadAppSoundMuted();
