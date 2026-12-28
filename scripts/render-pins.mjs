// Turns the day's idea list from newestcoupons.com into vertical 1000x1500 images and two RSS feeds.
// Output goes to the folder given as the second argument, which already holds the last days' images.
// Usage: node scripts/render-pins.mjs pins.json out <base URL of the images>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [specFile, out, base] = process.argv.slice(2);
const KEEP_DAYS = 10;
const chrome = process.env.CHROME || 'google-chrome';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const { day, pins } = JSON.parse(fs.readFileSync(specFile, 'utf8'));
if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Array.isArray(pins)) throw new Error('Unexpected pins.json');
fs.mkdirSync(out, { recursive: true });
const indexFile = path.join(out, 'index.json');
let index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : [];

const COLORS = { valentines: ['#fbe9e7', '#8e1b2f'], ideas: ['#eef1ea', '#24382c'] };
const html = pin => {
  const [bg, ink] = COLORS[pin.feed] || COLORS.ideas;
  return `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}body{width:1000px;height:1500px;background:${bg};color:${ink};font-family:"Liberation Sans",Arial,sans-serif;padding:56px 44px 0;overflow:hidden}
h1{font:700 ${pin.heading.length > 32 ? 80 : 92}px/1.04 "Liberation Serif",Georgia,serif;height:290px;display:flex;align-items:center;text-wrap:balance}
.g{display:grid;grid-template-columns:1fr 1fr;gap:20px}.g div{height:446px;border-radius:26px;background:#fff center/cover no-repeat}
footer{display:flex;justify-content:space-between;align-items:center;height:210px;font-size:36px}footer b{font-size:40px}</style>
<h1><span>${esc(pin.heading)}</span></h1><div class="g">${pin.files.map(f => `<div style="background-image:url('${f}')"></div>`).join('')}</div>
<footer><span>${esc(pin.note)}</span><b>newestcoupons.com</b></footer>`;
};

const tmp = fs.mkdtempSync('/tmp/pins-');
for (const pin of pins) {
  if (!/^[a-z0-9-]+$/.test(pin.key) || index.some(x => x.key === pin.key)) continue;
  try {
    pin.files = [];
    for (const [i, url] of pin.images.entries()) {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) throw new Error(`image ${r.status} ${url}`);
      const file = path.join(tmp, `${pin.key}-${i}`);
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      pin.files.push('file://' + file);
    }
    const page = path.join(tmp, pin.key + '.html'), png = path.join(tmp, pin.key + '.png'), jpg = path.join(out, pin.key + '.jpg');
    fs.writeFileSync(page, html(pin));
    execFileSync(chrome, ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=1000,1500', `--screenshot=${png}`, 'file://' + page], { stdio: 'ignore', timeout: 60000 });
    execFileSync('convert', [png, '-crop', '1000x1500+0+0', '+repage', '-quality', '84', jpg]);
    index.push({ key: pin.key, day, feed: pin.feed, title: pin.title, description: pin.description, link: pin.link, bytes: fs.statSync(jpg).size });
    console.log('rendered', pin.key);
  } catch (error) { console.warn('skipped', pin.key, error.message); }
}

const oldest = new Date(Date.parse(day) - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
for (const old of index.filter(x => x.day < oldest)) fs.rmSync(path.join(out, old.key + '.jpg'), { force: true });
index = index.filter(x => x.day >= oldest);
if (!index.length) throw new Error('No pins');
fs.writeFileSync(indexFile, JSON.stringify(index, null, 1));
for (const feed of ['valentines', 'ideas']) {
  const items = index.filter(x => x.feed === feed).sort((a, b) => b.key.localeCompare(a.key));
  fs.writeFileSync(path.join(out, feed + '.xml'), `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${feed === 'ideas' ? 'Shopping ideas' : "Valentine's Day gifts"} | Newest Coupons</title><link>https://newestcoupons.com/</link><description>Ideas from AliExpress, chosen by rating and orders.</description><language>en</language>${items.map(x => `<item><title>${esc(x.title)}</title><link>${esc(x.link)}</link><guid>${esc(x.link)}</guid><pubDate>${new Date(x.day + 'T11:00:00Z').toUTCString()}</pubDate><description>${esc(x.description)}</description><enclosure url="${esc(base + x.key)}.jpg" type="image/jpeg" length="${x.bytes}"/></item>`).join('')}</channel></rss>`);
}
