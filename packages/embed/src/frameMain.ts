// The page in `frame`'s iframe (frame.html): it says hello to its parent, then shows the editor
// the parent asks for and answers its calls over the port it was given.

import { assetsBase } from './assets.ts';
import { mount } from './mount.tsx';
import type { EmbedEditor, EmbedOptions } from './options.ts';
import type { Call, FromFrame, Open } from './protocol.ts';
import { backendOverPort } from './remotePort.ts';

// The embed's files are beside this page, and the editor fills it (set here, not in a
// stylesheet, which a page that mounts the editor itself would load too).
assetsBase(new URL('./', location.href));
for (const element of [document.documentElement, document.body]) {
  element.style.height = '100%';
  element.style.margin = '0';
}

let editor: EmbedEditor | undefined;

addEventListener('message', (event: MessageEvent<Open>) => {
  if (event.source !== parent || event.data?.usualOffice !== 'open' || editor) return;
  const port = event.ports[0];
  if (!port) return;
  const send = (message: FromFrame) => port.postMessage(message);
  const root = document.getElementById('root');
  if (!root) throw new Error('frame.html has no #root.');
  const { storage, ...crossed } = event.data.options;
  const options: EmbedOptions = crossed;
  if (typeof storage === 'object') {
    // The parent's backend, over the second port.
    const backendPort = event.ports[1];
    if (!backendPort) return;
    options.storage = { remote: backendOverPort(backendPort, storage.remote) };
  } else if (storage) options.storage = storage;
  const shown = mount(root, {
    ...options,
    onChange: (value) => send({ event: 'change', value }),
    onSelection: (value) => send({ event: 'selection', value }),
  });
  editor = shown;
  shown.ready.then(
    (opened) => send({ opened }),
    (error: unknown) => send({ failed: String(error instanceof Error ? error.message : error) }),
  );
  port.addEventListener('message', async ({ data }: MessageEvent<Call>) => {
    try {
      const value = await answer(shown, data);
      send({ id: data.id, value });
    } catch (error) {
      send({ id: data.id, error: error instanceof Error ? error.message : String(error) });
    }
  });
  port.start();
});

function answer(shown: EmbedEditor, { method, args }: Call): Promise<unknown> | unknown {
  switch (method) {
    case 'export':
      return shown.export(args[0] as Parameters<EmbedEditor['export']>[0]);
    case 'run':
      return shown.run(String(args[0]));
    case 'commands':
      return shown.commands();
    case 'selection':
      return shown.selection();
    case 'focus':
      return shown.focus();
  }
}

if (parent !== window) parent.postMessage({ usualOffice: 'hello' }, '*');
