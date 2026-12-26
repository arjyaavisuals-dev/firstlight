// A small button on phones that opens the data layers panel over the 3D view, where the panel is
// otherwise hidden to keep the screen clear. Wider screens already show the panel.
import './plane-3d-layers.css';

const OPEN = 'p3d-layers';

const button = document.createElement('button');
button.id = 'p3d-layers-btn';
button.type = 'button';
button.setAttribute('aria-label', 'Data layers');
button.setAttribute('aria-expanded', 'false');
button.innerHTML =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5"/></svg>';
document.body.append(button);

/** Whether the panel was folded before this button unfolded it, so it can be left as it was. */
let wasFolded = false;

function setOpen(open: boolean): void {
  if (document.body.classList.contains(OPEN) === open) return;
  document.body.classList.toggle(OPEN, open);
  button.setAttribute('aria-expanded', String(open));
  const panel = document.getElementById('data-panel');
  const fold = panel?.querySelector<HTMLButtonElement>('.panel-collapse-btn');
  const folded = panel?.classList.contains('collapsed') ?? false;
  if (open) wasFolded = folded;
  if (open ? folded : wasFolded && !folded) fold?.click();
}

button.addEventListener('click', () => setOpen(!document.body.classList.contains(OPEN)));

window.addEventListener('plane-3d-look', event => {
  if (!(event as CustomEvent<{ open: boolean }>).detail.open) setOpen(false);
});
