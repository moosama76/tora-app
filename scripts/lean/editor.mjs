import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL, URL} from 'node:url';
import process from 'node:process';
import {ProjectStore} from './project-store.mjs';
import {EditorState} from './editor-state.mjs';
import {NativeService} from './native/service.mjs';
import {nativeApi} from './native/api.mjs';
import {closeSharedBrowser,getSharedBrowser} from './native/browser-pool.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/entry.js', ['entry.js', 'text/javascript']],
  ['/review-editor.js', ['review-editor.js', 'text/javascript']],
  ['/quick-edit-panel.js', ['quick-edit-panel.js', 'text/javascript']],
  ['/project-launcher.js', ['project-launcher.js', 'text/javascript']],
  ['/chat-handoff.js', ['chat-handoff.js', 'text/javascript']],
  ['/media-prep.js', ['media-prep.js', 'text/javascript']],
  ['/preview-stage.js', ['preview-stage.js', 'text/javascript']],
  ['/qa-and-export-panels.js', ['qa-and-export-panels.js', 'text/javascript']],
  ['/review-editor.css', ['review-editor.css', 'text/css']],
  ['/brand/manrope.ttf', ['brand/manrope.ttf', 'font/ttf']],
  ['/brand/mark.svg', ['brand/mark.svg', 'image/svg+xml']],
  ['/brand/tora-wordmark.svg', ['brand/tora-wordmark.svg', 'image/svg+xml']],
  ['/brand/tora-logo.png', ['brand/tora-logo.png', 'image/png']],
  ['/brand/favicon.png', ['brand/favicon.png', 'image/png']],
]);

export async function createEditorServer({store = new ProjectStore(), port = 0} = {}) {
  const native = nativeApi(new NativeService(store, new EditorState(store), {browserProvider: getSharedBrowser}));
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(req.url, 'http://localhost');
      if (await native(req, res, url, server.address().port)) return;
      const asset = assets.get(url.pathname);
      if (!asset || req.method !== 'GET') {
        res.writeHead(404, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: 'E_EDITOR_ROUTE'}));
        return;
      }
      res.setHeader('Content-Type', asset[1]);
      res.end(await readFile(resolve(import.meta.dirname, 'editor', asset[0])));
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: error.message || 'E_EDITOR_SERVER'}));
      } else if (!res.writableEnded && !res.destroyed) {
        try {res.end();} catch {/* ignore */}
      }
    }
  });
  server.once('close', () => {native.close?.(); void closeSharedBrowser();});
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', done);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const store = new ProjectStore(process.argv[2] ? resolve(process.argv[2]) : undefined);
  const server = await createEditorServer({store, port: Number(process.argv[3] ?? 4176)});
  globalThis.console.log('Tora editor: http://127.0.0.1:' + server.address().port);
}
