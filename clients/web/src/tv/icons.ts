// Iconoir icons (MIT, https://iconoir.com), bundled as inline SVG.
import clock from 'iconoir/icons/regular/clock.svg?raw';
import forwardSolid from 'iconoir/icons/solid/forward.svg?raw';
import navLeft from 'iconoir/icons/regular/nav-arrow-left.svg?raw';
import navRight from 'iconoir/icons/regular/nav-arrow-right.svg?raw';
import pauseSolid from 'iconoir/icons/solid/pause.svg?raw';
import play from 'iconoir/icons/regular/play.svg?raw';
import playSolid from 'iconoir/icons/solid/play.svg?raw';
import rewindSolid from 'iconoir/icons/solid/rewind.svg?raw';
import star from 'iconoir/icons/regular/star.svg?raw';
import starSolid from 'iconoir/icons/solid/star.svg?raw';
import tv from 'iconoir/icons/regular/tv.svg?raw';

const ICONS = { clock, forwardSolid, navLeft, navRight, pauseSolid, play, playSolid, rewindSolid, star, starSolid, tv };
export type IconName = keyof typeof ICONS;

export function icon(name: IconName, className = ''): HTMLElement {
  const el = document.createElement('i');
  el.className = `icon ${className}`.trim();
  el.innerHTML = ICONS[name];
  return el;
}
