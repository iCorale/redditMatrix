const originalFetch = window.fetch.bind(window)

function isRelated(url) {
  return /\/r\/[^/]+\/related\.json(\?|$)/.test(url)
}

function isListing(url) {
  return /\/r\/[^/]+\/[^/]+\.json(\?|$)/.test(url) && !isRelated(url)
}

function isNsfwDirectory(url) {
  return /^https:\/\/theporndude\.com\/best-nsfw-reddit-sites\/?(\?|$)/i.test(url)
}

function isPoster(url) {
  return /^https:\/\/www\.reddit\.com\/svc\/rm\/redgifs-poster\.json(?:\?|$)/i.test(url)
}

function askExtension(url) {
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2)
    const timer = setTimeout(() => finish(null), 40000)
    function finish(body) {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      resolve(body)
    }
    function onMessage(event) {
      if (event.source !== window || event.data?.type !== 'rm-res' || event.data.id !== id) return
      finish(event.data.body)
    }
    window.addEventListener('message', onMessage)
    window.postMessage({ type: 'rm-req', id, url }, '*')
  })
}

window.fetch = async function (input, init) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!isListing(url) && !isRelated(url) && !isNsfwDirectory(url) && !isPoster(url)) {
    return originalFetch(input, init)
  }

  try {
    const body = await askExtension(url)
    if (isPoster(url)) {
      if (typeof body?.url === 'string') {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(JSON.stringify({ error: true }), {
        status: 502,
        headers: { 'content-type': 'application/json' }
      })
    }
    if (isRelated(url) || isNsfwDirectory(url)) {
      if (Array.isArray(body?.names) || Array.isArray(body?.icons)) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(JSON.stringify({ error: true }), {
        status: 502,
        headers: { 'content-type': 'application/json' }
      })
    }
    if (Number.isInteger(body?.status) && body.status >= 400 && body.status <= 599) {
      const headers = { 'content-type': 'application/json' }
      if (body.retryAfter) headers['Retry-After'] = body.retryAfter
      return new Response(JSON.stringify({ error: true }), { status: body.status, headers })
    }
    if (body?.data && Array.isArray(body.data.children)) {
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }
  } catch (err) {
    console.error(err)
  }
  return new Response(JSON.stringify({ error: true }), {
    status: 502,
    headers: { 'content-type': 'application/json' }
  })
}
