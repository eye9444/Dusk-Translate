import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
const source = await readFile('web/editor/engine.html', 'utf8');
await mkdir('web/public/editor', { recursive: true });
// Generate the hosted editor from its source engine and project adapter.
const html = source
  .replace('if (!full.length && !plainTextFallback)', 'if (!full.length && !plainTextFallback && !abortCtrl.signal.aborted)')
  .replace('} else if (full.length > 80)', '} else if (full.length > 0)')
  .replace('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', '/editor/jszip.min.js')
  .replace('<title>LN Translator</title>', '<title>DuskTranslate workspace</title>')
  .replace('</head>', '<link rel="stylesheet" href="/editor/adapter.css"></head>')
  .replace(/<\/body>\s*<\/html>\s*$/, '<script src="/editor/prompt.js"></script><script src="/editor/linked-scroll.js"></script><script src="/editor/adapter.js"></script><script src="/editor/presence.js"></script><script src="/editor/review.js"></script><script src="/editor/workflow.js"></script></body></html>');
await writeFile('web/public/editor/index.html', html);
await copyFile('node_modules/jszip/dist/jszip.min.js', 'web/public/editor/jszip.min.js');
await copyFile('web/editor/adapter.js', 'web/public/editor/adapter.js');
await copyFile('web/editor/presence.js', 'web/public/editor/presence.js');
await copyFile('web/editor/review.js', 'web/public/editor/review.js');
await copyFile('web/editor/adapter.css', 'web/public/editor/adapter.css');
await copyFile('web/editor/prompt.js', 'web/public/editor/prompt.js');
await copyFile('web/editor/providers.js', 'web/public/editor/providers.js');
await copyFile('web/editor/linked-scroll.js', 'web/public/editor/linked-scroll.js');
await copyFile('web/editor/workflow.js', 'web/public/editor/workflow.js');
await copyFile('web/src/workflow-diff.js', 'web/public/editor/workflow-diff.js');
