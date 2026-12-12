importScripts('parse.js')

const PARTIAL = 'text/vnd.reddit.partial+html, text/html'
const PAGE_TARGET = 50

function feedUrlFromAppUrl(appUrl) {
  let url
  try {
    url = new URL(appUrl)
  } catch {
    return null
  }
  const match = url.pathname.match(/\/r\/([^/]+)\/([^/]+)\.json$/)
  if (!match) return null
  const kind = match[2]
  const target = {
    subreddit: decodeURIComponent(match[1]),
    kind,
    after: url.searchParams.get('after') || '',
    query: url.searchParams.get('q') || '',
    sort: url.searchParams.get('sort') || '',
    range: url.searchParams.get('t') || ''
  }
  if (kind === 'search' && !target.query) return null
  return target
}

const SEARCH_SORTS = new Set(['relevance', 'hot', 'new', 'top', 'comments'])

function searchSort(sort) {
  if (sort === 'best') return 'relevance'
  if (sort === 'rising') return 'hot'
  return SEARCH_SORTS.has(sort) ? sort : 'relevance'
}

function searchPageUrl(target, cursor) {
  const feed = new URL(`https://www.reddit.com/svc/shreddit/r/${encodeURIComponent(target.subreddit)}/search/`)
  feed.searchParams.set('q', target.query)
  feed.searchParams.set('type', 'posts')
  feed.searchParams.set('sort', searchSort(target.sort))
  if (cursor) feed.searchParams.set('cursor', cursor)
  return feed.toString()
}

function nextSearchCursor(html, current) {
  const text = html.replace(/&amp;/g, '&')
  for (const match of text.matchAll(/[?&]cursor=([^"'&\s]+)/g)) {
    let value = match[1]
    try {
      value = decodeURIComponent(value)
    } catch {
      continue
    }
    if (value && value !== current) return value
  }
  return ''
}

const searchCursorAfter = new Map()
const SEARCH_END = 'rm:end'

function searchCursorKey(target, after) {
  return `${target.subreddit}\n${target.query}\n${searchSort(target.sort)}\n${after}`
}

function rememberSearchCursors(target, posts, next) {
  const value = next || SEARCH_END
  const stored = {}
  for (const post of posts) {
    const name = post?.data?.name
    if (!name) continue
    const key = searchCursorKey(target, name)
    searchCursorAfter.set(key, value)
    stored[key] = value
  }
  if (Object.keys(stored).length) {
    chrome.storage.session.set(stored).catch((err) => console.error(err))
  }
}

async function searchCursorFor(target, after) {
  const key = searchCursorKey(target, after)
  if (searchCursorAfter.has(key)) return searchCursorAfter.get(key)
  const stored = await chrome.storage.session.get(key)
  if (!Object.prototype.hasOwnProperty.call(stored, key)) return ''
  searchCursorAfter.set(key, stored[key])
  return stored[key]
}

const TOP_RANGES = new Set(['hour', 'day', 'week', 'month', 'year', 'all'])

function topRange(range) {
  return TOP_RANGES.has(range) ? range : 'day'
}

function feedUrlFor(target, after) {
  const feed = new URL(`https://www.reddit.com/svc/shreddit/community-more-posts/${target.kind}/`)
  feed.searchParams.set('name', target.subreddit)
  feed.searchParams.set('feedLength', String(PAGE_TARGET))
  if (target.kind === 'top') feed.searchParams.set('t', topRange(target.range))
  if (after) feed.searchParams.set('after', btoa(after))
  return feed.toString()
}

// Also injected into a Reddit tab. Keep this function self-contained.
async function fetchPartial(feedUrl, accept) {
  const res = await fetch(feedUrl, {
    credentials: 'include',
    headers: { Accept: accept }
  })
  if (!res.ok) {
    return { status: res.status, retryAfter: res.headers.get('Retry-After') }
  }
  return { html: await res.text() }
}

async function waitForTab(tabId) {
  const existing = await chrome.tabs.get(tabId)
  if (existing.status === 'complete') return
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated)
      reject(new Error('Reddit tab timed out'))
    }, 20000)
    function onUpdated(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer)
        chrome.tabs.onUpdated.removeListener(onUpdated)
        resolve()
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
  })
}

