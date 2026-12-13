// Stars belong to the public GitHub repository. Opening the link never adds one.
const STAR_API = 'https://api.github.com/repos/aditya9729/aditya9729.github.io';
const STAR_CACHE_KEY = 'namedrop:github-stars:v1';
const STAR_CACHE_TTL = 15 * 60 * 1000;

async function loadStarCount() {
  const badges = [...document.querySelectorAll('[data-star-count]')];
  if (!badges.length) return;

  const validCount = count => Number.isSafeInteger(count) && count >= 0;
  const show = count => {
    const formatted = count.toLocaleString();
    const label = `${formatted} GitHub ${count === 1 ? 'star' : 'stars'}`;
    for (const badge of badges) {
      badge.textContent = formatted;
      badge.setAttribute('aria-label', label);
      badge.title = label;
      badge.hidden = false;
    }
  };

  try {
    const cached = JSON.parse(localStorage.getItem(STAR_CACHE_KEY));
    const age = Date.now() - cached?.updatedAt;
    if (validCount(cached?.count) && Number.isFinite(age) && age >= 0 && age < STAR_CACHE_TTL) {
      show(cached.count);
      return;
    }
  } catch { /* Storage is optional, including in private browsing. */ }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(STAR_API, {
      credentials: 'omit',
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!response.ok) return;
    const repository = await response.json();
    if (repository?.full_name !== 'aditya9729/aditya9729.github.io' || !validCount(repository.stargazers_count)) return;

    show(repository.stargazers_count);
    try {
      localStorage.setItem(STAR_CACHE_KEY, JSON.stringify({ count: repository.stargazers_count, updatedAt: Date.now() }));
    } catch { /* The star link works with or without a cache. */ }
  } catch { /* Offline, rate-limited, or slow? Keep the link, omit the count. */ }
  finally { clearTimeout(timeout); }
}

loadStarCount();
