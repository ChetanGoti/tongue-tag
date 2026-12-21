// The public page of one result (/r/<id>): draws its picture.
import {drawCard} from './card.js';
import {gameById} from './games/index.js';

const r = JSON.parse(document.querySelector('main').dataset.result), t = gameById(r.game).theme, root = document.documentElement.style;
for (const [name, value] of Object.entries({'--font': t.font, '--ink': t.ink, '--accent': t.accent, '--accent-ink': t.accentInk, '--page': t.page})) root.setProperty(name, value);
const card = await drawCard({...r, link: location.origin + '/r/' + r.id});
card.setAttribute('role', 'img'); card.setAttribute('aria-label', document.querySelector('h1').textContent);
document.getElementById('card').replaceChildren(card);
