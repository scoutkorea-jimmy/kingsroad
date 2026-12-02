#!/usr/bin/env node
// D1 백업 — 원격 데이터베이스 전체를 JSON 으로 내려받는다. (v00.294.006)
//
// 왜 필요한가:
//   게시글 86편 · 칼럼 72편 · 회원 · 예약이 전부 Cloudflare D1 안에만 있다.
//   지금까지 이 저장소에는 백업 수단이 없었다. 실수로 지운 행 하나를 되살릴 방법도,
//   "어제는 어땠나" 를 확인할 방법도 없다는 뜻이다.
//   읽기 전용이라 운영에 아무 영향을 주지 않는다.
//
// 사용법:
//   node tools/backup-d1.mjs                 → 외장 스틱에 **암호화**해 저장 (기본, 2026-12-02 —)
//                                              /Volumes/Slave_Stick/03.BGNJ/backups-d1/d1-YYYY-MM-DD-HHMM.tar.gz.enc
//   node tools/backup-d1.mjs --plain --out <경로>   → 옛 방식(평문 JSON 폴더). 임시 확인용으로만, 끝나면 지울 것
//   node tools/backup-d1.mjs --tables posts,comments   → 일부 테이블만
//
// 암호: 로그인 키체인 항목 `bgnj-d1-backup` (security find-generic-password -s bgnj-d1-backup -w).
// 복원: security find-generic-password -s bgnj-d1-backup -w | \
//         openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass stdin -in <파일.enc> | tar -xzf - -C <빈 폴더>
// 왜 암호화인가 — 결과물에 회원 이메일·전화·주소·비밀번호 해시가 있다. 2026-12-02 보안점검(발견 13)까지 Desktop 에 평문으로 쌓여 있었다.
//
// 전제: workers/ 에서 wrangler 로그인이 되어 있어야 한다 (npx wrangler whoami 로 확인). 스틱이 없으면 실패하고 아무것도 남기지 않는다.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync, existsSync, appendFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKERS = join(ROOT, 'workers');
const DB = 'banginoja-db';
const ENC_DIR = '/Volumes/Slave_Stick/03.BGNJ/backups-d1';
const KEYCHAIN_SERVICE = 'bgnj-d1-backup';

const argOf = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
};

// wrangler 는 JSON 앞에 배너를 찍는다 — 첫 '[' 부터 잘라내 파싱한다.
const query = (sql) => {
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', DB, '--remote', '--command', sql, '--json'],
    { cwd: WORKERS, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const i = out.indexOf('[');
  if (i < 0) throw new Error(`wrangler 응답에서 JSON 을 찾지 못했습니다:\n${out.slice(0, 400)}`);
  const parsed = JSON.parse(out.slice(i));
  return parsed[0]?.results ?? [];
};

const stamp = () => {
  // 실행 시각을 파일명에 쓴다. KST 기준.
  const d = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
};

const main = () => {
  let tmpRoot = null;
  process.on('SIGINT', () => { if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true }); process.exit(130); });
  const plain = process.argv.includes('--plain');
  const tag = `d1-${stamp()}`;
  if (plain && !argOf('--out')) { console.error('--plain 에는 --out <경로> 가 필요합니다(평문은 저장소 안에 두지 않는다).'); process.exit(2); }
  if (!plain && !existsSync(ENC_DIR)) { console.error(`암호화 백업 폴더가 없습니다: ${ENC_DIR} — 스틱을 꽂았는지 확인하세요.`); process.exit(2); }
  let pass = '';
  if (!plain) {
    try { pass = execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], { encoding: 'utf8' }).trim(); }
    catch { console.error(`키체인 항목 ${KEYCHAIN_SERVICE} 을 읽지 못했습니다.`); process.exit(2); }
  }
  if (!plain) tmpRoot = mkdtempSync(join(tmpdir(), 'bgnj-d1-'));
  const outDir = plain ? argOf('--out') : join(tmpRoot, tag);
  try {
  const only = (argOf('--tables') || '').split(',').map((s) => s.trim()).filter(Boolean);

  console.error(`[backup-d1] ${DB} (remote) → ${plain ? outDir : ENC_DIR + '/' + tag + '.tar.gz.enc'}`);

  let tables = query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;")
    .map((r) => r.name)
    // sqlite 내부 테이블과 Cloudflare 내부 KV 는 복원 대상이 아니다.
    .filter((n) => !n.startsWith('sqlite_') && n !== '_cf_KV');
  if (only.length) tables = tables.filter((t) => only.includes(t));

  mkdirSync(outDir, { recursive: true });

  const manifest = { database: DB, takenAt: new Date().toISOString(), tables: {} };
  let total = 0;
  let failed = 0;

  for (const t of tables) {
    try {
      const rows = query(`SELECT * FROM "${t}";`);
      writeFileSync(join(outDir, `${t}.json`), JSON.stringify(rows, null, 2) + '\n');
      manifest.tables[t] = rows.length;
      total += rows.length;
      console.error(`  · ${t.padEnd(24)} ${String(rows.length).padStart(6)} 행`);
    } catch (err) {
      // 한 테이블이 실패해도 나머지는 받는다. 다만 조용히 넘기지 않는다.
      failed += 1;
      manifest.tables[t] = { error: String(err.message || err).slice(0, 300) };
      console.error(`  · ${t.padEnd(24)} ✗ 실패 — ${String(err.message || err).split('\n')[0]}`);
    }
  }

  writeFileSync(join(outDir, '_manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  let where = outDir;
  if (!plain) {
    // tar+gzip → AES-256-CBC(PBKDF2 20만회). 암호는 환경변수로만 넘긴다(인자로 주면 ps 에 보인다; stdin 은 tar 스트림이 쓴다). 임시 평문은 항상 지운다.
    const enc = join(ENC_DIR, `${tag}.tar.gz.enc`);
    try {
      const envp = { ...process.env, BGNJ_BACKUP_PASS: pass };
      execFileSync('bash', ['-o', 'pipefail', '-c', `tar -czf - -C "${dirname(outDir)}" "${tag}" | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BGNJ_BACKUP_PASS -out "${enc}"`],
        { env: envp, stdio: ['ignore', 'ignore', 'inherit'] });
      // 쓴 것을 바로 풀어 본다 — tar 가 중간에 죽어도 openssl 은 성공으로 끝나기 때문(2026-12-02 리뷰).
      const listed = execFileSync('bash', ['-o', 'pipefail', '-c', `openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BGNJ_BACKUP_PASS -in "${enc}" | tar -tzf - | wc -l`],
        { env: envp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
      if (Number(listed) < tables.length) throw new Error(`암호화 사본 검증 실패: 목록 ${listed}개 < 표 ${tables.length}개`);
      const sha = execFileSync('shasum', ['-a', '256', enc], { encoding: 'utf8' }).slice(0, 64);
      appendFileSync(join(ENC_DIR, 'MANIFEST.tsv'), `${new Date().toISOString()}\t${sha}\t${tables.length - failed} tables ${total} rows\t${statSync(enc).size} bytes\n`);
      where = `${enc} (sha256 ${sha.slice(0, 12)}…)`;
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }
  console.error(`\n${failed ? '⚠' : '✅'} ${tables.length - failed}/${tables.length} 테이블 · 총 ${total} 행 → ${where}`);
  if (failed) {
    console.error('실패한 테이블이 있습니다 — _manifest.json 의 error 를 확인하세요.');
    process.exit(1);
  }
  } finally {
    if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true }); // 어떤 경로로 끝나도 임시 평문은 지운다
  }
};

main();
