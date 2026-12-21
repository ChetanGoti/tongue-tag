// The public page of one result (/r/<id>): draws its picture.
import {drawCard} from './card.js';

const r = JSON.parse(document.querySelector('main').dataset.result);
const card = await drawCard({...r, link: location.origin + '/r/' + r.id});
card.setAttribute('role', 'img'); card.setAttribute('aria-label', document.querySelector('h1').textContent);
document.getElementById('card').replaceChildren(card);
document.getElementById('card').classList.add('ready');