let challengeTabId = null

async function fetchPartialFromTab(tabUrl, feedUrl) {
  let tabId = challengeTabId
  try {
    if (tabId != null) await chrome.tabs.get(tabId)
    else throw new Error('no tab')
  } catch {
    const tab = await chrome.tabs.create({
      url: tabUrl,
      active: false
    })
    tabId = tab.id
    challengeTabId = tabId
    await waitForTab(tabId)
  }
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [feedUrl, PARTIAL],
    func: fetchPartial
  })
  return injected?.result ?? null
}

async function listingBatch(feedUrl, tabUrl, parse, onParsed) {
  let result = await fetchPartial(feedUrl, PARTIAL)
  let posts = parse(result.html)
  // null is a blocked or unreadable partial. An empty list is a real page.
  if (posts == null) {
    try {
      result = await fetchPartialFromTab(tabUrl, feedUrl)
    } catch (err) {
      if (result.status) return result
      throw err
    }
    posts = parse(result?.html)
  }
  if (posts == null) return result?.status ? result : null
  if (onParsed) onParsed(posts, result.html)
  return posts
}

async function searchBatch(target, after) {
  let cursor = ''
  if (after) {
    const saved = await searchCursorFor(target, after)
    if (!saved) return null
    if (saved === SEARCH_END) return []
    cursor = saved
  }
  return listingBatch(
    searchPageUrl(target, cursor),
    `https://www.reddit.com/r/${target.subreddit}/`,
    parseSearchPosts,
    (posts, html) => rememberSearchCursors(target, posts, nextSearchCursor(html, cursor))
  )
}

async function postsFrom(target, after) {
  if (target.kind === 'search') return searchBatch(target, after)
  return listingBatch(
    feedUrlFor(target, after),
    `https://www.reddit.com/r/${target.subreddit}/${target.kind}/`,
    parsePosts
  )
}

function posterSlug(appUrl) {
  const match = /[?&]slug=([^&]+)/.exec(appUrl || '')
  if (!match) return ''
  let slug = match[1]
  try {
    slug = decodeURIComponent(slug)
  } catch {
    return ''
  }
  return /^[a-z0-9-]+$/i.test(slug) ? slug : ''
}

function isPosterRequest(appUrl) {
  return /^https:\/\/www\.reddit\.com\/svc\/rm\/redgifs-poster\.json(?:\?|$)/i.test(appUrl || '')
}

function stillFromGif(gif) {
  const urls = gif?.urls || {}
  for (const url of [urls.thumbnail, urls.poster]) {
    if (typeof url !== 'string' || !url.startsWith('https://')) continue
    if (/\.(mp4|webm|m3u8)(\?|$)/i.test(url)) continue
    return url
  }
  return ''
}

function videoFromGif(gif) {
  const urls = gif?.urls || {}
  const hd = urls.hd
  const sd = urls.sd
  if (typeof hd === 'string' && hd.startsWith('https://') && /\.mp4(\?|$)/i.test(hd)) return hd
  if (typeof sd === 'string' && sd.startsWith('https://') && /\.mp4(\?|$)/i.test(sd)) return sd
  return ''
}

let rgToken = ''
let rgTokenAt = 0

async function redgifsToken(force) {
  if (!force && rgToken && Date.now() - rgTokenAt < 10 * 60 * 1000) return rgToken
  const res = await fetch('https://api.redgifs.com/v2/auth/temporary', {
    headers: { Accept: 'application/json' }
  })
  if (!res.ok) throw new Error(`redgifs auth ${res.status}`)
  const json = await res.json()
  if (!json?.token) throw new Error('redgifs auth missing token')
  rgToken = json.token
  rgTokenAt = Date.now()
  return rgToken
}

