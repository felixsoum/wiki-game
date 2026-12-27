// Shared by the game (browser) and tools/check.mjs (Node), so that every
// prepared route only uses links players can really click.
export const API = 'https://en.wikipedia.org/w/api.php';

const REMOVE = [
  'script', 'iframe', 'object', 'embed', 'form', 'link', 'meta',
  '.navbox', '.navbox-styles', '.vertical-navbox', '.sidebar', '.reflist', '.references', 'sup.reference',
  '.mw-editsection', '.metadata', '.ambox', '.sistersitebox', '.side-box', '.portalbox', '.portal-bar',
  '.authority-control', '.noprint', '.mw-empty-elt', '#coordinates', '.shortdescription',
].join(',');

const NAMESPACE = /^(?:file|image|media|wikipedia|wp|project|help|category|template|portal|special|user|draft|module|mediawiki|timedtext|talk|[a-z]+[ _]talk)\s*:/i;

export const parseUrl = title => API + '?' + new URLSearchParams({
  action: 'parse', page: title, redirects: '1', prop: 'text', format: 'json', formatversion: '2',
  disableeditsection: '1', disabletoc: '1', disablelimitreport: '1', origin: '*',
});

// Article title and section of a link, or null when it does not lead to an article.
export function linkTarget(href) {
  if (!href || !href.startsWith('/wiki/')) return null;
  const [path, hash = ''] = href.slice(6).split('#');
  let title;
  try { title = decodeURIComponent(path.split('?')[0]).replace(/_/g, ' ').trim(); } catch { return null; }
  if (!title || NAMESPACE.test(title) || title === 'Main Page') return null;
  return { title, hash };
}

// Removes everything that is not part of the game and disables non-article links.
export function clean(root) {
  root.querySelectorAll(REMOVE).forEach(e => e.remove());
  root.querySelectorAll('a').forEach(a => {
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) return;
    const target = a.classList.contains('new') ? null : linkTarget(href);
    a.removeAttribute('target');
    if (target) {
      a.setAttribute('data-title', target.title);
      if (target.hash) a.setAttribute('data-hash', target.hash);
      a.removeAttribute('title');
    } else {
      a.removeAttribute('href');
      a.classList.add('dead');
    }
  });
  return root;
}
