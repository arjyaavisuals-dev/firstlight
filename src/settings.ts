// The small settings button beside Visual Presets, and the card where a viewer pastes API keys.
import './settings.css';
import { chosenProvider, PROVIDERS, type ProviderId } from './voice/providers';
import { setUserKey, userKey, type KeyName } from './user-keys';

const FIELDS: { name: KeyName; label: string; help: string; link: string }[] = [
  { name: 'cesium', label: 'CESIUM ION TOKEN', help: 'Photorealistic 3D buildings.', link: 'https://ion.cesium.com/tokens' },
  { name: 'football', label: 'FOOTBALL-DATA.ORG KEY', help: 'La Liga matches and scores in Spain.', link: 'https://www.football-data.org/client/register' },
];

type Field = { name: KeyName; label: string; secret: boolean; placeholder?: string };
const VOICE: Record<ProviderId, { fields: Field[]; help: string; link: string }> = {
  gemini: {
    fields: [
      { name: 'gemini', label: 'GEMINI API KEY', secret: true },
      { name: 'geminiModel', label: 'MODEL (OPTIONAL)', secret: false, placeholder: PROVIDERS.gemini.model },
    ],
    help: 'Live speech. Your key goes from this browser to Google only.',
    link: 'https://aistudio.google.com/apikey',
  },
  openai: {
    fields: [
      { name: 'openai', label: 'OPENAI API KEY', secret: true },
      { name: 'openaiModel', label: 'MODEL (OPTIONAL)', secret: false, placeholder: PROVIDERS.openai.model },
    ],
    help: 'Live speech. Your key goes from this browser to OpenAI only.',
    link: 'https://platform.openai.com/api-keys',
  },
  cloudflare: {
    fields: [
      { name: 'cfAccount', label: 'CLOUDFLARE ACCOUNT ID', secret: false },
      { name: 'cfToken', label: 'WORKERS AI API TOKEN', secret: true },
      { name: 'cloudflareModel', label: 'MODEL (OPTIONAL)', secret: false, placeholder: PROVIDERS.cloudflare.model },
    ],
    help: "Spoken replies in English. Your token is passed through this site's server to Cloudflare.",
    link: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
  },
};
const VOICE_FIELDS = Object.values(VOICE).flatMap(v => v.fields);

const row = (f: Field) => `
      <label for="key-${f.name}">${f.label}</label>
      <div class="key-row">
        <input id="key-${f.name}" type="${f.secret ? 'password' : 'text'}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${f.placeholder ?? 'Paste here'}" />
        ${f.secret ? `<button type="button" data-show="key-${f.name}">SHOW</button>` : ''}
      </div>`;

const GEAR =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

export function mountSettings(): void {
  const bar = document.getElementById('hud-bar');
  if (!bar) return;

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'settings-btn';
  open.setAttribute('aria-label', 'Settings');
  open.title = 'Settings';
  open.innerHTML = GEAR;
  bar.append(open);

  const card = document.createElement('dialog');
  card.id = 'settings-card';
  card.setAttribute('aria-labelledby', 'settings-title');
  card.innerHTML = `
    <form method="dialog">
      <header><h2 id="settings-title">SETTINGS // KEYS AND VOICE</h2><button type="button" data-close aria-label="Close">\u00d7</button></header>
      ${FIELDS.map(
        f => `
      <label for="key-${f.name}">${f.label}</label>
      <div class="key-row">
        <input id="key-${f.name}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste here" />
        <button type="button" data-show="key-${f.name}">SHOW</button>
      </div>
      <p>${f.help} <a href="${f.link}" target="_blank" rel="noopener">Get one</a></p>`,
      ).join('')}
      <h3>AI VOICE</h3>
      <div class="providers" role="radiogroup" aria-label="AI voice service">
        ${(Object.keys(VOICE) as ProviderId[]).map(id => `<label><input type="radio" name="provider" value="${id}" />${PROVIDERS[id].name.toUpperCase()}</label>`).join('')}
      </div>
      ${(Object.keys(VOICE) as ProviderId[])
        .map(id => `<div data-provider="${id}">${VOICE[id].fields.map(row).join('')}<p>${VOICE[id].help} <a href="${VOICE[id].link}" target="_blank" rel="noopener">Get one</a></p></div>`)
        .join('')}
      <p class="note">Keys are saved in this browser only. The football key is sent through this site's server to fetch matches. Saving reloads the page.</p>
      <p class="error" role="alert" hidden>This browser would not save the keys.</p>
      <button type="submit" class="save">SAVE AND RELOAD</button>
    </form>`;
  document.body.append(card);

  const input = (name: KeyName) => card.querySelector<HTMLInputElement>(`#key-${name}`)!;

  const radios = () => [...card.querySelectorAll<HTMLInputElement>('input[name="provider"]')];
  const picked = () => radios().find(r => r.checked)?.value ?? 'gemini';
  /** Only the chosen service's fields are shown. */
  const showProvider = () => card.querySelectorAll<HTMLElement>('[data-provider]').forEach(el => (el.hidden = el.dataset.provider !== picked()));
  card.addEventListener('change', showProvider);

  open.addEventListener('click', () => {
    for (const f of FIELDS) {
      input(f.name).value = userKey(f.name);
      input(f.name).type = 'password';
    }
    for (const f of VOICE_FIELDS) {
      input(f.name).value = userKey(f.name);
      input(f.name).type = f.secret ? 'password' : 'text';
    }
    for (const r of radios()) r.checked = r.value === chosenProvider();
    showProvider();
    card.querySelectorAll<HTMLButtonElement>('[data-show]').forEach(b => (b.textContent = 'SHOW'));
    card.showModal();
  });

  // The page's keys (1, 2, 3 switch the map look) must not fire while typing here.
  for (const type of ['keydown', 'keyup', 'keypress']) card.addEventListener(type, event => event.stopPropagation());

  card.addEventListener('click', event => {
    const target = event.target as HTMLElement;
    // A click on the backdrop lands on the dialog itself.
    if (target === card || target.closest('[data-close]')) card.close();
    const show = target.closest<HTMLButtonElement>('[data-show]');
    if (show) {
      const field = card.querySelector<HTMLInputElement>(`#${show.dataset.show}`)!;
      field.type = field.type === 'password' ? 'text' : 'password';
      show.textContent = field.type === 'password' ? 'SHOW' : 'HIDE';
    }
  });

  card.querySelector('form')!.addEventListener('submit', event => {
    event.preventDefault();
    const saved = [...FIELDS, ...VOICE_FIELDS].map(f => setUserKey(f.name, input(f.name).value)).concat(setUserKey('voiceProvider', picked())).every(Boolean);
    if (saved) location.reload();
    else card.querySelector<HTMLElement>('.error')!.hidden = false;
  });
}
