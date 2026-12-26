/**
 * 由 schema/data.json 產生前端型別 src/data/schema.gen.ts（M6，2026-12-27）。
 * 用法：npm run gen:types（寫檔）；npm run gen:types -- --check（內容不同就失敗，CI 用）。
 * 只支援這份 schema 用到的寫法；遇到不認得的直接報錯，不猜。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../schema/data.json', import.meta.url));
const OUT = fileURLToPath(new URL('../src/data/schema.gen.ts', import.meta.url));

const lit = (v) => (typeof v === 'string' ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : String(v));
const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : lit(k));
const doc = (s, pad) => {
  if (!s.description) return '';
  const lines = s.description.split('\n');
  return lines.length === 1 ? `${pad}/** ${lines[0]} */\n` : `${pad}/**\n${lines.map((l) => `${pad} * ${l}`).join('\n')}\n${pad} */\n`;
};
const wrap = (t) => (/[|&]/.test(t) && !/^[[{(].*[\]})]$/.test(t) ? `(${t})` : t);

export function typeOf(s, pad = '') {
  if (s.$ref) return s.$ref.split('/').pop();
  if (s['x-ts']) return s['x-ts'];
  if (s.enum) return s.enum.map(lit).join(' | ');
  if (s.anyOf) return s.anyOf.map((x) => typeOf(x, pad)).join(' | ');
  if (s.allOf) return s.allOf.map((x) => wrap(typeOf(x, pad))).join(' & ');
  if (Array.isArray(s.type)) return s.type.map((t) => typeOf({ ...s, type: t }, pad)).join(' | ');
  if (s.type === 'array') return s.prefixItems ? `[${s.prefixItems.map((x, i) => (i < (s.minItems ?? 0) ? typeOf(x, pad) : `(${typeOf(x, pad)})?`)).join(', ')}]` : `${wrap(typeOf(s.items, pad))}[]`;
  if (s.type === 'object') {
    const props = Object.entries(s.properties ?? {});
    const rest = s.additionalProperties;
    if (!props.length && rest && typeof rest === 'object') {
      const r = `Record<string, ${typeOf(rest, pad)}>`;
      return s['x-partial'] ? `Partial<${r}>` : r; // x-partial：不是每個鍵都有
    }
    const p = `${pad}  `;
    const lines = props.map(([k, v]) => `${doc(v, p)}${p}${key(k)}${s.required?.includes(k) ? '' : '?'}: ${typeOf(v, p)};`);
    if (rest && typeof rest === 'object') lines.push(`${p}[key: string]: ${typeOf(rest, p)};`);
    return `{\n${lines.join('\n')}\n${pad}}`;
  }
  if (['string', 'number', 'boolean', 'null'].includes(s.type)) return s.type;
  if (Object.keys(s).filter((k) => k !== 'description').length === 0) return 'unknown';
  throw new Error(`schema 有不支援的寫法：${JSON.stringify(s).slice(0, 200)}`);
}

export function generate(schema) {
  const out = ['/* 自動產生，不要手改：來源是 schema/data.json，執行 npm run gen:types。 */', ''];
  for (const [name, s] of Object.entries(schema.$defs)) {
    const t = typeOf(s);
    out.push(`${doc(s, '')}${t.startsWith('{') && t.endsWith('}') && !s.allOf ? `export interface ${name} ${t}` : `export type ${name} = ${t};`}`, '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = generate(JSON.parse(readFileSync(SRC, 'utf8')));
  if (process.argv.includes('--check')) {
    let cur = '';
    try { cur = readFileSync(OUT, 'utf8'); } catch { /* 還沒產生過 */ }
    if (cur !== text) { console.error('src/data/schema.gen.ts 跟 schema/data.json 不一致：請執行 npm run gen:types'); process.exit(1); }
  } else writeFileSync(OUT, text);
}
