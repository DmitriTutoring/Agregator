import express from 'express';
import Parser from 'rss-parser';
import { readFileSync } from 'node:fs';

try {
  for (const line of readFileSync(new URL('./.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
} catch { /* .env is optional */ }

const app = express();
const port = process.env.PORT || 3000;
const refreshIntervalMs = 60 * 60 * 1000;
const weatherApiKey = process.env.WEATHERAPI_KEY || '';
const coinMarketCapApiKey = process.env.COINMARKETCAP_API_KEY || '';
const metalChartsApiKey = process.env.METALCHARTS_API_KEY || '';
const lottoApiKey = process.env.LOTTO_API_KEY || '';
const marketCache = new Map();
const marketCacheTtlMs = 15 * 60 * 1000;
const externalDataCache = { fuel: null, fuelFetchedAt: 0, lotto: null, lottoFetchedAt: 0 };
const weatherCache = new Map();
const weatherCacheTtlMs = 30 * 60 * 1000;

const parser = new Parser({
  timeout: 10000,
  customFields: {
    item: [
      ['media:content', 'mediaContent', { keepArray: true }],
      ['media:thumbnail', 'mediaThumbnail', { keepArray: true }],
      ['media:group', 'mediaGroup', { keepArray: true }]
    ]
  }
});

const FEEDS = [
  {
    name: 'Onet Wiadomo\u015bci',
    sourceGroup: 'onet-wiadomosci',
    url: 'https://wiadomosci.onet.pl/rss',
    weight: 3,
    region: 'polska'
  },
  {
    name: 'Newsweek Polska',
    sourceGroup: 'newsweek-polska',
    url: 'https://www.newsweek.pl/rss.xml',
    weight: 2,
    region: 'polska'
  },

  {
    name: 'Polskie Radio Bia\u0142ystok',
    sourceGroup: 'radio-bialystok',
    url: 'https://www.radio.bialystok.pl/rss',
    weight: 4,
    region: 'podlasie'
  },
  {
    name: 'Gazeta.pl Wiadomo\u015bci',
    sourceGroup: 'gazeta-wiadomosci',
    url: 'https://wiadomosci.gazeta.pl/pub/rss/wiadomosci.htm',
    weight: 3,
    region: 'polska'
  },
  {
    name: 'RMF24 · Białystok',
    sourceGroup: 'rmf24',
    url: 'https://www.rmf24.pl/regiony/bialystok/feed',
    weight: 5,
    region: 'podlasie'
  },
  {
    name: 'RMF24 · Polska',
    sourceGroup: 'rmf24',
    url: 'https://www.rmf24.pl/fakty/polska/feed',
    weight: 3,
    region: 'polska'
  },
  {
    name: 'RMF24 · Świat',
    sourceGroup: 'rmf24',
    url: 'https://www.rmf24.pl/fakty/swiat/feed',
    weight: 2,
    region: 'swiat'
  },
  {
    name: 'PAP MediaRoom',
    sourceGroup: 'pap',
    url: 'https://pap-mediaroom.pl/rss.xml',
    weight: 3,
    region: 'polska'
  },
  {
    name: 'Interia Wydarzenia',
    sourceGroup: 'interia',
    url: 'https://wydarzenia.interia.pl/feed',
    weight: 2,
    region: 'polska'
  },
  {
    name: 'Polsat News',
    sourceGroup: 'polsat',
    url: 'https://www.polsatnews.pl/rss/',
    weight: 2,
    region: 'polska'
  },
  {
    name: 'Białystok — oficjalny portal miasta', sourceGroup: 'bialystok-pl',
    url: 'https://www.bialystok.pl/rss/index/feed/id.2', weight: 4, region: 'bialystok'
  },
  {
    name: 'Wyborcza Białystok', sourceGroup: 'wyborcza',
    url: 'https://bialystok.wyborcza.pl/pub/rss/bialystok.xml', weight: 4, region: 'bialystok'
  },
  {
    name: 'TVN24 — Polska', sourceGroup: 'tvn24',
    url: 'https://tvn24.pl/polska.xml', weight: 3, region: 'polska'
  },
  {
    name: 'OKO.press', sourceGroup: 'oko',
    url: 'https://oko.press/feed', weight: 2, region: 'polska'
  },
  {
    name: 'BBC News — Świat', sourceGroup: 'bbc',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml', weight: 2, region: 'swiat'
  },
  {
    name: 'The Guardian — World', sourceGroup: 'guardian',
    url: 'https://www.theguardian.com/world/rss', weight: 2, region: 'swiat'
  },
  {
    name: 'RMF24 — Nauka', sourceGroup: 'rmf24-nauka',
    url: 'https://www.rmf24.pl/nauka/feed', weight: 2, region: 'nauka', category: 'nauka'
  },
  {
    name: 'Nauka w Polsce (PAP)', sourceGroup: 'science-in-poland',
    url: 'https://scienceinpoland.pap.pl/all/rss.xml', weight: 3, region: 'nauka', category: 'nauka'
  },
  {
    name: 'RMF24 — Sport', sourceGroup: 'rmf24-sport',
    url: 'https://www.rmf24.pl/sport/feed', weight: 2, region: 'sport', category: 'sport'
  },
  {
    name: 'BBC News — Technology', sourceGroup: 'bbc-technology',
    url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', weight: 2, region: 'technologia', category: 'technologia'
  },
  {
    name: 'The Guardian — Technology', sourceGroup: 'guardian-technology',
    url: 'https://www.theguardian.com/technology/rss', weight: 2, region: 'technologia', category: 'technologia'
  },
  {
    name: 'RMF24 — Kultura', sourceGroup: 'rmf24-kultura',
    url: 'https://www.rmf24.pl/kultura/feed', weight: 2, region: 'kultura', category: 'kultura'
  },
  {
    name: 'PAP MediaRoom — Ludzie i kultura', sourceGroup: 'pap-kultura',
    url: 'https://pap-mediaroom.pl/kategoria/ludzie-i-kultura/rss.xml', weight: 1, region: 'kultura', category: 'kultura'
  },
  {
    name: 'Nauka w Polsce — Zdrowie', sourceGroup: 'science-in-poland-health',
    url: 'https://scienceinpoland.pap.pl/zdrowie/rss.xml', weight: 2, region: 'zdrowie', category: 'zdrowie'
  },
  {
    name: 'BBC News — Health', sourceGroup: 'bbc-health',
    url: 'https://feeds.bbci.co.uk/news/health/rss.xml', weight: 2, region: 'zdrowie', category: 'zdrowie'
  },
  {
    name: 'Kurier Poranny',
    sourceGroup: 'kurier-poranny',
    url: 'https://poranny.pl/rss',
    weight: 4,
    region: 'podlasie'
  },
  {
    name: 'Gazeta Współczesna',
    sourceGroup: 'wspolczesna',
    url: 'https://wspolczesna.pl/rss',
    weight: 4,
    region: 'podlasie'
  },
  {
    name: 'Sport.pl',
    sourceGroup: 'sport-pl',
    url: 'https://www.sport.pl/pub/rss/sport.xml',
    weight: 3,
    region: 'sport',
    category: 'sport'
  },
  {
    name: 'Przegląd Sportowy',
    sourceGroup: 'przeglad-sportowy',
    url: 'https://przegladsportowy.onet.pl/.feed',
    weight: 3,
    region: 'sport',
    category: 'sport'
  },
  {
    name: 'Meczyki.pl',
    sourceGroup: 'meczyki',
    url: 'https://www.meczyki.pl/newsy/rss.xml',
    weight: 3,
    region: 'sport',
    category: 'sport'
  },
  {
    name: 'SportoweFakty',
    sourceGroup: 'sportowefakty',
    url: 'https://sportowefakty.wp.pl/rss.xml',
    weight: 3,
    region: 'sport',
    category: 'sport'
  },
  {
    name: 'Interia Sport',
    sourceGroup: 'interia-sport',
    url: 'https://sport.interia.pl/feed',
    weight: 3,
    region: 'sport',
    category: 'sport'
  },
  {
    name: 'Eurosport Polska',
    sourceGroup: 'eurosport',
    url: 'https://news.google.com/rss/search?q=site%3Aeurosport.pl&hl=pl&gl=PL&ceid=PL%3Apl',
    weight: 3,
    region: 'sport',
    category: 'sport'
  },
  {
    name: 'BIA24',
    sourceGroup: 'bia24',
    url: 'https://news.google.com/rss/search?q=site%3Abia24.pl%2Fkategorie%2Fwiadomosci&hl=pl&gl=PL&ceid=PL%3Apl',
    weight: 4,
    region: 'bialystok'
  },
  {
    name: 'BiałystokOnline',
    sourceGroup: 'bialystok-online',
    url: 'https://news.google.com/rss/search?q=site%3Abialystokonline.pl&hl=pl&gl=PL&ceid=PL%3Apl',
    weight: 3,
    region: 'bialystok'
  }
];

function decodeHtml(value = '') {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function firstUrl(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = firstUrl(entry);
      if (found) return found;
    }
  }
  if (typeof value === 'object') {
    return value.$?.url || value.url || value.href || value['@_url'] || null;
  }
  return null;
}

function extractImage(item) {
  const candidates = [
    item.enclosure?.url,
    firstUrl(item.mediaContent),
    firstUrl(item.mediaThumbnail),
    firstUrl(item.mediaGroup),
    item.image?.url
  ].filter(Boolean);

  if (candidates[0]) return candidates[0];

  // Google News often places a thumbnail inside the raw RSS description.
  // Prefer HTML fields because contentSnippet is usually already plain text.
  const html = [item.content, item.description, item['content:encoded'], item.contentSnippet]
    .filter(Boolean)
    .join(' ');
  const imageTag = html.match(/<img\b[^>]*>/i)?.[0];
  const imageUrl = imageTag?.match(/(?:src|data-src|data-lazy-src|data-original)=["']([^"']+)["']/i)?.[1]
    || imageTag?.match(/srcset=["']([^"']+)["']/i)?.[1]?.split(',')[0]?.trim()?.split(/\s+/)[0];
  return imageUrl || null;
}

function sourceName(item, fallback) {
  if (typeof item.source === 'string') return item.source;
  if (item.source?.name) return item.source.name;
  return fallback;
}

function normalizedImageTitle(value = '') {
  return decodeHtml(decodeHtml(value))
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function addBia24HomepageImages(items) {
  try {
    const storiesByTitle = new Map();
    const headers = {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      accept: 'text/html,application/xhtml+xml'
    };
    for (const pageUrl of ['https://bia24.pl/kategorie/wiadomosci/', 'https://bia24.pl/']) {
      const response = await fetch(pageUrl, { headers, signal: AbortSignal.timeout(10000) });
      if (!response.ok) continue;
      const html = await response.text();
      const addStory = (title, source, href) => {
        const key = normalizedImageTitle(title);
        if (!key || !source || !href || storiesByTitle.has(key)) return;
        storiesByTitle.set(key, {
          image: new URL(source, response.url || pageUrl).href,
          url: new URL(href, response.url || pageUrl).href
        });
      };

      for (const match of html.matchAll(/<img\b[^>]*class=["'][^"']*article-list__image[^"']*["'][^>]*>/gi)) {
        const tag = match[0];
        const title = tag.match(/\balt=["']([^"']+)["']/i)?.[1];
        const source = tag.match(/\b(?:src|data-src|data-lazy-src)=["']([^"']+)["']/i)?.[1];
        const following = html.slice(match.index, match.index + 1800);
        const href = following.match(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*\btitle=["']([^"']+)["']/i)?.[1]
          || following.match(/<a\b[^>]*\bhref=["']([^"']+)["']/i)?.[1];
        addStory(title, source, href);
      }

      const tiles = /<a\b[^>]*class=["'][^"']*news-tile[^"']*["'][^>]*>[\s\S]*?<\/a>/gi;
      for (const match of html.matchAll(tiles)) {
        const tile = match[0];
        const titleHtml = tile.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1];
        const source = tile.match(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/i)?.[1];
        const href = tile.match(/<a\b[^>]*\bhref=["']([^"']+)["']/i)?.[1];
        if (titleHtml) addStory(decodeHtml(titleHtml), source, href);
      }
    }

    for (const item of items) {
      const story = storiesByTitle.get(normalizedImageTitle(item.title));
      if (!story) continue;
      if (!item.image) item.image = story.image;
      item.url = story.url;
      item.publisherUrl = story.url;
    }
  } catch {
    return;
  }
}
async function addBialystokOnlineHomepageImages(items) {
  try {
    const response = await fetch('https://www.bialystokonline.pl/', {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        accept: 'text/html,application/xhtml+xml'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return new Set();
    const html = await response.text();
    const imagesByTitle = new Map();
    const matchedTitles = new Set();

    for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
      const tag = match[0];
      const title = tag.match(/\balt=["']([^"']+)["']/i)?.[1];
      const source = tag.match(/\b(?:src|data-src|data-lazy-src)=["']([^"']+)["']/i)?.[1];
      if (!title || !source || !/\/gfx\/gfx_artykuly\//i.test(source) || /^(data:|blob:|javascript:)/i.test(source)) continue;
      const key = normalizedImageTitle(title);
      if (!key || imagesByTitle.has(key)) continue;
      imagesByTitle.set(key, new URL(source, response.url || 'https://www.bialystokonline.pl/').href);
    }

    for (const item of items) {
      const key = normalizedImageTitle(item.title);
      const image = imagesByTitle.get(key);
      if (!image) continue;
      matchedTitles.add(key);
      if (!item.image) item.image = image;
    }
    return matchedTitles;
  } catch {
    return new Set();
  }
}
const googleNewsUrlCache = new Map();
async function resolveGoogleNewsArticle(url) {
  if (googleNewsUrlCache.has(url)) return googleNewsUrlCache.get(url);
  try {
    const headers = {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      accept: 'text/html,application/xhtml+xml'
    };
    let response = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    let html = await response.text();
    if (/consent\.google\.com/i.test(response.url)) {
      const formMatch = html.match(/<form[^>]+action=["']([^"']*\/save[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i);
      if (!formMatch) return null;
      const fields = {};
      for (const input of formMatch[2].matchAll(/<input\b[^>]*>/gi)) {
        const name = input[0].match(/\bname=["']([^"']+)["']/i)?.[1];
        const value = input[0].match(/\bvalue=["']([^"']*)["']/i)?.[1] || '';
        if (name) fields[name] = value;
      }
      response = await fetch(new URL(formMatch[1], response.url), {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields),
        redirect: 'follow',
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return null;
      html = await response.text();
    }

    const signature = html.match(/data-n-a-sg=["']([^"']+)["']/i)?.[1];
    const timestamp = Number(html.match(/data-n-a-ts=["'](\d+)["']/i)?.[1]);
    const articleId = new URL(url).pathname.match(/\/(?:rss\/)?articles\/([^/]+)/i)?.[1];
    if (!signature || !Number.isFinite(timestamp) || !articleId) return null;

    const inner = JSON.stringify([
      'garturlreq',
      [['X', 'X', ['X', 'X'], null, null, 1, 1, 'PL:pl', null, 1, null, null, null, null, null, 0, 1], 'X', 'X', 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0],
      articleId,
      timestamp,
      signature
    ]);
    const rpcResponse = await fetch('https://news.google.com/_/DotsSplashUi/data/batchexecute', {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
        origin: 'https://news.google.com',
        referer: 'https://news.google.com/',
        'x-same-domain': '1'
      },
      body: new URLSearchParams({ 'f.req': JSON.stringify([[['Fbv4je', inner]]]) }),
      signal: AbortSignal.timeout(8000)
    });
    if (!rpcResponse.ok) return null;
    const responseText = await rpcResponse.text();
    const jsonText = responseText.split(/\r?\n\r?\n/, 2)[1];
    if (!jsonText) return null;
    const frames = JSON.parse(jsonText);
    const frame = frames.find((entry) => entry[0] === 'wrb.fr' && entry[1] === 'Fbv4je');
    const publisherUrl = frame?.[2] ? JSON.parse(frame[2])?.[1] : null;
    if (!publisherUrl || !/^https?:\/\//i.test(publisherUrl) || /news\.google\.com/i.test(new URL(publisherUrl).hostname)) return null;
    if (googleNewsUrlCache.size > 200) googleNewsUrlCache.delete(googleNewsUrlCache.keys().next().value);
    googleNewsUrlCache.set(url, publisherUrl);
    return publisherUrl;
  } catch {
    return null;
  }
}

async function fetchPageImage(url, resolveGoogleNews = false, expectedTitle = '') {
  if (!url) return null;
  if (/^https?:\/\/news\.google\.com\//i.test(url)) {
    if (!resolveGoogleNews) return null;
    url = await resolveGoogleNewsArticle(url);
    if (!url) return null;
    const resolvedUrl = new URL(url);
    if (resolveGoogleNews && resolvedUrl.hostname.endsWith('bialystokonline.pl') && !/,artykul,\d+/i.test(resolvedUrl.pathname)) return null;
    if (!url) return null;
  }
  try {
    let response = await fetch(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        accept: 'text/html,application/xhtml+xml'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;

    let pageUrl = response.url || url;
    let html = await response.text();
    if (/consent\.google\.com/i.test(pageUrl)) {
      const formMatch = html.match(/<form[^>]+action=["']([^"']*\/save[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i);
      if (formMatch) {
        const fields = {};
        for (const input of formMatch[2].matchAll(/<input\b[^>]*>/gi)) {
          const name = input[0].match(/\bname=["']([^"']+)["']/i)?.[1];
          const value = input[0].match(/\bvalue=["']([^"']*)["']/i)?.[1] || '';
          if (name) fields[name] = value;
        }
        const consentResponse = await fetch(formMatch[1], {
          method: 'POST',
          headers: {
            'user-agent': 'Mozilla/5.0',
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams(fields),
          redirect: 'follow',
          signal: AbortSignal.timeout(8000)
        });
        if (consentResponse.ok && !/consent\.google\.com/i.test(consentResponse.url)) {
          pageUrl = consentResponse.url || url;
          html = await consentResponse.text();
        }
      }
    }

    const metaTags = [...html.matchAll(/<meta\b[^>]*>/gi)].map((match) => match[0]);
    if (resolveGoogleNews && expectedTitle) {
      const pageTitle = metaTags
        .map((tag) => {
          const property = tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
          return property === 'og:title' ? tag.match(/content=["']([^"']+)["']/i)?.[1] : null;
        })
        .find(Boolean) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
      const expected = normalizedImageTitle(expectedTitle);
      if (!pageTitle || !normalizedImageTitle(pageTitle).includes(expected)) {
        return null;
      }
    }
    const metaImage = metaTags
      .map((tag) => {
        const property = tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
        const content = tag.match(/content=["']([^"']+)["']/i)?.[1];
        return ['og:image', 'twitter:image', 'twitter:image:src'].includes(property) ? content : null;
      })
      .find(Boolean);
    if (metaImage) return new URL(metaImage, pageUrl).href;

    const imageTags = [...html.matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
    for (const tag of imageTags) {
      const source = tag.match(/(?:src|data-src|data-lazy-src|data-original)=["']([^"']+)["']/i)?.[1]
        || tag.match(/srcset=["']([^"']+)["']/i)?.[1]?.split(',')[0]?.trim()?.split(/\s+/)[0];
      if (!source || /^(data:|blob:|javascript:)/i.test(source)) continue;
      const lower = source.toLowerCase();
      if (/logo|icon|avatar|emoji|sprite|tracking|pixel/.test(lower)) continue;
      const width = Number.parseInt(tag.match(/width=["'](\d+)/i)?.[1] || '0', 10);
      const height = Number.parseInt(tag.match(/height=["'](\d+)/i)?.[1] || '0', 10);
      if ((width && width < 160) || (height && height < 120)) continue;
      return new URL(source, pageUrl).href;
    }
  } catch {
    return null;
  }
  return null;
}


function articleRegion(item, feed) {
  if (feed.region !== 'podlasie') return feed.region;
  const text = `${item.title || ''} ${item.contentSnippet || ''} ${item.description || ''}`.toLowerCase();
  return /bialystok|bialymstok|bialostoc|stolicy podlasia/.test(text) ? 'bialystok' : 'podlasie';
}

const REGION_WEIGHTS = {
  bialystok: 5, podlasie: 4, polska: 3, swiat: 2,
  nauka: 3, sport: 3, technologia: 3, kultura: 3, zdrowie: 3
};
function sourceFilterId(feed) {
  const group = feed.sourceGroup || feed.name || 'unknown';
  if (/^rmf24(?:-|$)/.test(group)) return 'rmf24';
  if (/^bbc(?:-|$)/.test(group)) return 'bbc';
  if (/^guardian(?:-|$)/.test(group)) return 'guardian';
  if (/^pap(?:-|$)/.test(group)) return 'pap';
  if (/^science-in-poland(?:-|$)/.test(group)) return 'science-in-poland';
  return group;
}

const SOURCE_FILTER_NAMES = {
  rmf24: 'RMF24',
  bbc: 'BBC News',
  guardian: 'The Guardian',
  pap: 'PAP MediaRoom',
  'science-in-poland': 'Nauka w Polsce (PAP)'
};

function sourceFilterName(feed) {
  const id = sourceFilterId(feed);
  return SOURCE_FILTER_NAMES[id] || feed.name;
}
const translationCache = new Map();
const translateEnglish = process.env.TRANSLATE_ENGLISH !== 'false';
async function translateText(text) {
  const value = String(text || '').trim();
  if (!value || value.length < 3) return value;
  if (translationCache.has(value)) return translationCache.get(value);
  try {
    const url = new URL('https://translate.googleapis.com/translate_a/single');
    url.searchParams.set('client', 'gtx');
    url.searchParams.set('sl', 'auto');
    url.searchParams.set('tl', 'pl');
    url.searchParams.set('dt', 't');
    url.searchParams.set('q', value.slice(0, 900));
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return value;
    const payload = await response.json();
    const translated = Array.isArray(payload?.[0])
      ? payload[0].map((part) => part?.[0] || '').join('').trim()
      : '';
    const result = translated || value;
    if (translationCache.size > 2000) translationCache.delete(translationCache.keys().next().value);
    translationCache.set(value, result);
    return result;
  } catch {
    return value;
  }
}
async function translateEnglishArticle(article, feed) {
  if (!translateEnglish || !['bbc', 'guardian'].includes(sourceFilterId(feed))) return article;
  const [title, description] = await Promise.all([
    translateText(article.title),
    translateText(article.description)
  ]);
  return { ...article, title, description };
}
function normalize(item, feed) {
  const title = decodeHtml(item.title || '').replace(/\s*[-|] [^-|]+$/, '').trim() || 'Bez tytułu';
  const description = decodeHtml(item.contentSnippet || item.content || item.description || '');
  const region = articleRegion(item, feed);

  return {
    title,
    description,
    image: extractImage(item),
    source: sourceName(item, feed.name),
    sourceGroup: feed.sourceGroup || feed.name,
    sourceId: feed.sourceGroup || feed.name,
    sourceFilterId: sourceFilterId(feed),
    sourceFilterName: sourceFilterName(feed),
    url: item.link,
    publishedAt: item.isoDate || item.pubDate || new Date().toISOString(),
    region,
    category: feed.category || null,
    weight: REGION_WEIGHTS[region] || feed.weight,
    publisherUrl: item.source?.url || null
  };
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.url || item.title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function selectBalanced(items, limit, maxPerSource = 2) {
  const selected = [];
  const counts = new Map();

  for (const item of items) {
    const source = item.sourceGroup || item.source || 'unknown';
    const count = counts.get(source) || 0;
    if (count >= maxPerSource) continue;
    selected.push(item);
    counts.set(source, count + 1);
    if (selected.length === limit) return selected;
  }

  if (selected.length < limit) {
    for (const item of items) {
      if (selected.includes(item)) continue;
      selected.push(item);
      if (selected.length === limit) break;
    }
  }

  return selected;
}
const STORY_STOP_WORDS = new Set(['the', 'and', 'dla', 'jest', 'czy', 'jak', 'co', 'na', 'w', 'z', 'do', 'po', 'o', 'i', 'a', 'się', 'nie', 'to', 'że', 'kto', 'ma', 'nowy', 'nowa', 'nowe']);

function storyTokens(title = '') {
  return new Set(title.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ąęćłńóśźż ]/gi, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STORY_STOP_WORDS.has(token)));
}

function tokenSimilarity(left, right) {
  const intersection = [...left].filter((token) => right.has(token)).length;
  const union = new Set([...left, ...right]).size;
  const smaller = Math.min(left.size, right.size);
  return union ? Math.max(intersection / union, smaller ? intersection / smaller : 0) : 0;
}

function normalizedSportsText(value = '') {
  return String(value).toLocaleLowerCase('pl-PL')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l');
}

const JAGIELLONIA_NEWS = /\bjagiellon\w*\b|\bjaga\b/;
const POLISH_SPORTS_NEWS = /\b(?:polsk\w*|polak\w*|poland|ekstraklas\w*|puchar polski|[12]\.\s*liga|legi\w*|lech\w*|rakow\w*|widzew\w*|wisl\w*|gornik\w*|pogon\w*|cracovia|slask\w*|motor lublin|ark\w*|koron\w*|radomiak\w*|piast\w*|zagleb\w*|reprezentacj\w* polsk\w*)\b/;

function sportsPriority(article) {
  if (article.category !== 'sport' && article.region !== 'sport') return 0;
  const text = normalizedSportsText(`${article.title || ''} ${article.description || ''}`);
  if (JAGIELLONIA_NEWS.test(text)) return 2;
  return POLISH_SPORTS_NEWS.test(text) ? 1 : 0;
}

function topStories(items, limit = 5, category = 'all') {
  const clusters = [];
  const ordered = [...items].sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));

  for (const item of ordered) {
    const tokens = storyTokens(item.title);
    const cluster = clusters.find((candidate) => tokenSimilarity(tokens, candidate.tokens) >= 0.65);
    if (cluster) {
      cluster.items.push(item);
      cluster.tokens = new Set([...cluster.tokens, ...tokens]);
    } else {
      clusters.push({ items: [item], tokens });
    }
  }

  const stories = clusters.map((cluster) => {
    const sources = [...new Set(cluster.items.map((item) => item.source))];
    const representative = [...cluster.items].sort((a, b) => {
      const imageDiff = Number(Boolean(b.image)) - Number(Boolean(a.image));
      return imageDiff || (new Date(b.publishedAt) - new Date(a.publishedAt));
    })[0];
    const latest = cluster.items.reduce((latestItem, item) =>
      new Date(item.publishedAt) > new Date(latestItem.publishedAt) ? item : latestItem, cluster.items[0]);
    const priority = Math.max(...cluster.items.map(sportsPriority));

    return {
      ...representative,
      source: sources.join(' · '),
      sourceCount: sources.length,
      publishedAt: latest.publishedAt,
      sportsPriority: priority,
      popularityScore: sources.length * 1000000000 + new Date(latest.publishedAt).getTime()
    };
  }).sort((a, b) => {
    const priorityDiff = category === 'sport'
      ? b.sportsPriority - a.sportsPriority
      : 0;
    return priorityDiff || (b.popularityScore - a.popularityScore);
  });

  if (category === 'all') {
    const selected = [];
    const choose = (matches, compare = (a, b) => b.popularityScore - a.popularityScore) => {
      const candidates = stories.filter((story) => !selected.includes(story) && matches(story)).sort(compare);
      if (candidates.length) selected.push(candidates[0]);
    };
    const isSport = (story) => story.category === 'sport' || story.region === 'sport';
    const isPoland = (story) => !isSport(story) && (story.category === 'polska' || story.region === 'polska');
    const isWorld = (story) => !isSport(story) && (story.category === 'swiat' || story.region === 'swiat');
    const otherTopics = new Set(['technologia', 'kultura', 'nauka', 'zdrowie']);

    choose((story) => story.region === 'bialystok' || story.region === 'podlasie');
    choose(isSport, (a, b) => b.sportsPriority - a.sportsPriority || b.popularityScore - a.popularityScore);
    choose(isPoland);
    choose(isWorld);
    choose((story) => otherTopics.has(story.category) || otherTopics.has(story.region));

    const remaining = stories.filter((story) => !selected.includes(story));
    const extraCount = limit - selected.length;
    const extras = extraCount > 0 ? selectBalanced(remaining, extraCount, 2) : [];
    return [...selected, ...extras].slice(0, limit);
  }
  return selectBalanced(stories, limit, 2);
}

async function readFeed(feed) {
  const response = await fetch(feed.url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Feed returned HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  let xml = new TextDecoder('utf-8').decode(bytes);
  if (xml.includes('�')) xml = new TextDecoder('windows-1250').decode(bytes);
  const data = await parser.parseString(xml);
  let items = await Promise.all(data.items.map(async (item) => translateEnglishArticle(normalize(item, feed), feed)));
  if (feed.sourceGroup === 'bia24') await addBia24HomepageImages(items);
  if (feed.sourceGroup === 'bialystok-online') {
    const editorialTitles = await addBialystokOnlineHomepageImages(items);
    items = items.filter((item) => editorialTitles.has(normalizedImageTitle(item.title)));
  }
  const pageImageCandidates = items.filter((item) => !item.image && item.url).slice(0, 20);

  const fetchItemImage = async (item) => {
    const resolveGoogleNews = ['bialystok-online', 'bia24'].includes(item.sourceGroup);
    const pageImage = await fetchPageImage(item.url, resolveGoogleNews, item.title);
    if (pageImage) item.image = pageImage;
  };
  const googleNewsCandidates = pageImageCandidates.filter((item) => ['bialystok-online', 'bia24'].includes(item.sourceGroup));
  const otherCandidates = pageImageCandidates.filter((item) => !['bialystok-online', 'bia24'].includes(item.sourceGroup));
  await Promise.all(otherCandidates.map(fetchItemImage));
  for (let index = 0; index < googleNewsCandidates.length; index += 3) {
    await Promise.all(googleNewsCandidates.slice(index, index + 3).map(fetchItemImage));
  }

  return items;
}

let newsCache = {
  articles: [],
  fetchedAt: null,
  failedSources: []
};
let refreshPromise = null;

async function refreshNews() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const results = await Promise.allSettled(FEEDS.map(readFeed));
    const articles = results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);

    const ranked = dedupe(articles).sort((a, b) => {
      const dateDiff = new Date(b.publishedAt) - new Date(a.publishedAt);
      const weightDiff = b.weight - a.weight;
      return weightDiff * 1000000000 + dateDiff;
    });

    newsCache = {
      articles: ranked,
      fetchedAt: new Date().toISOString(),
      failedSources: results
        .map((result, index) => result.status === 'rejected' ? FEEDS[index].name : null)
        .filter(Boolean)
    };

    console.log('News refreshed: ' + ranked.length + ' articles');
  })().catch((error) => {
    console.error('News refresh failed:', error.message);
  }).finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

const simplifyLocation = (value) => String(value || '').toLocaleLowerCase('pl-PL').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
const weatherLocations = new Set(['Białystok','Warszawa','Kraków','Gdańsk','Wrocław','Poznań','Łódź','Lublin','Olsztyn','Suwałki','Łomża']);
app.get('/api/weather', async (req, res) => {
  const requested = String(req.query.location || 'Białystok').trim();
  const location = requested.slice(0, 100);
  if (location.length < 2) return res.status(400).json({ error: 'invalid_location', message: 'Podaj miejscowość.' });
  const days = 3;
  const cacheKey = location.toLocaleLowerCase('pl-PL');
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < weatherCacheTtlMs) return res.json({ ...cached.data, cached: true });
  if (!weatherApiKey) return res.status(503).json({ error: 'weather_key_missing', message: 'Dodaj klucz WeatherAPI do ustawień serwera.' });

  try {
    const primaryQuery = location === 'Białystok' ? 'Bialystok, Poland' : location;
    const queryVariants = [...new Set([primaryQuery, simplifyLocation(primaryQuery)])];
    let response;
    let payload;
    for (const query of queryVariants) {
      const url = new URL('https://api.weatherapi.com/v1/forecast.json');
      url.searchParams.set('key', weatherApiKey); url.searchParams.set('q', query);
      url.searchParams.set('days', String(days)); url.searchParams.set('aqi', 'no');
      url.searchParams.set('alerts', 'no'); url.searchParams.set('lang', 'pl');
      response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      payload = await response.json();
      if (response.ok || payload.error?.code !== 1006) break;
    }
    if (!response.ok) {
      const quotaExceeded = payload.error?.code === 2007;
      const invalidKey = payload.error?.code === 2006 || payload.error?.code === 2008;
      const notFound = payload.error?.code === 1006;
      return res.status(notFound ? 404 : 502).json({
        error: notFound ? 'location_not_found' : (invalidKey ? 'weather_key_invalid' : 'weather_unavailable'),
        message: notFound ? 'Nie znaleziono tej miejscowości.' : (quotaExceeded ? 'Osiągnięto miesięczny limit zapytań WeatherAPI.' : (invalidKey ? 'Klucz WeatherAPI jest nieprawidłowy lub wyłączony.' : 'Nie udało się pobrać prognozy.'))
      });
    }
    const safeIcon = (value) => typeof value === 'string' && /^\/\/cdn\.weatherapi\.com\//.test(value) ? 'https:' + value : null;
    const data = {
      location: { name: payload.location.name, region: payload.location.region, country: payload.location.country },
      current: { tempC: payload.current.temp_c, feelsLikeC: payload.current.feelslike_c, condition: payload.current.condition.text, icon: safeIcon(payload.current.condition.icon), humidity: payload.current.humidity, windKph: payload.current.wind_kph },
      days: payload.forecast.forecastday.map((day) => ({ date: day.date, maxC: day.day.maxtemp_c, minC: day.day.mintemp_c, condition: day.day.condition.text, icon: safeIcon(day.day.condition.icon), chanceOfRain: day.day.daily_chance_of_rain, precipMm: day.day.totalprecip_mm, windKph: day.day.maxwind_kph })),
      updatedAt: payload.current.last_updated
    };
    weatherCache.set(cacheKey, { fetchedAt: Date.now(), data });
    return res.json({ ...data, cached: false });
  } catch {
    // Do not log upstream error messages: request URLs can contain the private API key.
    return res.status(502).json({ error: 'weather_unavailable', message: 'Prognoza jest chwilowo niedostępna.' });
  }
});

weatherLocations.clear();
['B\u0069a\u0142ystok','Warszawa','Krak\u00f3w','Gda\u0144sk','Wroc\u0142aw','Pozna\u0144','\u0141\u00f3d\u017a','Lublin','Olsztyn','Suwa\u0142ki','\u0141om\u017ca'].forEach((name) => weatherLocations.add(name));

app.get('/api/weather/search', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 2) return res.status(400).json({ error: 'query_too_short', message: 'Wpisz co najmniej 2 znaki.' });
  if (!weatherApiKey) return res.status(503).json({ error: 'weather_key_missing', message: 'Klucz WeatherAPI nie jest skonfigurowany.' });
  try {
    const searchVariants = [...new Set([query, simplifyLocation(query)])];
    let matchingPlaces = [];
    for (const searchTerm of searchVariants) {
      const url = new URL('https://api.weatherapi.com/v1/search.json');
      url.searchParams.set('key', weatherApiKey);
      url.searchParams.set('q', searchTerm);
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const payload = await response.json();
      if (!response.ok) return res.status(502).json({ error: 'weather_unavailable', message: 'Nie udało się wyszukać miejscowości.' });
      matchingPlaces = Array.isArray(payload)
        ? payload.filter((place) => String(place.country || '').toLocaleLowerCase() === 'poland')
        : [];
      if (matchingPlaces.length) break;
    }

    const localResults = [...weatherLocations]
      .filter((name) => simplifyLocation(name).includes(simplifyLocation(query)))
      .map((name) => ({ name, displayName: name, region: 'Poland', country: 'Poland', query: name + ', Poland' }));
    const typedName = query.split(',')[0].trim();
    const remoteResults = matchingPlaces.slice(0, 8).map((place) => {
      const displayName = simplifyLocation(typedName) === simplifyLocation(place.name) ? typedName : place.name;
      return {
        name: displayName,
        displayName,
        region: place.region,
        country: place.country,
        query: place.name + ', ' + (place.region || 'Poland')
      };
    });
    const results = [...localResults, ...remoteResults].filter((place, index, list) => list.findIndex((candidate) => simplifyLocation(candidate.name) === simplifyLocation(place.name)) === index).slice(0, 8);
    return res.json({ results });
  } catch { return res.status(502).json({ error: 'weather_unavailable', message: 'Wyszukiwanie jest chwilowo niedostępne.' }); }
});
app.get('/api/markets/currencies', async (req, res) => {
  const cached = marketCache.get('currencies');
  if (cached && Date.now() - cached.fetchedAt < marketCacheTtlMs) return res.json({ ...cached.data, cached: true });
  try {
    const response = await fetch('https://api.nbp.pl/api/exchangerates/tables/A?format=json', { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return res.status(502).json({ error: 'currency_unavailable', message: 'Nie udało się pobrać kursów walut.' });
    const table = (await response.json())[0];
    const wanted = new Set(['EUR', 'USD', 'GBP', 'CHF', 'CZK']);
    const data = { date: table.effectiveDate, rates: table.rates.filter((rate) => wanted.has(rate.code)).map((rate) => ({ code: rate.code, name: rate.currency, value: rate.mid })) };
    marketCache.set('currencies', { fetchedAt: Date.now(), data });
    return res.json({ ...data, cached: false });
  } catch { return res.status(502).json({ error: 'currency_unavailable', message: 'Kursy walut są chwilowo niedostępne.' }); }
});

app.get('/api/markets/crypto', async (req, res) => {
  const cached = marketCache.get('crypto');
  if (cached && Date.now() - cached.fetchedAt < marketCacheTtlMs) return res.json({ ...cached.data, cached: true });
  if (!coinMarketCapApiKey) return res.status(503).json({ error: 'crypto_key_missing', message: 'Moduł kryptowalut wymaga klucza CoinMarketCap.' });
  try {
    const url = new URL('https://pro-api.coinmarketcap.com/v1/cryptocurrency/quotes/latest');
    url.searchParams.set('symbol', 'BTC,ETH,SOL,BNB'); url.searchParams.set('convert', 'PLN');
    const response = await fetch(url, { headers: { 'X-CMC_PRO_API_KEY': coinMarketCapApiKey }, signal: AbortSignal.timeout(10000) });
    const payload = await response.json();
    if (!response.ok || !payload.data) return res.status(502).json({ error: 'crypto_unavailable', message: 'Nie udało się pobrać kursów kryptowalut.' });
    const symbols = ['BTC', 'ETH', 'SOL', 'BNB'];
    const data = { updatedAt: payload.status?.timestamp || null, rates: symbols.filter((symbol) => payload.data[symbol]).map((symbol) => ({ symbol, name: payload.data[symbol].name, value: payload.data[symbol].quote.PLN.price, change24h: payload.data[symbol].quote.PLN.percent_change_24h })) };
    marketCache.set('crypto', { fetchedAt: Date.now(), data });
    return res.json({ ...data, cached: false });
  } catch { return res.status(502).json({ error: 'crypto_unavailable', message: 'Kursy kryptowalut są chwilowo niedostępne.' }); }
});
app.get('/api/markets/metals', async (req, res) => {
  const cached = marketCache.get('metals');
  if (cached && Date.now() - cached.fetchedAt < marketCacheTtlMs) return res.json({ ...cached.data, cached: true });
  if (!metalChartsApiKey) return res.status(503).json({ error: 'metals_key_missing', message: 'Moduł metali wymaga klucza MetalCharts.' });

  try {
    const metalUrl = new URL('https://api.metalcharts.org/v1/metals/');
    metalUrl.searchParams.set('symbols', 'XAU,XAG,XPT,XCU');
    const [metalResponse, currencyResponse] = await Promise.all([
      fetch(metalUrl, { headers: { Authorization: 'Bearer ' + metalChartsApiKey }, signal: AbortSignal.timeout(10000) }),
      fetch('https://api.nbp.pl/api/exchangerates/rates/A/USD/last/1/?format=json', { signal: AbortSignal.timeout(10000) })
    ]);
    const payload = await metalResponse.json();
    const currencyPayload = await currencyResponse.json();
    if (!metalResponse.ok || !payload.data?.items || !currencyResponse.ok || !currencyPayload.rates?.[0]?.mid) {
      return res.status(502).json({ error: 'metals_unavailable', message: 'Nie udało się pobrać cen metali.' });
    }
    const usdToPln = Number(currencyPayload.rates[0].mid);
    const wanted = new Set(['XAU', 'XAG', 'XPT', 'XCU']);
    const data = {
      updatedAt: new Date().toISOString(),
      currency: 'PLN',
      usdToPln,
      rates: payload.data.items.filter((item) => wanted.has(item.symbol)).map((item) => ({
        symbol: item.symbol,
        name: item.name,
        value: Number(item.price) * usdToPln,
        unit: String(item.unit || '').replace(/\bUSD\b/gi, 'PLN'),
        change24h: item.change24h
      }))
    };
    marketCache.set('metals', { fetchedAt: Date.now(), data });
    return res.json({ ...data, cached: false });
  } catch {
    return res.status(502).json({ error: 'metals_unavailable', message: 'Ceny metali są chwilowo niedostępne.' });
  }
});

const LOTTO_GAMES = [
  { key: 'lotto', name: 'Lotto', gameType: 'Lotto' },
  { key: 'lotto-plus', name: 'Lotto Plus', gameType: 'LottoPlus' },
  { key: 'mini-lotto', name: 'Mini Lotto', gameType: 'MiniLotto' },
  { key: 'eurojackpot', name: 'Eurojackpot', gameType: 'EuroJackpot' },
  { key: 'multi-multi', name: 'Multi Multi', gameType: 'MultiMulti' }
];
const lottoApiBase = 'https://developers.lotto.pl/api/open/v1/lotteries/draw-results/last-results-per-game';
const lottoApiCacheTtlMs = 15 * 60 * 1000;
const fuelApiCacheTtlMs = 60 * 60 * 1000;

async function fetchFuelAverages() {
  if (externalDataCache.fuel && Date.now() - externalDataCache.fuelFetchedAt < fuelApiCacheTtlMs) {
    return externalDataCache.fuel;
  }

  const response = await fetch('https://benzynamapa.pl/data/stats_latest.json', {
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('BenzynaMAPA returned HTTP ' + response.status);
  const payload = await response.json();
  const averages = payload.averages || {};
  if (![averages.pb95, averages.on, averages.lpg].every((value) => Number.isFinite(Number(value)))) {
    throw new Error('BenzynaMAPA returned incomplete fuel averages');
  }

  const data = {
    asOf: String(payload.last_updated || '').slice(0, 10),
    prices: {
      pb95: Number(averages.pb95),
      ...(Number.isFinite(Number(averages.pb98)) ? { pb98: Number(averages.pb98) } : {}),
      diesel: Number(averages.on),
      lpg: Number(averages.lpg)
    },
    unit: 'PLN/l',
    source: 'BenzynaMAPA.pl + OpenStreetMap',
    sourceUrl: 'https://benzynamapa.pl'
  };
  externalDataCache.fuel = data;
  externalDataCache.fuelFetchedAt = Date.now();
  return data;
}

function normalizeLottoResult(config, payload) {
  const records = Array.isArray(payload) ? payload : (Array.isArray(payload?.items) ? payload.items : []);
  const record = records
    .filter((item) => Array.isArray(item.results) && item.results.length)
    .sort((a, b) => new Date(b.drawDate) - new Date(a.drawDate))[0];
  const result = record?.results?.find((item) => Array.isArray(item.resultsJson) && item.resultsJson.length);
  if (!record || !result) return null;

  const specialNumbers = Array.isArray(result.specialResults) ? result.specialResults : [];
  return {
    key: config.key,
    name: config.name,
    drawDate: String(record.drawDate || result.drawDate || '').slice(0, 10),
    drawNumber: record.drawSystemId ?? result.drawSystemId ?? '',
    numbers: result.resultsJson,
    ...(config.key === 'eurojackpot' && specialNumbers.length ? { extraNumbers: specialNumbers } : {}),
    ...(config.key === 'multi-multi' && specialNumbers.length ? { plusNumber: specialNumbers[0] } : {}),
    sourceUrl: 'https://www.lotto.pl/wyniki'
  };
}

async function fetchLottoGames(manualLotto = {}) {
  const fallbackGames = Array.isArray(manualLotto.games) ? manualLotto.games : [];
  if (!lottoApiKey) return fallbackGames;
  if (externalDataCache.lotto && Date.now() - externalDataCache.lottoFetchedAt < lottoApiCacheTtlMs) {
    return externalDataCache.lotto;
  }

  const fallbackByKey = new Map(fallbackGames.map((game) => [game.key, game]));
  const games = await Promise.all(LOTTO_GAMES.map(async (config) => {
    try {
      const url = new URL(lottoApiBase);
      url.searchParams.set('gameType', config.gameType);
      const response = await fetch(url, {
        headers: { accept: 'application/json', secret: lottoApiKey },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('LOTTO OpenAPI returned HTTP ' + response.status);
      const game = normalizeLottoResult(config, await response.json());
      return game || fallbackByKey.get(config.key) || { ...config, numbers: [] };
    } catch (error) {
      console.warn('LOTTO OpenAPI unavailable for ' + config.gameType + ': ' + error.message);
      return fallbackByKey.get(config.key) || { ...config, numbers: [] };
    }
  }));

  externalDataCache.lotto = games;
  externalDataCache.lottoFetchedAt = Date.now();
  return games;
}

app.get('/api/manual-info', async (req, res) => {
  try {
    const data = JSON.parse(readFileSync(new URL('./data/manual-info.json', import.meta.url), 'utf8'));
    const [fuelResult, lottoGames] = await Promise.all([
      fetchFuelAverages().catch((error) => {
        console.warn('BenzynaMAPA unavailable: ' + error.message);
        return data.fuel || {};
      }),
      fetchLottoGames(data.lotto || {})
    ]);
    return res.json({
      ...data,
      fuel: fuelResult,
      lotto: { ...data.lotto, games: lottoGames }
    });
  } catch {
    return res.status(503).json({ error: 'manual_info_unavailable', message: 'Dane LOTTO i paliw są chwilowo niedostępne.' });
  }
});
app.use(express.static('public'));

app.get('/api/news', (req, res) => {
  const requestedLimit = Number.parseInt(req.query.limit || '8', 10);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 20) : 8;
  const requestedCategory = String(req.query.category || 'all');
  const category = ['all', 'bialystok', 'podlasie', 'polska', 'swiat', 'sport', 'technologia', 'nauka', 'kultura', 'zdrowie'].includes(requestedCategory)
    ? requestedCategory
    : 'all';
  const categoryArticles = category === 'all'
    ? newsCache.articles
    : newsCache.articles.filter((article) => article.region === category || article.category === category);
  const latest = categoryArticles.slice().sort((a, b) => {
    if (category === 'sport') {
      const priorityDiff = sportsPriority(b) - sportsPriority(a);
      if (priorityDiff) return priorityDiff;
    }
    return new Date(b.publishedAt) - new Date(a.publishedAt);
  });

  res.json({
    articles: topStories(categoryArticles, limit, category),
    sources: [...new Map(newsCache.articles.map((article) => [article.sourceFilterId || article.sourceId, { id: article.sourceFilterId || article.sourceId, name: article.sourceFilterName || article.source }])).values()].sort((a, b) => a.name.localeCompare(b.name, 'pl')),
    latest: latest.slice(0, 100),
    fetchedAt: newsCache.fetchedAt,
    failedSources: newsCache.failedSources
  });
});

async function start() {
  await refreshNews();
  setInterval(refreshNews, refreshIntervalMs);

  app.listen(port, () => {
    console.log('News aggregator running at http://localhost:' + port);
    console.log('Automatic RSS refresh interval: 1 hour');
  });
}

start();
