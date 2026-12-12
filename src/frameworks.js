/**
 * File conventions that frameworks load by name or by folder, with no import
 * that a static analyzer can follow. knip has plugins for most of these and
 * usually treats them as entries already. bilge uses this list as a second,
 * conservative safety net: if knip still reports one of these files as unused,
 * bilge marks it risky instead of removing it.
 */

/** @type {Record<string, string[]>} */
export const CONVENTIONS = {
  next: [
    '{src/,}app/**/{page,layout,template,loading,error,global-error,not-found,default,route,head,opengraph-image,twitter-image,icon,apple-icon,sitemap,robots,manifest}.*',
    'pages/**', 'src/pages/**',
    'middleware.*', 'src/middleware.*', 'instrumentation.*', 'src/instrumentation.*',
    'next.config.*', 'mdx-components.*', 'src/mdx-components.*',
  ],
  vite: ['index.html', '**/*.html', 'vite.config.*', 'vitest.config.*', 'vitest.workspace.*'],
  astro: ['src/pages/**', 'src/content/**', 'src/layouts/**', 'src/middleware.*', 'astro.config.*', 'src/content.config.*'],
  remix: ['app/routes/**', 'app/root.*', 'app/entry.client.*', 'app/entry.server.*', 'app/routes.*', 'remix.config.*', 'react-router.config.*'],
  nuxt: [
    'pages/**', 'components/**', 'composables/**', 'utils/**', 'plugins/**', 'server/**', 'layouts/**',
    'middleware/**', 'modules/**', 'app.vue', 'app.config.*', 'error.vue', 'nuxt.config.*',
    'app/pages/**', 'app/components/**', 'app/composables/**', 'app/layouts/**', 'app/plugins/**', 'app/middleware/**',
  ],
  express: ['views/**', 'routes/**', 'src/routes/**'],
  electron: ['**/preload.*', '**/preload/**', 'electron/**', 'electron-builder.*', 'forge.config.*', '**/main.{js,cjs,mjs,ts}'],
  capacitor: ['capacitor.config.*', 'android/**', 'ios/**'],
  wordpress: ['**/*.php', '**/block.json', '**/theme.json'],
  node: [],
};

/**
 * Export names that frameworks read from modules by name.
 */
export const FRAMEWORK_EXPORT_NAMES = new Set([
  'default', 'metadata', 'generateMetadata', 'generateStaticParams', 'generateViewport', 'viewport',
  'getStaticProps', 'getServerSideProps', 'getStaticPaths', 'getInitialProps', 'config', 'revalidate',
  'dynamic', 'dynamicParams', 'runtime', 'preferredRegion', 'maxDuration', 'fetchCache',
  'loader', 'action', 'meta', 'links', 'headers', 'handle', 'shouldRevalidate', 'ErrorBoundary', 'HydrateFallback',
  'clientLoader', 'clientAction', 'prerender', 'getStaticPaths', 'partial',
  'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'ALL',
  'onRequest', 'middleware',
]);

/**
 * @param {string[]} frameworks
 * @returns {string[]}
 */
export function conventionGlobs(frameworks) {
  return frameworks.flatMap((f) => CONVENTIONS[f] || []);
}
