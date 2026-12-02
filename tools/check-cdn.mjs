#!/usr/bin/env node
// 2026-12-02 보안점검 발견 5 — CSP script-src 가 unpkg·esm.sh 호스트 전체를 허용하고 있었다(XSS 한 번이면 CSP 우회).
// React·DOMPurify 는 vendor/, Tiptap 은 dist/editor.js 로 자체 호스팅한다. HTML 어디에도 외부 CDN 스크립트가 다시 들어오면 막는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'tools', 'workers', 'rules', 'docs', 'design', '.superpowers', '.wrangler', 'dist', 'vendor']);
// 스크립트만 본다 — 글꼴·스타일의 jsdelivr(styles.css @font-face)는 실행 권한이 없어 범위 밖이다.
const CDN = /<script[^>]+src=["']?(https?:)?\/\/|\bfrom\s+["'](https?:)?\/\/|\bimport\(\s*["'](https?:)?\/\/|modulepreload[^>]+href=["'](https?:)?\/\/|script-src[^;]*https?:\/\//;
const bad = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html')) {
      fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => { if (CDN.test(line)) bad.push(`${path.relative(ROOT, p)}:${i + 1}`); });
    }
  }
};
walk(ROOT);
if (bad.length) { console.log(`❌ 외부 CDN 참조 ${bad.length}곳 — 자체 호스팅(vendor/·dist/)으로 바꿀 것:\n  ${bad.slice(0, 8).join('\n  ')}${bad.length > 8 ? '\n  …' : ''}`); process.exit(1); }
console.log('✅ HTML 에 외부 CDN 스크립트 없음');
