/**
 * The catalog's grid/list view, kept in one place.
 *
 * The browse pages are statically generated and shared by every visitor, so the
 * document cannot know the viewport. The *default* view is therefore decided by
 * CSS (rows on a phone, grid from `md`) and this module only carries the
 * visitor's explicit choice: it is written to `localStorage` and mirrored on
 * `<html data-catalog-view>`, so the bootstrap script below can apply it before
 * the first paint.
 */
export const CATALOG_VIEW_KEY = 'alisales-view';

export type CatalogView = 'grid' | 'row';

/**
 * Pre-paint restore of an explicit choice. Runs in `<head>` before the body is
 * painted, so a returning visitor never sees the default layout first. With no
 * stored choice the attribute stays absent and the responsive default applies.
 */
export const catalogViewBootstrapScript = `(function(){try{var v=localStorage.getItem('${CATALOG_VIEW_KEY}');if(v==='grid'||v==='row'){document.documentElement.setAttribute('data-catalog-view',v);}}catch(e){}})();`;

/** The live view: the applied attribute first, then the responsive default. */
export function readCatalogView(): CatalogView {
  const attr = document.documentElement.getAttribute('data-catalog-view');
  if (attr === 'grid' || attr === 'row') return attr;
  // The default layout is now a grid at every width, so the toggle reflects
  // that unless the visitor explicitly chose rows.
  return 'grid';
}

/** Apply a choice now (CSS responds immediately) and remember it. */
export function writeCatalogView(view: CatalogView): void {
  document.documentElement.setAttribute('data-catalog-view', view);
  try {
    localStorage.setItem(CATALOG_VIEW_KEY, view);
  } catch {
    // private mode — the choice still applies for this page view
  }
}
