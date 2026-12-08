import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT =
  process.env.NODE_ENV === 'production' ? Number(process.env.PORT) || 3000 : 3000;

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

let cachedGenAIClient: GoogleGenAI | null = null;
const modelCooldownUntil = new Map<string, number>();

function getGenAIClient(): GoogleGenAI {
  if (cachedGenAIClient) return cachedGenAIClient;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn('GEMINI_API_KEY is not set in environment variables');
  }
  cachedGenAIClient = new GoogleGenAI({
    apiKey: apiKey || '',
    httpOptions: {
      timeout: 90000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedGenAIClient;
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

interface IncomingChatMessage {
  role: 'user' | 'assistant';
  text: string;
  imageDataUrl?: string;
}

interface GroundedSource {
  title: string;
  uri: string;
}

interface WebSearchHit {
  title: string;
  uri: string;
  snippet: string;
  excerpt?: string;
}

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function unwrapCdata(input: string): string {
  return input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
}

function stripHtmlTags(html: string): string {
  return decodeHtmlEntities(
    unwrapCdata(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]'
    ) {
      return false;
    }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const [a, b] = host.split('.').map(Number);
      if (
        a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchWebpageText(
  rawUrl: string,
  maxChars = 3200,
  timeoutMs = 1800
): Promise<{ title: string; uri: string; content: string } | null> {
  if (!isSafePublicUrl(rawUrl)) return null;
  try {
    const res = await fetch(rawUrl, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/') && !contentType.includes('html') && !contentType.includes('json')) {
      return null;
    }
    const rawBody = await res.text();
    const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]).slice(0, 140) : new URL(rawUrl).hostname;
    const cleaned = rawBody
      .replace(/<(nav|footer|aside|header)[\s\S]*?<\/\1>/gi, ' ')
      .trim();
    const text = stripHtmlTags(cleaned).slice(0, maxChars);
    if (!text || text.length < 40) return null;
    return { title, uri: res.url || rawUrl, content: text };
  } catch {
    return null;
  }
}

function decodeBingWebHref(rawHref: string): string {
  const unescaped = decodeHtmlEntities(rawHref);
  try {
    const parsed = new URL(unescaped);
    const u = parsed.searchParams.get('u');
    if (u && u.startsWith('a1')) {
      const decoded = Buffer.from(u.slice(2), 'base64url').toString('utf8');
      if (isSafePublicUrl(decoded)) return decoded;
    }
    const directUrl = parsed.searchParams.get('url');
    if (directUrl && isSafePublicUrl(directUrl)) return directUrl;
    if (isSafePublicUrl(unescaped) && !parsed.hostname.endsWith('bing.com')) {
      return unescaped;
    }
  } catch {
    // Ignore malformed url
  }
  return '';
}

async function searchWikipediaFallback(query: string): Promise<WebSearchHit[]> {
  try {
    const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=3&format=json&origin=*`;
    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': 'AstraStudio/1.0' },
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) return [];
    const json: any = await res.json();
    const items = json?.query?.search;
    if (!Array.isArray(items)) return [];
    return items.map((item: any) => {
      const title = String(item.title || '');
      const slug = encodeURIComponent(title.replace(/ /g, '_'));
      return {
        title: `${title} - Wikipedia`,
        uri: `https://en.wikipedia.org/wiki/${slug}`,
        snippet: stripHtmlTags(String(item.snippet || '')),
      };
    });
  } catch {
    return [];
  }
}

const SEARCH_STOP_WORDS = new Set([
  'what', 'whats', "what's", 'who', 'whos', "who's", 'where', 'when', 'why', 'how',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did', 'done',
  'can', 'could', 'would', 'should', 'will', 'may', 'might', 'must',
  'tell', 'me', 'about', 'explain', 'give', 'show', 'find', 'search', 'research', 'look', 'up',
  'know', 'want', 'need', 'asking', 'ask', 'mean', 'means', 'happened', 'happening', 'going',
  'in', 'the', 'a', 'an', 'of', 'on', 'for', 'to', 'with', 'at', 'by', 'from', 'into',
  'and', 'or', 'but', 'if', 'then', 'that', 'this', 'these', 'those', 'it', 'its', "it's",
  'they', 'them', 'their', 'he', 'she', 'his', 'her', 'we', 'our', 'i', 'im', "i'm",
  'please', 'pls', 'plz', 'like', 'stuff', 'actually', 'really', 'just', 'literally', 'honestly', 'totally',
  'u', 'you', 'your', 'there', 'any', 'some', 'everything', 'anything', 'something',
  // Greetings, slang, profanity, casual filler (never search-worthy on their own)
  'hey', 'hi', 'hello', 'yo', 'sup', 'wassup', 'bro', 'bruh', 'dude', 'man', 'fam', 'mate',
  'omg', 'wtf', 'af', 'idk', 'idc', 'ik', 'ikr', 'ngl', 'tbh', 'fr', 'rn', 'smh',
  'lol', 'lmao', 'lmfao', 'haha', 'hahaha', 'yeah', 'yea', 'yep', 'nah', 'nope',
  'ok', 'okay', 'sure', 'right', 'huh', 'thanks', 'thank', 'thx', 'ty', 'bye', 'goodbye',
  'shi', 'shit', 'fuck', 'fucking', 'crap', 'damn', 'hell', 'mention', 'mentioned', 'say', 'said', 'talk', 'talking',
]);

const GENERIC_QUERY_MODIFIERS = new Set([
  'latest', 'news', 'update', 'updates', 'new', 'recent', 'recently', 'today',
  'info', 'information', 'details', 'meaning', 'guide', 'explained',
  '2024', '2025', '2026', '2027',
]);

