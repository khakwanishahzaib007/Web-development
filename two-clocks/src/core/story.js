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
  waiting: { 1926: '1926 is still loading', 2026: '2026 is still loading' },
  turnOver: 'Turn it over',
  stepBack: 'Step back',
  clockHelp: 'Drag the long hand to set the hour.',
  found: 'Added to the journal',
  finished: 'Mission complete',
  next: 'Mission 2 is still being built. You can keep exploring the study in both years.',
  keepExploring: 'Keep exploring',
};

/** Short names for the things you can use. */
export const names = {
  clock: 'Clock',
  note: 'Folded note',
  emptyFrame: 'Picture frame',
  photo: 'Photograph',
  door: 'Door',
  window: 'Window',
  desk: 'Chest of drawers',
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
    goal: 'Something is growing outside the window that was not there before.',
    hints: [],
    done: '',
  },
};

export const missionOrder = ['clock', 'seed'];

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
};

export const looks = {
  1926: {
    door: 'Locked. The key is not in it.',
    window: 'Rain. The garden is bare earth where the old elm came down.',
    desk: 'A heavy oak chest. One drawer has a brass lock with four letters.',
  },
  2026: {
    door: 'Locked, and swollen with damp. Nobody has opened it in a very long time.',
    window: 'Rain on the same garden. Nothing grows near the house.',
    desk: 'The oak has gone grey with dust. One drawer is still locked.',
  },
};