async function posterForSlug(slug, token) {
  const res = await fetch(`https://api.redgifs.com/v2/gifs/${encodeURIComponent(slug)}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'x-customheader': `https://www.redgifs.com/watch/${slug}`
    }
  })
  if (res.status === 401) return { unauthorized: true, poster: '' }
  if (!res.ok) return { unauthorized: false, poster: '', video: '' }
  const json = await res.json()
  return { unauthorized: false, poster: stillFromGif(json?.gif), video: videoFromGif(json?.gif) }
}

async function onePoster(appUrl) {
  const slug = posterSlug(appUrl)
  if (!slug) return null
  let token
  try {
    token = await redgifsToken(false)
  } catch (err) {
    console.error(err)
    return null
  }
  let result = await posterForSlug(slug, token)
  if (result.unauthorized) {
    try {
      token = await redgifsToken(true)
    } catch (err) {
      console.error(err)
      return null
    }
    result = await posterForSlug(slug, token)
  }
  if (result.unauthorized) return null
  return { url: result.poster || '', video: result.video || '' }
}

const NSFW_LIST_URL = 'https://theporndude.com/best-nsfw-reddit-sites'

function isNsfwDirectory(appUrl) {
  return /^https:\/\/theporndude\.com\/best-nsfw-reddit-sites\/?(\?|$)/i.test(appUrl || '')
}

function isRelatedRequest(appUrl) {
  return /\/r\/[^/]+\/related\.json(\?|$)/.test(appUrl || '')
}

