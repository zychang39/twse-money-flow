/** Vite 外掛（M10，2026-12-27）：首頁的程式延後執行（啟動時不佔住主執行緒），但跟主程式同時下載，不多等一趟網路。 */
import type { OutputBundle, OutputChunk } from 'rolldown';
import type { Plugin } from 'vite';

/** 首頁要用、而且主程式沒有直接帶到的分塊 */
export function homeChunks(bundle: OutputBundle, home = 'src/pages/Tonight.tsx'): string[] {
  const chunks = Object.values(bundle).filter((x): x is OutputChunk => x.type === 'chunk');
  const by = new Map(chunks.map((c) => [c.fileName, c]));
  const deps = (start: OutputChunk | undefined): Set<string> => {
    const seen = new Set<string>();
    const walk = (c: OutputChunk | undefined) => { if (!c || seen.has(c.fileName)) return; seen.add(c.fileName); c.imports.forEach((f) => walk(by.get(f))); };
    walk(start);
    return seen;
  };
  const main = deps(chunks.find((c) => c.isEntry));
  return [...deps(chunks.find((c) => c.facadeModuleId?.endsWith(home)))].filter((f) => !main.has(f));
}

export function pagePreload(): Plugin {
  return {
    name: 'page-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => ({ html, tags: homeChunks((ctx.bundle ?? {}) as OutputBundle).map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: '', href: `./${f}` }, injectTo: 'head' as const })) }),
    },
  };
}
