import './style-indicator.css';

/**
 * The ACTIVE STYLE readout in the top right corner: a small label over the name of the visual filter
 * that is on. Copied from God's Eye View's style indicator (src/ui/views/SceneChromeView.vue and
 * src/ui/styles/foundation.css), Copyright (c) 2026 Bilawal Sidhu, MIT License:
 * https://github.com/bilawalsidhu/gods-eye-view
 *
 * Returns a function that sets the name shown.
 */
export function mountStyleIndicator(initial = 'Normal'): (name: string) => void {
  const root = document.createElement('div');
  root.id = 'style-indicator';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-atomic', 'true');

  const label = document.createElement('span');
  label.className = 'indicator-label';
  label.textContent = 'Active style';

  const value = document.createElement('span');
  value.className = 'indicator-value';
  value.textContent = initial;

  root.append(label, value);
  document.body.append(root);

  return name => {
    value.textContent = name;
  };
}
