import fs from 'node:fs'; import { spawn } from 'node:child_process';
// usage: node sheet.mjs out.png cols img1 img2 ...
const [out, cols, ...imgs] = process.argv.slice(2); const c = Number(cols);
const cell = Math.floor(1920 / c), h = Math.round(cell * 877 / 1560);
const rows = Math.ceil(imgs.length / c);
const html = `<body style="margin:0;background:#222;display:grid;grid-template-columns:repeat(${c},${cell}px)">${imgs.map((f) => `<div style="position:relative"><img src="file://${f}" style="width:${cell}px;height:${h}px;display:block"><span style="position:absolute;left:6px;top:4px;color:#fff;background:#000a;font:14px monospace;padding:2px 5px">${f.split('/').pop()}</span></div>`).join('')}</body>`;
fs.writeFileSync(out + '.html', html);
const CH = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const p = spawn(CH, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', `--window-size=1920,${rows * h}`, `--screenshot=${out}`, 'file://' + out + '.html'], { stdio: 'ignore' });
p.on('exit', () => console.log('ok', out));
