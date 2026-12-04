import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import handler from './api/tutor.js';
import course from './api/course.js';

const staticFiles = new Set(['/index.html', '/style.css', '/course.mjs', '/course.css', '/course-state.mjs', '/voice.mjs', '/voice-sdk.mjs', '/bengaluru-neighbourhood.jpg', '/legacy-practice.mjs', '/lessons.mjs', '/practice.mjs', '/vocabulary.json']);
const contentTypes = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg' };

async function serve(request, response) {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  const path = pathname === '/' ? '/index.html' : pathname === '/app.mjs' ? '/legacy-practice.mjs' : pathname;
  if (path === '/api/tutor' || path === '/api/course' || path.startsWith('/api/sarvam/')) {
    if (request.method === 'POST') {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 2_100_000) {
          response.writeHead(413, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ error: 'The request is too large.' }));
          return;
        }
        chunks.push(chunk);
      }
      request.body = Buffer.concat(chunks).toString('utf8');
    }
    return (path === '/api/tutor' ? handler : course)(request, response);
  }
  if (!staticFiles.has(path) || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  const body = await readFile(new URL(`./public${path}`, import.meta.url));
  const extension = extname(path);
  response.writeHead(200, { 'Content-Type': contentTypes[extension] + (extension === '.jpg' ? '' : '; charset=utf-8') });
  response.end(request.method === 'HEAD' ? undefined : body);
}

const port = Number(process.env.PORT || 3000);
createServer((request, response) => {
  serve(request, response).catch(() => { if (!response.headersSent) response.writeHead(500); response.end(); });
}).listen(port, '127.0.0.1', () => console.log(`AI Anna is available at http://127.0.0.1:${port}`));
