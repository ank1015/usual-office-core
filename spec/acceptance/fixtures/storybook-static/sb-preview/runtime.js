// The fixture's preview: Storybook's channel over postMessage, as a build's preview speaks it.
import { stories } from '../assets/stories.js';

const KEY = 'storybook-channel';
const root = document.getElementById('storybook-root');
let current;
let args = {};

function emit(type, ...rest) {
  parent.postMessage(
    JSON.stringify({ key: KEY, event: { type, args: rest, from: 'preview' } }),
    '*',
  );
}

function render() {
  const story = stories[current];
  if (!story) {
    emit('storyMissing', current);
    return;
  }
  root.innerHTML = story.render(args);
  emit('storyRendered', current);
}

addEventListener('message', (e) => {
  if (typeof e.data !== 'string') return;
  let message;
  try {
    message = JSON.parse(e.data);
  } catch {
    return;
  }
  if (message?.key !== KEY) return;
  const [payload] = message.event.args ?? [];
  switch (message.event.type) {
    case 'setCurrentStory': {
      current = payload.storyId;
      const story = stories[current];
      args = { ...story?.args };
      if (story) emit('storyPrepared', { id: current, argTypes: story.argTypes, args });
      render();
      break;
    }
    case 'updateStoryArgs':
      args = { ...args, ...payload.updatedArgs };
      render();
      break;
    case 'resetStoryArgs':
      args = { ...stories[current]?.args };
      render();
      break;
  }
});

const index = await (await fetch(new URL('../index.json', import.meta.url))).json();
emit('setIndex', index);
