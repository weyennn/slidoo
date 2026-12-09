import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const dir = process.argv[2], port = Number(process.argv[3]);
const T = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.otf':'font/otf', '.woff2':'font/woff2', '.svg':'image/svg+xml', '.json':'application/json' };
http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); let f = path.join(dir, p); if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, 'index.html'); r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(port, '127.0.0.1', () => console.log('up', port));
