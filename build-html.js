/**
 * Produce the release artifact: a single self-contained dist/index.html with the
 * bundle inlined and levels compiled in by esbuild. Works on GitHub Pages and
 * opened directly from disk, with zero runtime fetches.
 */
import { readFile, writeFile } from 'node:fs/promises';

/** The entry tag in index.html. In dev it points at ./dist/main.js through the dev
 * server's alias; in the artifact the bundle is inlined in its place. */
const TAG = '<script src="./dist/main.js"></script>';
const FAVICON_TAG = '<link rel="icon" href="./favicon.svg" type="image/svg+xml">';

const html = await readFile('index.html', 'utf8');
const js = await readFile('dist/main.js', 'utf8');
const favicon = Buffer.from(await readFile('favicon.svg')).toString('base64');

if (!html.includes(TAG)) {
  throw new Error('index.html is missing the entry script tag: ' + TAG);
}
if (!html.includes(FAVICON_TAG)) {
  throw new Error('index.html is missing the favicon link: ' + FAVICON_TAG);
}

// Guard against a literal </script> inside the bundle terminating the inline tag.
const safeJs = js.replace(/<\/script>/g, '<\\/script>');
// Replace by splitting rather than String.replace: a bundle that contains the
// special replacement patterns (dollar + ampersand, quote, or backtick) would
// otherwise splice the entry tag and the surrounding html into the JavaScript.
let out = html.split(TAG).join(`<script>${safeJs}</script>`);
// Keep the release artifact self-contained: embed the SVG rather than making the browser
// request favicon.svg beside dist/index.html.
out = out.replace(FAVICON_TAG, `<link rel="icon" href="data:image/svg+xml;base64,${favicon}" type="image/svg+xml">`);

await writeFile('dist/index.html', out);
console.log(`dist/index.html written (${(safeJs.length / 1024).toFixed(1)} KB inline)`);
