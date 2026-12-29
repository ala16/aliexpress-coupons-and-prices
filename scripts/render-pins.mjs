// Turns the day's Pin plan from newestcoupons.com into vertical 1000x1500 images and RSS feeds.
// Output goes to the folder given as the second argument, which already holds the last days' images.
// Usage: node scripts/render-pins.mjs pins.json out <base URL of the images>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [specFile, out, base] = process.argv.slice(2);
const KEEP_DAYS = 4;
const chrome = process.env.CHROME || 'google-chrome';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const { day, pins } = JSON.parse(fs.readFileSync(specFile, 'utf8'));
if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Array.isArray(pins)) throw new Error('Unexpected pins.json');
fs.mkdirSync(out, { recursive: true });
const indexFile = path.join(out, 'index.json');
let index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : [];

const COLORS = { valentines: ['#fbe9e7', '#8e1b2f'], ideas: ['#eef1ea', '#24382c'], gifts: ['#fdf1e3', '#7a2e12'], tech: ['#e9eef6', '#1b2f52'], home: ['#f1ede6', '#3f3428'], style: ['#f6ebf0', '#5a2140'], pets: ['#e8f3f0', '#17463d'] };
const CHANNELS = { valentines: "Valentine's Day gifts", ideas: 'Shopping ideas', gifts: 'Gift ideas', tech: 'Tech gadgets', home: 'Home and kitchen finds', style: 'Fashion and jewelry', pets: 'Pet finds' };
const html = pin => {
  const [bg, ink] = COLORS[pin.feed] || COLORS.ideas, single = pin.files.length === 1;
  return `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}body{width:1000px;height:1500px;background:${bg};color:${ink};font-family:"Liberation Sans",Arial,sans-serif;padding:56px 44px 0;overflow:hidden}
h1{font:700 ${pin.heading.length > 32 ? 80 : 92}px/1.04 "Liberation Serif",Georgia,serif;height:290px;display:flex;align-items:center;text-wrap:balance}
.g{display:grid;grid-template-columns:${single ? '1fr' : '1fr 1fr'};gap:20px}.g div{height:${single ? 912 : 446}px;border-radius:26px;background:#fff center/cover no-repeat}
footer{display:flex;justify-content:space-between;align-items:center;height:210px;font-size:36px}footer b{font-size:40px}</style>
<h1><span>${esc(pin.heading)}</span></h1><div class="g">${pin.files.map(f => `<div style="background-image:url('${f}')"></div>`).join('')}</div>
<footer><span>${esc(pin.note)}</span><b>newestcoupons.com</b></footer>`;
};

// Seller photos often carry banners and codes: count the words on each candidate and keep the plainest photo.
const wordsOn = file => execFileSync('tesseract', [file, '-', '--psm', '11'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString().split(/\s+/).filter(w => /[a-z0-9]{2,}/i.test(w)).length;
const MAX_WORDS = 14;
// Listings whose photo shows another brand's logo. The title does not say so, so they are added by hand (listing id).
const BLOCKED = ['3256811863267103', '3256809396105773', '3256808612545043'];

const tmp = fs.mkdtempSync('/tmp/pins-');
for (const pin of pins) {
  if (!/^[a-z0-9-]+$/.test(pin.key)) continue;
  try {
    const chosen = [];
    for (const [i, slot] of pin.slots.entries()) {
      let best = null;
      for (const [j, item] of slot.entries()) {
        if (BLOCKED.some(id => item.slug.endsWith('-' + id))) continue;
        const r = await fetch(item.image, { signal: AbortSignal.timeout(20000) }).catch(() => null);
        if (!r?.ok || !/^image\//.test(r.headers.get('content-type') || '')) continue;
        const file = path.join(tmp, `${pin.key}-${i}-${j}`);
        fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        const words = wordsOn(file);
        if (!best || words < best.words) best = { ...item, file, words };
        if (words <= 1) break;
      }
      if (!best || best.words > MAX_WORDS) throw new Error('no plain photo for place ' + (i + 1));
      chosen.push(best);
    }
    pin.files = chosen.map(c => 'file://' + c.file);
    pin.note = `Rated ${Math.min(...chosen.map(c => c.rating)).toFixed(1)}+ by buyers`;
    const one = chosen[0], end = '. See the current price in USD and coupon codes on Newest Coupons. Affiliate link: we may earn a commission.';
    if (pin.link) { // a collage: the link names the pictured products, and the page shows them first
      pin.link += `&items=${chosen.map(c => c.slug).join(',')}`;
      pin.description = `${pin.intro} In this Pin: ${chosen.map(c => c.name).join('; ')}`.slice(0, 380) + end;
    } else { // one product
      pin.link = one.link;
      pin.title = one.name;
      pin.note = `Rated ${one.rating}/5 · ${one.orders.toLocaleString('en-US')} sold`;
      pin.description = `${pin.intro}: ${one.name}. Rated ${one.rating}/5 by buyers with ${one.orders.toLocaleString('en-US')} orders when listed`.slice(0, 380) + end;
    }
    const page = path.join(tmp, pin.key + '.html'), png = path.join(tmp, pin.key + '.png'), jpg = path.join(out, pin.key + '.jpg');
    fs.writeFileSync(page, html(pin));
    execFileSync(chrome, ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=1000,1500', `--screenshot=${png}`, 'file://' + page], { stdio: 'ignore', timeout: 60000 });
    execFileSync('convert', [png, '-crop', '1000x1500+0+0', '+repage', '-quality', '84', jpg]);
    index = index.filter(x => x.key !== pin.key); // a second run on the same day replaces the Pin
    index.push({ key: pin.key, day, feed: pin.feed, title: pin.title, description: pin.description, link: pin.link, bytes: fs.statSync(jpg).size });
    console.log('rendered', pin.key);
  } catch (error) { console.warn('skipped', pin.key, error.message); }
}

const oldest = new Date(Date.parse(day) - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
for (const old of index.filter(x => x.day < oldest)) fs.rmSync(path.join(out, old.key + '.jpg'), { force: true });
index = index.filter(x => x.day >= oldest);
if (!index.length) throw new Error('No pins');
fs.writeFileSync(indexFile, JSON.stringify(index, null, 1));
for (const feed of Object.keys(CHANNELS)) {
  const items = index.filter(x => x.feed === feed).sort((a, b) => b.key.localeCompare(a.key));
  fs.writeFileSync(path.join(out, feed + '.xml'), `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${CHANNELS[feed]} | Newest Coupons</title><link>https://newestcoupons.com/</link><description>Ideas from AliExpress, chosen by rating and orders.</description><language>en</language>${items.map(x => `<item><title>${esc(x.title)}</title><link>${esc(x.link)}</link><guid>${esc(x.link)}</guid><pubDate>${new Date(x.day + 'T11:00:00Z').toUTCString()}</pubDate><description>${esc(x.description)}</description><enclosure url="${esc(base + x.key)}.jpg" type="image/jpeg" length="${x.bytes}"/></item>`).join('')}</channel></rss>`);
}