function relatedSubreddit(appUrl) {
  const match = /\/r\/([^/]+)\/related\.json/.exec(appUrl || '')
  if (!match) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

function subredditLinkName(href) {
  const url = String(href || '')
    .replace(/&amp;/g, '&')
    .trim()
  const match =
    /^(?:https?:\/\/(?:(?:www|old|np)\.)?reddit\.com)?\/r\/([A-Za-z0-9_]+)\/?(?:[?#].*)?$/i.exec(
      url
    )
  return match ? match[1] : ''
}

function lastSubredditHref(html) {
  const re =
    /href="((?:https?:\/\/(?:(?:www|old|np)\.)?reddit\.com)?\/r\/[A-Za-z0-9_]+\/?)"/gi
  let match
  let last = ''
  while ((match = re.exec(html))) last = match[1]
  return subredditLinkName(last)
}

function relatedNamesFromHtml(html, current) {
  const names = []
  const seen = new Set()
  const currentKey = String(current || '').toLowerCase()
  function add(name) {
    if (!name || !/^[A-Za-z0-9_]+$/.test(name)) return
    const key = name.toLowerCase()
    if (key === currentKey || seen.has(key) || minorNamed(name)) return
    seen.add(key)
    names.push(name)
  }
  const widget = /source="subreddit_list_widget"/gi
  let match
  while ((match = widget.exec(html))) {
    const before = html.slice(Math.max(0, match.index - 1600), match.index)
    let name = lastSubredditHref(before)
    if (!name) {
      const join = /<shreddit-join-button\b[^>]*\bname="([A-Za-z0-9_]+)"/i.exec(
        html.slice(match.index, match.index + 600)
      )
      if (join) name = join[1]
    }
    add(name)
  }
  return names
}

function railBlocked(html) {
  return !html || /Prove your humanity|g-recaptcha|blocked by network security/i.test(html)
}

async function relatedHtml(url, tabUrl, accept) {
  let result = await fetchPartial(url, accept)
  if (railBlocked(result?.html)) {
    try {
      result = await fetchPartialFromTab(tabUrl, url)
    } catch {
      return ''
    }
  }
  return result && !railBlocked(result.html) ? result.html : ''
}

// Only expose the current community's icons, never author or sidebar images.
function communityIcons(json, name) {
  const data = json && json.data
  if (!data || String(data.display_name).toLowerCase() !== name.toLowerCase()) return null
  const icons = [data.community_icon, data.icon_img]
    .filter(url => typeof url === 'string' && /^https:\/\/(?:styles\.redditmedia\.com\/t5_[a-z0-9]+\/styles\/communityIcon_|[ab]\.thumbs\.redditmedia\.com\/)[^/?#]+/i.test(url))
    .map(url => url.replace(/&amp;/g, '&'))
  return { icons }
}

async function relatedFor(appUrl) {
  const name = relatedSubreddit(appUrl)
  if (!name) return null
  if (/[?&]fields=icon(?:&|$)/.test(appUrl)) {
    if (!/^[a-z0-9_]{2,21}$/i.test(name)) return null
    const result = await fetchPartial('https://www.reddit.com/r/' + name + '/about.json?raw_json=1', 'application/json')
    return result.html ? communityIcons(JSON.parse(result.html), name) : null
  }
  const tabUrl = `https://www.reddit.com/r/${name}/`
  const feedUrl = `https://www.reddit.com/svc/shreddit/feeds/subreddit-right-rail?name=${encodeURIComponent(name)}&refresh=1`
  const html = await relatedHtml(feedUrl, tabUrl, PARTIAL)
  if (!html) return null
  return { names: relatedNamesFromHtml(html, name) }
}

function minorNamed(name) {
  const n = String(name).toLowerCase()
  if (n.includes('teen') && !n.includes('fifteen')) return true
  if (n.includes('schoolgirl')) return true
  if (n.includes('jailbait') || n.includes('underage') || n.includes('preteen')) return true
  if (n.includes('barelylegal') || n.includes('barely_legal')) return true
  if (n.includes('lolita') || /(^|[^a-z])loli([^a-z]|$)/.test(n)) return true
  if (n.includes('shota')) return true
  if (n.includes('pedo') && !n.includes('torpedo')) return true
  if (n.includes('fauxbait')) return true
  if (n.includes('child')) return true
  if (/(^|[^a-z])kids?([^a-z]|$)/.test(n)) return true
  if (/(^|[^a-z0-9])(1[0-9])([^a-z0-9]|$)/.test(n)) return true
  if (/[a-z](1[0-9])$/.test(n)) return true
  if (/^(1[0-9])/.test(n)) return true
  return false
}

function nsfwNamesFromHtml(html) {
  const names = []
  const seen = new Set()
  const re = /data-external-link="https?:\/\/(?:www\.)?reddit\.com\/r\/([^"/?#]+)\/?"/gi
  let match
  while ((match = re.exec(html))) {
    const name = match[1]
    if (!name || seen.has(name) || minorNamed(name)) continue
    if (!/^[A-Za-z0-9_]+$/.test(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

async function nsfwDirectory() {
  const res = await fetch(NSFW_LIST_URL, { headers: { Accept: 'text/html' } })
  if (!res.ok) return null
  const names = nsfwNamesFromHtml(await res.text())
  return names.length ? { names } : null
}

async function listingFor(appUrl) {
  const target = feedUrlFromAppUrl(appUrl)
  if (!target) return null
  // One partial is one page. The grid asks for the next page itself.
  const batch = await postsFrom(target, target.after)
  if (!Array.isArray(batch)) return batch
  return { data: { children: batch } }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'rm-req') return
  const job = isPosterRequest(message.url)
    ? onePoster(message.url)
    : isNsfwDirectory(message.url)
      ? nsfwDirectory()
      : isRelatedRequest(message.url)
        ? relatedFor(message.url)
        : listingFor(message.url)
  job
    .then((body) => sendResponse({ body }))
    .catch((err) => {
      console.error(err)
      sendResponse({ body: null })
    })
  return true
})
