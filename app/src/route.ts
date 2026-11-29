// Routes are paths: /how, /how/main, /main[/vault|/manager], /pool/0x…[/overview|nfts|mix|settings]. Netlify serves
// index.html for every path, so each one loads the app directly.

/** Old #route links (#how-main, #main/manager, #pool/0x…) become their path, keeping a How it works section as an anchor. */
export function legacyPath(hash: string): string | undefined {
  const h = hash.replace(/^#/, '');
  if (h === 'how-main') return '/how/main';
  if (h === 'how') return '/how';
  if (/^how-[a-z]+$/.test(h)) return `/how#${h}`;
  if (/^(main|pool\/)/.test(h)) return `/${h}`;
  return undefined;
}

/** The current path without a trailing slash; '/' for the root. */
export const currentPath = () => location.pathname.replace(/\/+$/, '') || '/';

/** Push `to` and let the app's popstate listener route it. A no-op when already there. */
export function navigate(to: string) {
  if (to === location.pathname + location.hash) return;
  history.pushState(null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
}
