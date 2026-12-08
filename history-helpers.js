import { html } from './lib.js';
import { CLASSES } from './classify.js';
import { ClassIcon } from './widgets.js';

export { CLASSES };

export function ClassIconRow({ counts }) {
  const ks = ['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'].filter((k) => counts[k] > 0);
  return html`<span class="iconrow">${ks.map((k) => html`<span class="ic"><${ClassIcon} cls=${k} size=${14} />${counts[k]}</span>`)}</span>`;
}
