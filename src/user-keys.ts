// API keys a viewer pastes into the settings card (src/settings.ts). They are kept in this browser only.

export type KeyName =
  | 'cesium'
  | 'football'
  // AI voice: which service, its key, and a model name if not the usual one.
  | 'voiceProvider'
  | 'gemini'
  | 'geminiModel'
  | 'openai'
  | 'openaiModel'
  | 'cfAccount'
  | 'cfToken'
  | 'cloudflareModel';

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