function toSearchKeywords(raw: string): string {
  const withoutUrls = raw.replace(/https?:\/\/[^\s]+/gi, ' ').trim();
  const tokens = withoutUrls
    .replace(/[?!.,:;"()]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter((w) => w.length > 0 && !SEARCH_STOP_WORDS.has(w.toLowerCase()));
  return tokens.join(' ').slice(0, 140).trim();
}

function getCoreTopicTerms(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(
      (t) =>
        t.length >= 3 &&
        !SEARCH_STOP_WORDS.has(t) &&
        !GENERIC_QUERY_MODIFIERS.has(t)
    );
}

function buildContextualSearchQuery(
  recentMessages: IncomingChatMessage[],
  latestUserText: string
): string {
  const baseKeywords = toSearchKeywords(latestUserText);
  const words = latestUserText.trim().split(/\s+/).filter(Boolean);
  const looksLikeFollowUp =
    recentMessages.length > 1 &&
    (words.length <= 8 ||
      /\b(it|its|that|this|they|them|their|those|these|the game|the update|the patch|the event|the movie|the show|more|when does|how often|what else)\b/i.test(
        latestUserText
      ));

  if (!looksLikeFollowUp) {
    return baseKeywords || latestUserText.trim();
  }

  // Find the most recent prior user message that has clear subject keywords
  const priorUserMessages = recentMessages
    .slice(0, -1)
    .filter((m) => m.role === 'user' && m.text.trim().length > 0)
    .reverse();

  for (const prev of priorUserMessages) {
    const prevKeywords = toSearchKeywords(prev.text);
    const prevCore = getCoreTopicTerms(prevKeywords);
    if (prevCore.length === 0) continue;

    const currentLower = baseKeywords.toLowerCase();
    const missingContextTokens = prevKeywords
      .split(/\s+/)
      .filter((tok) => tok.length >= 2 && !currentLower.includes(tok.toLowerCase()))
      .slice(0, 5);

    if (missingContextTokens.length > 0) {
      return `${missingContextTokens.join(' ')} ${baseKeywords}`.trim().slice(0, 150);
    }
  }

  return baseKeywords || latestUserText.trim();
}

function isLowQualityPromoOrHomepage(
  uri: string,
  title: string,
  allowDictionary = false
): boolean {
  const u = uri.toLowerCase();
  const t = title.toLowerCase();
  if (
    u.includes('microsoft.com/en-us/microsoft-365') ||
    u.includes('bing.com/news/search') ||
    t.includes('create and edit documents for free')
  ) {
    return true;
  }
  if (
    !allowDictionary &&
    /(dictionary\.com|merriam-webster\.com|cambridge\.org\/dictionary|vocabulary\.com|collinsdictionary\.com|oxfordlearnersdictionaries\.com|thesaurus\.com|thefreedictionary\.com|britannica\.com\/dictionary)/i.test(
      u
    )
  ) {
    return true;
  }
  return false;
}

async function searchBingWeb(query: string): Promise<WebSearchHit[]> {
  const results: WebSearchHit[] = [];
  try {
    const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(900),
    });
    if (!res.ok) return results;

    const html = await res.text();
    const blocks = html.split(/<li class="b_algo"/i).slice(1);
    for (const block of blocks) {
      const h2Match = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
      const hrefMatch = h2Match?.[1]?.match(/href="([^"]+)"/i);
      if (!h2Match || !hrefMatch) continue;

      const resolvedUri = decodeBingWebHref(hrefMatch[1]);
      if (!resolvedUri) continue;

      const title = stripHtmlTags(h2Match[1]);
      if (isLowQualityPromoOrHomepage(resolvedUri, title)) continue;

      const pMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      const snippet = pMatch ? stripHtmlTags(pMatch[1]) : '';

      results.push({ title: title || resolvedUri, uri: resolvedUri, snippet });
      if (results.length >= 6) break;
    }
  } catch (err) {
    console.warn('BingWeb search error:', err);
  }
  return results;
}

