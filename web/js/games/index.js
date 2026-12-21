// The list of games. To add one:
//   1. make js/games/<id>/index.js that exports createRules(rand) and View (copy meltdown/ as a start)
//   2. put its art in web/art/<id>/ with a manifest.json (tools/art.mjs writes both)
//   3. add an entry here. The picker, themes, best scores and statistics pick it up by id.
// The tongue has three directions, so the picker shows up to three games side by side.

export const GAMES = [
  {
    id: 'frog',
    title: 'Frog Pond',
    line: 'Snap up the fireflies. Leave the wasps.',
    card: './art/cards/frog.webp',
    cardFocus: '50% 60%',
    load: () => import('./frog/index.js'),
    how: 'Flick your tongue out and back in, toward the reed with the firefly.',
    theme: {font: '"Chelsea Market"', ink: '#f5e6bd', panel: '#10303f', panelInk: '#f5e6bd', accent: '#f6c944', accentInk: '#22301c', page: '#16384c'},
    good: 'Bugs caught',
    over: {time: 'Night falls', hearts: 'Stung out'},
  },
  {
    id: 'meltdown',
    title: 'Meltdown',
    line: 'Lick every drip before it lands.',
    card: './art/cards/meltdown.webp',
    cardFocus: '50% 40%', cardBeside: true,     // on tall screens the text stands beside the picture
    load: () => import('./meltdown/index.js'),
    how: 'Hold your tongue out toward a drip until it is gone. Keep away from the chillies.',
    theme: {font: '"Baloo 2"', ink: '#4b3328', panel: '#fffaf0', panelInk: '#4b3328', accent: '#c43a5e', accentInk: '#ffffff', page: '#f4eddb'},
    good: 'Drips licked',
    over: {time: 'Still standing', hearts: 'Total meltdown'},
  },
];

export const gameById = (id) => GAMES.find((g) => g.id === id) || null;
