#!/usr/bin/env node
// Tiny static server for the Mac: node serve.mjs [port]. Serves only this folder, and prints the address for the phone.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const HIDDEN = /^\/(test|e2e|demo|node_modules|\.|ingest-labels|serve\.mjs|package\.json|.*\.md$)/;

export function createStaticServer() {
  return createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = resolve(join(root, normalize(path)));
      if ((file !== root && !file.startsWith(root + sep)) || HIDDEN.test(path)) { res.writeHead(404).end('Not found'); return; }
      if (!(await stat(file)).isFile()) throw new Error('not a file');
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(await readFile(file));
    } catch { res.writeHead(404).end('Not found'); }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || process.env.PORT || 8000);
  createStaticServer().listen(port, '0.0.0.0', () => {
    console.log(`InFlight Swipe is being served from ${root}`);
    console.log(`  On this Mac:   http://localhost:${port}/`);
    for (const list of Object.values(networkInterfaces())) for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) console.log(`  On your phone: http://${n.address}:${port}/   (same Wi-Fi)`);
    }
    console.log('Press Ctrl+C to stop. Nothing is uploaded; the photos stay on the phone.');
  });
}