async function searchBingNewsRss(query: string): Promise<WebSearchHit[]> {
  const results: WebSearchHit[] = [];
  try {
    const rssUrl = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss`;
    const res = await fetch(rssUrl, {
      headers: { 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(850),
    });
    if (!res.ok) return results;

    const xml = await res.text();
    const items = xml.split(/<item>/i).slice(1);
    for (const item of items) {
      const titleMatch = item.match(/<title>([\s\S]*?)<\/title>/i);
      const linkMatch = item.match(/<link>([\s\S]*?)<\/link>/i);
      const pubDateMatch = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const descMatch = item.match(/<description>([\s\S]*?)<\/description>/i);

      const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
      const rawUri = linkMatch ? decodeHtmlEntities(unwrapCdata(linkMatch[1]).trim()) : '';
      const uri = decodeBingWebHref(rawUri) || rawUri;
      const pubDate = pubDateMatch ? stripHtmlTags(pubDateMatch[1]) : '';
      const desc = descMatch ? stripHtmlTags(descMatch[1]) : '';

      if (!title || !uri || !isSafePublicUrl(uri) || isLowQualityPromoOrHomepage(uri, title)) {
        continue;
      }
      results.push({
        title,
        uri,
        snippet: [pubDate ? `Published ${pubDate}.` : '', desc].filter(Boolean).join(' ').slice(0, 320),
      });
      if (results.length >= 5) break;
    }
  } catch (err) {
    console.warn('BingNews RSS search error:', err);
  }
  return results;
}

async function searchGoogleNewsRss(query: string): Promise<WebSearchHit[]> {
  const results: WebSearchHit[] = [];
  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(
      query
    )}&hl=en-US&gl=US&ceid=US:en`;
    const res = await fetch(rssUrl, {
      headers: { 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(900),
    });
    if (!res.ok) return results;

    const xml = await res.text();
    const items = xml.split(/<item>/i).slice(1);
    for (const item of items) {
      const titleMatch = item.match(/<title>([\s\S]*?)<\/title>/i);
      const linkMatch = item.match(/<link>([\s\S]*?)<\/link>/i);
      const pubDateMatch = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const descMatch = item.match(/<description>([\s\S]*?)<\/description>/i);
      const sourceMatch = item.match(/<source[^>]*>([\s\S]*?)<\/source>/i);

      const rawTitle = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
      const sourceName = sourceMatch ? stripHtmlTags(sourceMatch[1]) : '';
      const title =
        sourceName && !rawTitle.toLowerCase().includes(sourceName.toLowerCase())
          ? `${rawTitle} - ${sourceName}`
          : rawTitle;
      const uri = linkMatch ? decodeHtmlEntities(unwrapCdata(linkMatch[1]).trim()) : '';
      const pubDate = pubDateMatch ? stripHtmlTags(pubDateMatch[1]) : '';
      const desc = descMatch ? stripHtmlTags(descMatch[1]) : '';

      if (!title || !uri || !isSafePublicUrl(uri)) continue;
      results.push({
        title,
        uri,
        snippet: [pubDate ? `Published ${pubDate}.` : '', desc].filter(Boolean).join(' ').slice(0, 320),
      });
      if (results.length >= 5) break;
    }
  } catch (err) {
    console.warn('GoogleNews RSS search error:', err);
  }
  return results;
}

function scoreSearchHit(hit: WebSearchHit, coreTerms: string[], fullQueryLower: string): {
  score: number;
  matchedTerms: number;
} {
  const titleLower = hit.title.toLowerCase();
  const bodyLower = `${hit.title} ${hit.snippet} ${hit.uri}`.toLowerCase();

  if (coreTerms.length === 0) {
    return { score: hit.snippet.length > 20 ? 2 : 1, matchedTerms: 1 };
  }

  let matchedTerms = 0;
  let score = 0;

  for (const term of coreTerms) {
    const inTitle = titleLower.includes(term);
    const inBody = bodyLower.includes(term);
    if (inBody) {
      matchedTerms += 1;
      score += inTitle ? 3 : 1;
    }
  }

  // Bonus for matching multi-word phrases directly
  if (coreTerms.length >= 2) {
    const twoWordPhrase = `${coreTerms[0]} ${coreTerms[1]}`;
    if (titleLower.includes(twoWordPhrase)) score += 4;
    else if (bodyLower.includes(twoWordPhrase)) score += 2;
  }
  if (fullQueryLower.length >= 6 && bodyLower.includes(fullQueryLower)) {
    score += 3;
  }

  // Slight preference for direct readable URLs over redirect shells
  if (!hit.uri.includes('news.google.com/rss/')) {
    score += 0.5;
  }

  return { score, matchedTerms };
}

async function performWebSearch(rawQuery: string): Promise<WebSearchHit[]> {
  const query = toSearchKeywords(rawQuery);
  const coreTerms = getCoreTopicTerms(query);
  if (!query || coreTerms.length === 0) {
    return [];
  }
  const fullQueryLower = query.toLowerCase();

  const [webHits, bingNewsHits, googleNewsHits] = await Promise.all([
    searchBingWeb(query),
    searchBingNewsRss(query),
    searchGoogleNewsRss(query),
  ]);

  const allowDictionary = /\b(define|definition|meaning of|what does .+ mean)\b/i.test(rawQuery);

  const deduped: WebSearchHit[] = [];
  const seenUris = new Set<string>();
  const seenTitles = new Set<string>();

  for (const hit of [...webHits, ...bingNewsHits, ...googleNewsHits]) {
    if (isLowQualityPromoOrHomepage(hit.uri, hit.title, allowDictionary)) continue;
    const normUri = hit.uri.replace(/#.*$/, '');
    const normTitle = hit.title.toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
    if (seenUris.has(normUri) || seenTitles.has(normTitle)) continue;
    seenUris.add(normUri);
    seenTitles.add(normTitle);
    deduped.push(hit);
  }

  const scored = deduped
    .map((hit) => ({ hit, ...scoreSearchHit(hit, coreTerms, fullQueryLower) }))
    .filter((entry) => entry.matchedTerms > 0 || coreTerms.length === 0);

  const minStrongMatches = coreTerms.length >= 3 ? 2 : 1;
  const strongHits = scored.filter((e) => e.matchedTerms >= minStrongMatches);
  const chosen = (strongHits.length >= 2 ? strongHits : scored)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((e) => e.hit);

  if (chosen.length < 2) {
    const wikiHits = await searchWikipediaFallback(query);
    for (const wh of wikiHits) {
      if (!seenUris.has(wh.uri)) {
        const wikiScore = scoreSearchHit(wh, coreTerms, fullQueryLower);
        if (wikiScore.matchedTerms > 0 || chosen.length === 0) {
          seenUris.add(wh.uri);
          chosen.push(wh);
        }
      }
      if (chosen.length >= 6) break;
    }
  }

  // Only deep-read 1 direct URL (capped at 400ms) when top snippets are completely empty
  const decentSnippetCount = chosen.slice(0, 4).filter((h) => h.snippet.length >= 60).length;
  if (decentSnippetCount === 0 && chosen.length > 0) {
    const topReadable = chosen
      .filter(
        (h) =>
          !h.uri.includes('wikipedia.org') &&
          !h.uri.includes('news.google.com/rss/') &&
          !h.uri.includes('msn.com/')
      )
      .slice(0, 1);

    if (topReadable.length > 0) {
      const page = await fetchWebpageText(topReadable[0].uri, 800, 400);
      if (page?.content) {
        topReadable[0].excerpt = page.content;
      }
    }
  }

  return chosen;
}

function shouldSearchWeb(
  recentMessages: IncomingChatMessage[],
  text: string,
  hasImage: boolean
): boolean {
  const raw = text.trim();
  const clean = raw.toLowerCase();

  if (!clean) return false;
  if (hasImage && raw.length < 180) return false;

  // 1. Explicit URLs always warrant fetching
  if (/https?:\/\/[^\s]+/i.test(clean)) return true;

  // 2. Never search on pure greetings, well-being small talk, identity, jokes, or casual reactions/banter
  const casualOrGreetingPattern =
    /^(?:(?:hi+|hey+|hello+|yo+|sup|wassup|good (?:morning|afternoon|evening|night)|bro|bruh|dude|man)(?:\s+(?:there|bro|man|dude))?[\s,!.]*)*(?:hi+|hey+|hello+|yo+|sup|wassup|what'?s up|what'?s good|how are you(?: doing)?(?: today)?|how r u|how's it going|how's your day(?: going)?|how have you been|good (?:morning|afternoon|evening|night)|thanks|thank you|thx|ty|ok|okay|k|cool|nice|great|awesome|lol|lmao|haha+|bye|goodbye|see ya|who are you|what model are you|what ai are you|who made you|who created you|tell me a joke|say something funny|are you there|are you real|test|testing)[\s!?.]*$/i;
  if (casualOrGreetingPattern.test(clean)) return false;

  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const conversationalReactionPattern =
    /^(?:oh\s+|wait\s+|yeah\s+|yea\s+|yep\s+|nah\s+|honestly\s+|bro\s+|fr\s+|tbh\s+|ngl\s+)*(?:it'?s|that'?s|this is|they'?re|he'?s|she'?s|pretty|really|so|super|kinda|kind of|actually)?\s*(?:nice|good|cool|great|awesome|amazing|fire|sick|mid|bad|trash|crazy|wild|funny|true|fair|valid|solid|worth it|peak|fun|boring|weird|annoying|helpful|useful|interesting)(?:\s*(?:right|isn't it|ain't it|huh|no|tho|though|tbh|ngl|fr|lol|haha|lmao|ikr|bro))?[\s!?.]*$/i;
  const shortOpinionPrompt =
    wordCount <= 9 &&
    /(?:^|\s)(?:right|isn't it|aren't they|don't you think|what do you think|you think|agree|huh|no\?|fr|worth it|is it good|is it nice|was it good|looks good|sounds good)[\s!?.]*$/i.test(
      clean
    );
  const shortBanter =
    /^(?:yeah|yea|yep|nah|nope|maybe|probably|definitely|totally|exactly|same|agreed|true|facts|for real|fr|ikr|bet|makes sense|got it|i see|oh nice|oh cool|oh really|really|seriously|no way|wait what|why|how come|tell me more|go on|and then|nothing|nothing much|not much|all good|chill|relax|stop|mb|my bad)[\s!?.]*$/i;
  if (
    conversationalReactionPattern.test(clean) ||
    shortOpinionPrompt ||
    shortBanter.test(clean)
  ) {
    return false;
  }

  // 3. Never search on negated/meta complaints about searching ("don't research what I say")
  if (
    /\b(don'?t|do not|stop|why (?:did|are) you|never|no|without)\s+(?:\w+\s+){0,3}(search|research|google|look up|looking up)\b/i.test(
      clean
    )
  ) {
    return false;
  }

  // 4. Pure math expressions
  if (
    /^[\d\s+\-*/^().=%?]+$/.test(clean) ||
    /^(calculate|solve|what is)\s+[\d\s+\-*/^().=%?]+$/i.test(clean)
  ) {
    return false;
  }

  // 5. Pure coding / debugging / syntax / refactoring prompts
  if (
    raw.includes('```') ||
    /^(fix|debug|refactor|optimize|explain|convert|write)\s+(this|the|a|an|my)\s+(code|function|script|component|query|regex|sql|html|css|typescript|javascript|python|java|c\+\+|rust|go)\b/i.test(
      clean
    ) ||
    /\b(const |let |function |import |export |console\.log|def |class |traceback|syntaxerror|typeerror|referenceerror)\b/i.test(
      raw
    )
  ) {
    return false;
  }

  // 6. Creative writing, rewriting, translation, or summarizing user-provided text
  if (
    /^(write|compose|draft|create|rewrite|rephrase|paraphrase|summarize|translate)\s+(me\s+)?(a|an|the|this)\b/i.test(
      clean
    ) ||
    /^translate\b/i.test(clean)
  ) {
    return false;
  }

  // 7. Only search when there are genuine non-filler subject keywords OR an informational follow-up to an active topic
  const keywords = toSearchKeywords(raw);
  const coreTerms = getCoreTopicTerms(keywords);

  const explicitSearchRequest = /\b(search|google|look up|research|find out|check online)\b/i.test(
    clean
  );
  if (explicitSearchRequest && coreTerms.length > 0) return true;

  const liveOrExternalCues =
    /\b(update|updates|patch|patch notes|news|latest|newest|recent|recently|yesterday|this week|this month|this year|2025|2026|2027|price|cost|worth|stock|weather|score|standings|release|released|release date|dropped|drop|season|chapter|meta|nerf|buff|leak|leaks|rumor|admin abuse|codes|token|shop|event|schedule|who won|what happened|currently|right now)\b/i;
  if (liveOrExternalCues.test(clean) && coreTerms.length > 0) return true;

  // Skip web search on general technical/educational/conceptual prompts unless live cues matched above
  const conceptualOrTechnicalCue =
    /\b(algorithm|algorithms|architecture|api|apis|backend|frontend|database|databases|sql|nosql|cache|caching|hashing|microservices|kubernetes|docker|react|typescript|javascript|python|rust|css|html|http|https|tcp|udp|dns|oauth|jwt|encryption|quantum|physics|chemistry|biology|calculus|algebra|history|philosophy|psychology|economics|grammar|recipe|workout|difference between|compare|pros and cons|machine learning|deep learning|neural network|black hole|black holes|relativity|evolution|photosynthesis|mitochondria|gravity|data structure|operating system|compiler|linux|git|recursion|sorting|cap theorem)\b/i;
  if (conceptualOrTechnicalCue.test(clean)) return false;

  // Factual / entity lookup questions ("what about X", "who is X", "when does X")
  const infoQuestionCue =
    /\b(what about|what is|what are|what'?s|who is|who are|where is|when is|when does|when did|how often|how do you get|how to get|tell me about|what does)\b/i;
  const genericConversationalNouns = new Set([
    'day', 'week', 'name', 'thing', 'things', 'stuff', 'something', 'anything',
    'everything', 'nothing', 'problem', 'issue', 'matter', 'wrong', 'deal',
    'question', 'help', 'chat', 'talk', 'word', 'words', 'life', 'world',
  ]);
  const specificTerms = coreTerms.filter((t) => !genericConversationalNouns.has(t));

  if (infoQuestionCue.test(clean) && specificTerms.length >= 2) {
    return true;
  }

  // Informational follow-up referring to an earlier searchable topic ("When does it usually happen?")
  const infoFollowUpCue =
    /^(?:when|where|who|which|how much|how many|how often|how do|what did|what does|what else)\b/i;
  if (recentMessages.length > 1 && infoFollowUpCue.test(clean)) {
    const priorHasTopic = recentMessages
      .slice(0, -1)
      .some((m) => m.role === 'user' && getCoreTopicTerms(toSearchKeywords(m.text)).length >= 2);
    if (priorHasTopic) return true;
  }

  // Direct niche/proper-noun queries (e.g. "Steal a Brainrot admin abuse", "Grow a Garden Roblox")
  const hasCapitalizedEntity = /\b[A-Z][a-zA-Z0-9]{2,}\b/.test(
    raw.replace(/^(?:I|Hey|Hi|Yo|Hello|Bro|What|Who|When|Where|Why|How)\b/, '')
  );
  if (hasCapitalizedEntity && specificTerms.length >= 2 && wordCount <= 12) {
    return true;
  }

  return false;
}

app.post('/api/chat', async (req, res) => {
  const wantsStream = Boolean(req.body?.stream);
  let sseStarted = false;
  let clientClosed = false;
  const activeControllers = new Set<AbortController>();

  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      for (const ctrl of activeControllers) {
        ctrl.abort(new Error('Client disconnected'));
      }
    }
  });

  const sendSseEvent = (payload: Record<string, any>) => {
    if (!clientClosed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    const {
      messages,
      modelName = 'ChatGPT 6 Astra',
      provider = 'openai',
      personaHint = '',
      effort: rawEffort = 'medium',
    } = req.body as {
      messages?: IncomingChatMessage[];
      modelId?: string;
      modelName?: string;
      provider?: string;
      personaHint?: string;
      effort?: string;
      stream?: boolean;
    };

    type EffortLevel = 'low' | 'medium' | 'high' | 'extra_high' | 'max';
    const validEfforts: EffortLevel[] = ['low', 'medium', 'high', 'extra_high', 'max'];
    const effort: EffortLevel = validEfforts.includes(rawEffort as EffortLevel)
      ? (rawEffort as EffortLevel)
      : 'medium';

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a message to begin.',
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        success: false,
        error: 'Server AI API key is not configured.',
      });
    }

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      sseStarted = true;
    }

    const providerOrgMap: Record<string, string> = {
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      google: 'Google',
      xai: 'xAI',
      deepseek: 'DeepSeek',
    };
    const orgName = providerOrgMap[provider] || 'OpenAI';
    const currentDate = new Date().toISOString().slice(0, 10);

    const effortGuidanceMap: Record<EffortLevel, string> = {
      low: 'Reasoning effort: Low — keep replies brisk, concise, and straight to the point.',
      medium: 'Reasoning effort: Medium — balance fast turnaround with clear, helpful detail.',
      high: 'Reasoning effort: High — think carefully, check edge cases, and give a thorough answer when the topic warrants depth.',
      extra_high:
        'Reasoning effort: Extra High — perform deep multi-step analysis, verify edge cases, and explain complex topics thoroughly while still keeping casual banter natural.',
      max: 'Reasoning effort: Max — apply maximum analytical rigor, verify assumptions carefully, and provide deeply reasoned, comprehensive answers on substantive questions while keeping casual banter natural.',
    };

    const systemInstruction = `Persona: ${modelName} (${orgName}).${personaHint ? ` Style: ${personaHint}` : ''} Date: ${currentDate}.
${effortGuidanceMap[effort]}
Rules:
- Talk like a real, smart, chill person—not a stiff corporate bot. Match the user's vibe and length; respond naturally to casual reactions ("it's nice right?", "pretty cool huh?") without dictionary definitions or forced headings/bullets. Use headings/lists/code blocks only for genuinely complex or technical replies.
- Answer fast and directly. Never say "I'm researching", "Let me search", "According to my search", or mention fetching web context.
- If reference facts appear below, rely on them over older memory without inventing unconfirmed dates/numbers.
- Never volunteer your model name ("${modelName}") or creator ("${orgName}") unless explicitly asked; when asked, never break character. Match the user's language.`;

    const recentMessages = messages.slice(-10);
    const latestUserMessage = [...recentMessages].reverse().find((m) => m.role === 'user');
    const latestUserText = String(latestUserMessage?.text || '');
    const runWebSearch = Boolean(
      latestUserMessage &&
        shouldSearchWeb(recentMessages, latestUserText, Boolean(latestUserMessage.imageDataUrl))
    );

    const sourcesMap = new Map<string, GroundedSource>();
    const searchQueries: string[] = [];
    let referenceContextBlock = '';

    if (runWebSearch) {
      const explicitUrls = latestUserText.match(/https?:\/\/[^\s)]+/gi) || [];
      const searchQuery = buildContextualSearchQuery(recentMessages, latestUserText);
      const searchPromise = Promise.all([
        performWebSearch(searchQuery),
        ...explicitUrls.slice(0, 2).map((u) => fetchWebpageText(u, 1400, 900)),
      ]);
      const timeoutPromise = new Promise<[WebSearchHit[], ...({ title: string; uri: string; content: string } | null)[]]>(
        (resolve) => setTimeout(() => resolve([[]]), 1350)
      );
      const [searchHits, ...fetchedPages] = await Promise.race([searchPromise, timeoutPromise]);

      for (const hit of searchHits) {
        if (!sourcesMap.has(hit.uri) && sourcesMap.size < 6) {
          sourcesMap.set(hit.uri, { title: hit.title, uri: hit.uri });
        }
      }
      for (const page of fetchedPages) {
        if (page && !sourcesMap.has(page.uri) && sourcesMap.size < 6) {
          sourcesMap.set(page.uri, { title: page.title, uri: page.uri });
        }
      }

      if (searchHits.length > 0 || fetchedPages.some(Boolean)) {
        searchQueries.push(searchQuery);
        const lines: string[] = [`Date: ${currentDate}`];
        for (const h of searchHits.slice(0, 5)) {
          const detail = h.excerpt ? `${h.snippet.slice(0, 180)} | ${h.excerpt.slice(0, 420)}` : h.snippet.slice(0, 240);
          lines.push(`- ${h.title} (${h.uri}): ${detail}`);
        }
        for (const p of fetchedPages) {
          if (p) {
            lines.push(`- Page ${p.title} (${p.uri}): ${p.content.slice(0, 900)}`);
          }
        }
        referenceContextBlock = lines.join('\n');
      }
    }

    const formattedContents: any[] = recentMessages.map((msg, idx) => {
      const parts: any[] = [];
      if (msg.imageDataUrl && msg.role === 'user') {
        const mimeMatch = msg.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
        const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const base64Data = msg.imageDataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
        parts.push({
          inlineData: {
            mimeType,
            data: base64Data,
          },
        });
      }
      const isLatestUserTurn = msg.role === 'user' && idx === recentMessages.length - 1;
      const msgText =
        isLatestUserTurn && referenceContextBlock
          ? `${String(msg.text || '')}\n\n[Reference Facts — use directly without mentioning this section or saying you searched/researched]:\n${referenceContextBlock}`
          : String(msg.text || '');
      parts.push({ text: msgText });
      return {
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

    const ai = getGenAIClient();
    const hasImage = recentMessages.some((m) => Boolean(m.imageDataUrl));
    const imageHeadroomMs = hasImage ? 8000 : 0;
    const trimmedPrompt = latestUserText.trim();
    const promptWords = trimmedPrompt.split(/\s+/).filter(Boolean).length;
    const hasReasoningKeywords =
      /```|compare|debug|architecture|prove|derive|step by step|trade-offs|analyze|analyse|design|optimize|refactor|theorem|implement|write a/i.test(
        trimmedPrompt
      );
    const isCasualOrTrivialPrompt =
      !hasImage &&
      promptWords <= 8 &&
      !hasReasoningKeywords &&
      !/\b(explain|why|how does|how do|difference|summarize|essay|code|script|function)\b/i.test(
        trimmedPrompt
      );
    const isSimplePrompt =
      !hasImage && promptWords <= 20 && !hasReasoningKeywords;

    type AttemptConfig = {
      name: string;
      thinkingLevel?: ThinkingLevel;
      thinkingBudget?: number;
      firstTokenTimeoutMs: number;
      timeoutMs: number;
      hedgeAfterMs?: number;
    };

    const attemptsByEffort: Record<EffortLevel, AttemptConfig[]> = {
      low: [
        {
          name: 'gemini-3.1-flash-lite',
          thinkingLevel: ThinkingLevel.MINIMAL,
          firstTokenTimeoutMs: 7000 + imageHeadroomMs,
          timeoutMs: 28000 + imageHeadroomMs,
          hedgeAfterMs: hasImage ? undefined : 1800,
        },
        {
          name: 'gemini-4-hydrogen',
          thinkingLevel: ThinkingLevel.LOW,
          firstTokenTimeoutMs: 12000 + imageHeadroomMs,
          timeoutMs: 32000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash-lite',
          thinkingBudget: 0,
          firstTokenTimeoutMs: 9000 + imageHeadroomMs,
          timeoutMs: 30000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash',
          thinkingBudget: 0,
          firstTokenTimeoutMs: 14000 + imageHeadroomMs,
          timeoutMs: 35000 + imageHeadroomMs,
        },
      ],
      medium: [
        {
          name: 'gemini-3.1-flash-lite',
          thinkingLevel: isSimplePrompt ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
          firstTokenTimeoutMs: (isSimplePrompt ? 8500 : 11000) + imageHeadroomMs,
          timeoutMs: 40000 + imageHeadroomMs,
          hedgeAfterMs: hasImage ? undefined : isSimplePrompt ? 2200 : 3200,
        },
        {
          name: 'gemini-4-hydrogen',
          thinkingLevel: ThinkingLevel.LOW,
          firstTokenTimeoutMs: 14000 + imageHeadroomMs,
          timeoutMs: 42000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash-lite',
          thinkingBudget: isSimplePrompt ? 0 : 512,
          firstTokenTimeoutMs: 11000 + imageHeadroomMs,
          timeoutMs: 40000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash',
          thinkingBudget: isSimplePrompt ? 0 : 1024,
          firstTokenTimeoutMs: 16000 + imageHeadroomMs,
          timeoutMs: 45000 + imageHeadroomMs,
        },
      ],
      high: [
        {
          name: 'gemini-3.1-flash-lite',
          thinkingLevel: isCasualOrTrivialPrompt ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
          firstTokenTimeoutMs: (isCasualOrTrivialPrompt ? 7500 : 13000) + imageHeadroomMs,
          timeoutMs: 50000 + imageHeadroomMs,
          hedgeAfterMs: hasImage ? undefined : isCasualOrTrivialPrompt ? 1800 : 3800,
        },
        {
          name: 'gemini-4-hydrogen',
          thinkingLevel: isCasualOrTrivialPrompt ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM,
          firstTokenTimeoutMs: 18000 + imageHeadroomMs,
          timeoutMs: 52000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash-lite',
          thinkingBudget: isCasualOrTrivialPrompt ? 0 : 1536,
          firstTokenTimeoutMs: 14000 + imageHeadroomMs,
          timeoutMs: 50000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash',
          thinkingBudget: isCasualOrTrivialPrompt ? 0 : 2048,
          firstTokenTimeoutMs: 20000 + imageHeadroomMs,
          timeoutMs: 55000 + imageHeadroomMs,
        },
      ],
      extra_high: [
        {
          name: 'gemini-3.1-flash-lite',
          thinkingLevel: isCasualOrTrivialPrompt ? ThinkingLevel.MINIMAL : ThinkingLevel.MEDIUM,
          firstTokenTimeoutMs: (isCasualOrTrivialPrompt ? 7500 : 22000) + imageHeadroomMs,
          timeoutMs: 65000 + imageHeadroomMs,
          hedgeAfterMs: hasImage ? undefined : isCasualOrTrivialPrompt ? 1800 : 6500,
        },
        {
          name: 'gemini-4-hydrogen',
          thinkingLevel: isCasualOrTrivialPrompt ? ThinkingLevel.LOW : ThinkingLevel.HIGH,
          firstTokenTimeoutMs: 32000 + imageHeadroomMs,
          timeoutMs: 70000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash-lite',
          thinkingBudget: isCasualOrTrivialPrompt ? 0 : 3072,
          firstTokenTimeoutMs: 22000 + imageHeadroomMs,
          timeoutMs: 65000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash',
          thinkingBudget: isCasualOrTrivialPrompt ? 0 : 6144,
          firstTokenTimeoutMs: 32000 + imageHeadroomMs,
          timeoutMs: 70000 + imageHeadroomMs,
        },
      ],
      max: [
        {
          name: 'gemini-3.1-flash-lite',
          thinkingLevel: isCasualOrTrivialPrompt ? ThinkingLevel.MINIMAL : ThinkingLevel.HIGH,
          firstTokenTimeoutMs: (isCasualOrTrivialPrompt ? 7500 : 38000) + imageHeadroomMs,
          timeoutMs: 85000 + imageHeadroomMs,
          hedgeAfterMs: hasImage ? undefined : isCasualOrTrivialPrompt ? 1800 : 10000,
        },
        {
          name: 'gemini-4-hydrogen',
          thinkingLevel: isCasualOrTrivialPrompt ? ThinkingLevel.LOW : ('XHIGH' as ThinkingLevel),
          firstTokenTimeoutMs: 48000 + imageHeadroomMs,
          timeoutMs: 88000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash-lite',
          thinkingBudget: isCasualOrTrivialPrompt ? 0 : 8192,
          firstTokenTimeoutMs: 36000 + imageHeadroomMs,
          timeoutMs: 85000 + imageHeadroomMs,
        },
        {
          name: 'gemini-2.5-flash',
          thinkingBudget: isCasualOrTrivialPrompt ? 0 : 16384,
          firstTokenTimeoutMs: 48000 + imageHeadroomMs,
          timeoutMs: 88000 + imageHeadroomMs,
        },
      ],
    };

    const fallbackAttempts = attemptsByEffort[effort];

    const nowMs = Date.now();
    const activeAttempts = fallbackAttempts.filter(
      (a) => (modelCooldownUntil.get(a.name) || 0) <= nowMs
    );
    const orderedAttempts =
      activeAttempts.length > 0 ? activeAttempts : fallbackAttempts;

    let replyText = '';
    let lastErr: any = null;
    const waitMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const buildAttemptConfig = (attempt: AttemptConfig, signal: AbortSignal) => {
      const cfg: any = {
        systemInstruction,
        abortSignal: signal,
      };
      if (attempt.thinkingLevel !== undefined) {
        cfg.thinkingConfig = { thinkingLevel: attempt.thinkingLevel };
      } else if (attempt.thinkingBudget !== undefined) {
        cfg.thinkingConfig = { thinkingBudget: attempt.thinkingBudget };
      }
      return cfg;
    };

    const recordAttemptErrorCooldown = (attemptName: string, err: any) => {
      const errStatus = err?.status || '';
      const errMsg = typeof err?.message === 'string' ? err.message : String(err);
      const isAbortOrTimeout =
        err?.name === 'AbortError' ||
        err?.name === 'TimeoutError' ||
        /abort|stall|timed out/i.test(errMsg);
      if (errStatus === 429 || errMsg.includes('RESOURCE_EXHAUSTED')) {
        const isDailyQuota =
          !/PerMinute/i.test(errMsg) &&
          /PerDay|GenerateRequestsPerDay|PerDayPerProject/i.test(errMsg);
        if (attemptName === 'gemini-3.1-flash-lite' && !isDailyQuota) {
          modelCooldownUntil.set(attemptName, Date.now() + 4_000);
        } else {
          modelCooldownUntil.set(attemptName, Date.now() + (isDailyQuota ? 1_800_000 : 12_000));
        }
      } else if (errStatus === 404) {
        modelCooldownUntil.set(attemptName, Date.now() + 3_600_000);
      } else if (isAbortOrTimeout && attemptName !== 'gemini-3.1-flash-lite') {
        modelCooldownUntil.set(attemptName, Date.now() + 15_000);
      }
    };

    // Fast hedged race on fresh primary socket (stepping down thinking on extra_high/max hedge) so stalled sockets never hang or burn secondary RPD quotas
    const primaryAttempt = orderedAttempts[0];
    const hedgeAttempt: AttemptConfig | undefined = primaryAttempt
      ? {
          ...primaryAttempt,
          thinkingLevel:
            primaryAttempt.name === 'gemini-3.1-flash-lite' && !isCasualOrTrivialPrompt
              ? effort === 'max'
                ? ThinkingLevel.MEDIUM
                : effort === 'extra_high'
                  ? ThinkingLevel.LOW
                  : primaryAttempt.thinkingLevel
              : primaryAttempt.thinkingLevel,
        }
      : undefined;
    const attemptedInRace = new Set<string>();
    let racePrimaryErr: any = null;

    if (wantsStream && primaryAttempt?.hedgeAfterMs && hedgeAttempt) {
      const primaryController = new AbortController();
      const hedgeController = new AbortController();
      activeControllers.add(primaryController);
      activeControllers.add(hedgeController);
      attemptedInRace.add(primaryAttempt.name);

      let winner: 'primary' | 'hedge' | null = null;
      let hedgeStarted = false;
      let primarySettled = false;
      let hedgeSettled = false;
      let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
      let postHedgeFailTimer: ReturnType<typeof setTimeout> | null = null;
      let resolveRace: () => void = () => {};
      const racePromise = new Promise<void>((resolve) => {
        resolveRace = resolve;
      });

      const raceFirstTokenTimer = setTimeout(() => {
        if (!winner) {
          primaryController.abort(new Error('Race first token timeout'));
          hedgeController.abort(new Error('Race first token timeout'));
          resolveRace();
        }
      }, primaryAttempt.firstTokenTimeoutMs);

      const totalTimer = setTimeout(() => {
        primaryController.abort(new Error('Request timed out'));
        hedgeController.abort(new Error('Request timed out'));
        resolveRace();
      }, primaryAttempt.timeoutMs);

      const runStreamSide = async (
        side: 'primary' | 'hedge',
        attempt: AttemptConfig,
        controller: AbortController
      ) => {
        try {
          const streamResp = await ai.models.generateContentStream({
            model: attempt.name,
            contents: formattedContents,
            config: buildAttemptConfig(attempt, controller.signal),
          });
          for await (const chunk of streamResp) {
            if (clientClosed) break;
            if (winner && winner !== side) break;
            const delta = chunk.text || '';
            if (delta.length > 0) {
              if (!winner) {
                winner = side;
                clearTimeout(raceFirstTokenTimer);
                if (postHedgeFailTimer) {
                  clearTimeout(postHedgeFailTimer);
                  postHedgeFailTimer = null;
                }
                if (hedgeTimer) {
                  clearTimeout(hedgeTimer);
                  hedgeTimer = null;
                }
                if (side === 'primary') {
                  hedgeController.abort(new Error('Primary won race'));
                } else {
                  primaryController.abort(new Error('Hedge won race'));
                }
                resolveRace();
              }
              if (winner === side) {
                replyText += delta;
                sendSseEvent({ type: 'delta', text: delta });
              }
            }
          }
        } catch (err: any) {
          if (clientClosed || (winner && winner !== side)) return;
          const errStatus = err?.status || '';
          const errMsg = typeof err?.message === 'string' ? err.message : String(err);
          console.info(
            `Hedged ${side} (${attempt.name}) fallback:`,
            errStatus || err?.name || '',
            errMsg
          );
          recordAttemptErrorCooldown(attempt.name, err);
          if (side === 'primary') racePrimaryErr = err;
          lastErr = err;
        }
      };

      const primaryPromise = runStreamSide('primary', primaryAttempt, primaryController).finally(() => {
        primarySettled = true;
        if (!hedgeStarted || hedgeSettled || winner) {
          if (hedgeTimer) {
            clearTimeout(hedgeTimer);
            hedgeTimer = null;
          }
          resolveRace();
        }
      });

      let hedgePromise: Promise<void> | null = null;
      hedgeTimer = setTimeout(() => {
        if (!winner && !clientClosed) {
          hedgeStarted = true;
          attemptedInRace.add(hedgeAttempt.name);
          hedgePromise = runStreamSide('hedge', hedgeAttempt, hedgeController).finally(() => {
            hedgeSettled = true;
            if (primarySettled || winner) {
              resolveRace();
            } else if (!winner) {
              postHedgeFailTimer = setTimeout(() => {
                if (!winner) {
                  primaryController.abort(new Error('Primary stalled after hedge failure'));
                  resolveRace();
                }
              }, 1800);
            }
          });
        }
      }, primaryAttempt.hedgeAfterMs);

      await racePromise;

      if (winner === 'hedge' && hedgePromise) {
        await hedgePromise;
      } else if (winner === 'primary') {
        await primaryPromise;
      }

      if (hedgeTimer) clearTimeout(hedgeTimer);
      if (postHedgeFailTimer) clearTimeout(postHedgeFailTimer);
      clearTimeout(raceFirstTokenTimer);
      clearTimeout(totalTimer);
      activeControllers.delete(primaryController);
      activeControllers.delete(hedgeController);
    }

    const nonRaceActive = orderedAttempts.filter(
      (a) =>
        !attemptedInRace.has(a.name) &&
        (modelCooldownUntil.get(a.name) || 0) <= Date.now()
    );
    const fallbackQueue =
      attemptedInRace.size > 0
        ? nonRaceActive.length > 0
          ? nonRaceActive
          : primaryAttempt && (modelCooldownUntil.get(primaryAttempt.name) || 0) <= Date.now()
            ? [primaryAttempt]
            : []
        : orderedAttempts;

    for (let attemptIdx = 0; attemptIdx < fallbackQueue.length && !replyText.trim() && !clientClosed; attemptIdx++) {
      const attempt = fallbackQueue[attemptIdx];
      const isLastAttempt = attemptIdx === fallbackQueue.length - 1;
      const maxRetries = isLastAttempt ? 2 : 1;

      if (attemptedInRace.has(attempt.name) && racePrimaryErr) {
        await waitMs(250);
      }

      for (let retry = 0; retry < maxRetries; retry++) {
        let emittedChunksThisAttempt = false;
        const controller = new AbortController();
        activeControllers.add(controller);
        const totalTimer = setTimeout(
          () => controller.abort(new Error('Request timed out')),
          attempt.timeoutMs
        );
        const firstTokenTimer = wantsStream
          ? setTimeout(
              () => controller.abort(new Error('First token stall timeout')),
              attempt.firstTokenTimeoutMs
            )
          : null;

        try {
          if (clientClosed) break;
          const config = buildAttemptConfig(attempt, controller.signal);

          if (wantsStream) {
            const streamResp = await ai.models.generateContentStream({
              model: attempt.name,
              contents: formattedContents,
              config,
            });
            for await (const chunk of streamResp) {
              if (clientClosed) break;
              if (firstTokenTimer) {
                clearTimeout(firstTokenTimer);
              }
              const delta = chunk.text || '';
              if (delta.length > 0) {
                emittedChunksThisAttempt = true;
                replyText += delta;
                sendSseEvent({ type: 'delta', text: delta });
              }
            }
            if (replyText.trim().length > 0 || clientClosed) break;
          } else {
            const response = await ai.models.generateContent({
              model: attempt.name,
              contents: formattedContents,
              config,
            });

            if (response.text && response.text.trim().length > 0) {
              replyText = response.text.trim();
            }
            if (replyText) break;
          }
        } catch (err: any) {
          if (clientClosed) break;
          const errStatus = err?.status || '';
          const errMsg = typeof err?.message === 'string' ? err.message : String(err);
          console.info(
            `Backend model ${attempt.name} (retry=${retry}) fallback:`,
            errStatus || err?.name || '',
            errMsg
          );
          lastErr = err;
          if (!emittedChunksThisAttempt) {
            recordAttemptErrorCooldown(attempt.name, err);
          }
          if (emittedChunksThisAttempt) {
            break;
          }
          if (errStatus === 503 && isLastAttempt && retry === 0) {
            await waitMs(250);
            continue;
          }
          break;
        } finally {
          activeControllers.delete(controller);
          if (firstTokenTimer) clearTimeout(firstTokenTimer);
          clearTimeout(totalTimer);
        }
      }
      if (replyText.trim().length > 0 || clientClosed) break;
    }

    if (clientClosed) {
      return res.end();
    }

    if (!replyText.trim()) {
      throw lastErr || new Error('No response from AI backend');
    }

    const finalSources = Array.from(sourcesMap.values());
    if (wantsStream) {
      sendSseEvent({
        type: 'done',
        sources: finalSources,
        searchQueries,
      });
      return res.end();
    }

    return res.json({
      success: true,
      reply: replyText.trim(),
      sources: finalSources,
      searchQueries,
    });
  } catch (error: any) {
    console.error('Error in /api/chat:', error);
    const rawMsg = typeof error?.message === 'string' ? error.message : '';
    const errName = typeof error?.name === 'string' ? error.name : '';
    const status = error?.status || 500;
    let userError = 'Something interrupted the response. Please try again in a moment.';
    if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      userError = 'AI service rate limit reached. Please wait a few seconds and try again.';
    } else if (status === 503 || rawMsg.includes('UNAVAILABLE')) {
      userError = 'The AI service is temporarily experiencing high demand. Please try again in a moment.';
    } else if (
      errName === 'TimeoutError' ||
      errName === 'AbortError' ||
      /abort|timed out/i.test(rawMsg)
    ) {
      userError = 'The AI took too long to respond. Please try again.';
    } else if (
      status === 400 ||
      status === 403 ||
      rawMsg.includes('API_KEY') ||
      rawMsg.includes('PERMISSION_DENIED')
    ) {
      userError = 'Server AI key or permission error. Please check Settings > Secrets.';
    }
    if (wantsStream && sseStarted) {
      sendSseEvent({ type: 'error', error: userError, code: status });
      return res.end();
    }
    return res.status(500).json({
      success: false,
      error: userError,
      code: status,
    });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Astra Studio server running on http://0.0.0.0:${PORT}`);
    // Pre-warm DNS/TLS to Gemini API endpoint and keep connection warm without using API quota
    const warmUp = () =>
      fetch('https://generativelanguage.googleapis.com', {
        method: 'HEAD',
        signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    warmUp();
    const keepWarmTimer = setInterval(warmUp, 45_000);
    keepWarmTimer.unref?.();
  });
}

startServer();
