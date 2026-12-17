import type { LookName } from './looks';

/**
 * Line icons for the three round look buttons, drawn on a 24-unit grid.
 * They take their colour from the button (currentColor). Size, fill and
 * stroke are set on the icon itself, so it shows whatever the page's CSS does.
 */
const svg = (body: string) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" ' +
  'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ' +
  `style="display:block;pointer-events:none" aria-hidden="true" focusable="false">${body}</svg>`;

export const LOOK_ICONS: Record<LookName, string> = {
  // Dark: a crescent moon.
  dark: svg('<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/>'),
  // Light: a sun with eight rays.
  white: svg(
    '<circle cx="12" cy="12" r="4"/>' +
      '<path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>',
  ),
  // Satellite: a body with two solar panels and a dish.
  satellite: svg(
    '<path d="m8.5 11.5 4 4 6-6-4-4z"/>' +
      '<path d="M13 7 9.5 3.5 5.5 7.5 9 11"/>' +
      '<path d="m17 11 3.5 3.5-4 4L13 15"/>' +
      '<path d="m16 8 3-3"/>' +
      '<path d="M9 20.5a6 6 0 0 0-5.5-5.5"/>',
  ),
};
