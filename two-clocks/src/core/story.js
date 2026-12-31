// All words the player reads live here, so the game can be translated without touching code.

export const YEARS = ['1926', '2026'];

export const PEOPLE = { 1926: 'Iris', 2026: 'Maya' };

export const text = {
  title: 'Two Clocks',
  chapter: 'Chapter 1: The Night Clara Vanished',
  intro: [
    'Harrow House, 31 October 1926. Clara Harrow walks into her father’s study and is never seen again. Every clock in the house stops at 11:47.',
    'A hundred years later, Maya inherits the house. On her first evening there, she hears a clock start to tick.',
  ],
  begin: 'Begin',
  controls: { touch: 'Drag to look. Tap the floor to walk, and tap things to use them.', mouse: 'Drag to look. Click the floor or use W A S D to walk, and click things to use them.' },
  travel: { 1926: 'Go to 1926', 2026: 'Go to 2026' },
  journal: 'Journal',
  journalEmpty: 'Clues you find are kept here.',
  hint: 'Hint',
  close: 'Close',
  loading: 'Winding the clocks',
  failed: 'The house could not be loaded. Check your connection and try again.',
  noGraphics: 'This game needs 3D graphics (WebGL 2), and this browser has them turned off.',
  retry: 'Try again',
  lost: 'The graphics of this device stopped. Close other tabs and apps, then try again.',
  waiting: { 1926: '1926 is still loading', 2026: '2026 is still loading' },
  sound: { true: 'Sound: on', false: 'Sound: off' },
  turnOver: 'Turn it over',
  stepBack: 'Step back',
  clockHelp: 'Drag the long hand to set the hour.',
  found: 'Added to the journal',
  finished: 'Mission complete',
  next: 'Mission 3 is still being built. You can keep exploring the study in both years.',
  nextMission: 'Next mission',
  keepExploring: 'Keep exploring',
  planted: 'She presses the seed into the earth. In the other year, something creaks.',
  plantedCold: 'She presses the seed into the earth. It is so cold that it hurts her hand.',
  dugUp: 'You have the seed again.',
  climbed: 'The branches hold. There is something in the fork of the tree.',
};

/** Short names for the things you can use. */
export const names = {
  clock: 'Clock',
  note: 'Folded note',
  emptyFrame: 'Picture frame',
  photo: 'Photograph',
  door: 'Door',
  window: 'Window by the fire',
  desk: 'Chest of drawers',
  packet: 'Paper packet',
  ledger: 'Loose page',
  windowDesk: 'Window over the desk',
  earth: { empty: 'Bare earth', plant: 'Plant the seed', digUp: 'Dig up the seed', planted: 'Where the seed lies' },
  stick: 'Dead stick',
  tree: 'Climb the tree',
  tin: 'Rusted tin',
};

export const missions = {
  clock: {
    number: 1,
    title: 'Wake the clock',
    goal: 'Set the clock to the same hour in both years.',
    hints: [
      'Clara left a note on the desk in 1926. Start there.',
      'The photograph is missing in 1926. See whether it came back by 2026.',
      'Turn the photograph over. The hour is on the back: set both clocks to twenty past four.',
    ],
    done: 'Both clocks strike together. For a moment, you can hear someone breathing in the other year.',
  },
  seed: {
    number: 2,
    title: 'Plant the seed',
    steps: {
      seek: {
        goal: 'When the clocks struck, something fell in 1926. Find it.',
        hints: ['Look at the foot of the tall clock, in 1926.'],
      },
      plant: {
        goal: 'Plant the seed in 1926, where it can live for a hundred years.',
        hints: [
          'There is a flower bed under each window. Only one of them is kind to a seed.',
          'In 2026, a page from the gardener’s book lies on the chest of drawers.',
          'Open the window by the fire in 1926 and plant the seed there.',
        ],
      },
      frozen: {
        goal: 'See what became of the seed in 2026.',
        hints: [
          'In 2026, look out of the window over the desk.',
          'The frost killed it. Go back to 1926 and dig the seed up again.',
        ],
      },
      climb: {
        goal: 'Something tall stands outside the house in 2026. Climb it.',
        hints: [
          'In 2026, open the window by the fire.',
          'Climb the tree and look into its fork.',
        ],
      },
    },
    done: 'The tin has been in the tree so long that the bark has closed around it. The paper inside is dry, and the ink could be a day old.',
  },
  letter: {
    number: 3,
    title: 'Join the letter',
    soon: true,                                    // not built yet
    goal: 'You have the lower half of a letter. The other half is still somewhere in 1926.',
    hints: [],
    done: '',
  },
};

export const missionOrder = ['clock', 'seed', 'letter'];

export const clues = {
  note: {
    year: '1926',
    title: 'Clara’s note',
    body: 'Iris,\n\nIf the clocks have stopped, do not be frightened. Set ours to the hour we met, and have her do the same. Then the house will listen.\n\nI have taken the photograph with me, in case I forget.\n\nC.',
  },
  emptyFrame: {
    year: '1926',
    title: 'An empty frame',
    body: 'The photograph has been taken out. There is a clean square in the dust where it stood.',
  },
  photo: {
    year: '2026',
    front: 'Two girls on the lawn, hand in hand. Behind them, one window of the house is lit.',
    title: 'The back of the photograph',
    body: 'Iris and Clara, the day we met.\nTwenty past four, by the study clock.',
  },
  seed: {
    year: '1926',
    title: 'A seed in a paper packet',
    body: 'From the old elm, the morning it fell.\n\nPlant it for me, Iris, where the winter cannot reach. I will need something to climb.\n\nC.',
  },
  ledger: {
    year: '2026',
    title: 'From the gardener’s book',
    body: '9 February 1927\n\nEast wall. The bed under the desk window is frozen a foot deep again. Everything in it is dead.\n\nThe bed nearest the fireplace stays soft all winter. The chimney warms the wall behind it. Anything would live there.',
  },
  lowerHalf: {
    year: '2026',
    title: 'The lower half of a letter',
    body: '… is the word that opens the drawer in the oak chest. Do not let Father find it first.\n\nIris has the rest of this page. Tell her that the tree held.\n\nClara',
  },
};

export const looks = {
  1926: {
    door: 'Locked. The key is not in it.',
    window: 'Rain. The garden is bare earth where the old elm came down.',
    windowDesk: 'Rain. The earth under this window is as hard as stone.',
    earth: 'Bare earth.',
    planted: 'The earth is warm here. It has taken root already.',
    desk: 'A heavy oak chest. One drawer has a brass lock with four letters.',
  },
  2026: {
    door: 'Locked, and swollen with damp. Nobody has opened it in a very long time.',
    window: 'Rain on the same garden. Nothing grows near the house.',
    windowDesk: 'Rain on the same garden. Nothing grows near the house.',
    windowTree: 'An old elm, taller than the house. It was not there this morning.',
    windowStick: 'Something was planted here once.',
    stick: 'A dry stick, no taller than a chair leg. The frost took it in its first winter.',
    desk: 'The oak has gone grey with dust. One drawer is still locked.',
  },
};
