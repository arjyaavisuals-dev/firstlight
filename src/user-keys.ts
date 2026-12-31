// API keys a viewer pastes into the settings card (src/settings.ts). They are kept in this browser only.

export type KeyName = 'cesium' | 'football';

const storageKey = (name: KeyName) => `firstlight-key-${name}`;

export function userKey(name: KeyName): string {
  try {
    return localStorage.getItem(storageKey(name))?.trim() ?? '';
  } catch {
    return '';
  }
}

/** An empty value removes the key. False if the browser would not keep it. */
export function setUserKey(name: KeyName, value: string): boolean {
  try {
    if (value.trim()) localStorage.setItem(storageKey(name), value.trim());
    else localStorage.removeItem(storageKey(name));
    return true;
  } catch {
    return false;
  }
}
