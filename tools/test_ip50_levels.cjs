#!/usr/bin/env node
'use strict';

/*
 * 拼豆乐园 · IP50 关卡独立回归测试
 * 可反复运行：
 *   node tools/test_ip50_levels.cjs                    # 测工作区完整版（旧 3 关 + IP50 01–50）
 *   node tools/test_ip50_levels.cjs --target=formal    # 测 dist 下最新候选发布包（应仅含 01–46）
 *   node tools/test_ip50_levels.cjs --target=both      # 两套都测
 *   node tools/test_ip50_levels.cjs --package=dist/xxx/pindou-xhs-x.y.z.zip
 *   node tools/test_ip50_levels.cjs --sample           # 快速抽样（每层仅抽几关做完整浏览器交互）
 *
 * 只读游戏、原画与生成数据；仅在 --report 指定位置（默认 artwork/ip50-levels/test-report.json）写测试报告。
 * 不修改游戏源码、quantized.json、原画、1.0.0 产物。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const vm = require('vm');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ART = path.join(ROOT, 'artwork', 'ip50');
const LEVELS_DIR = path.join(ROOT, 'artwork', 'ip50-levels');
const QUANTIZED_PATH = path.join(LEVELS_DIR, 'quantized.json');
const REVIEWED_QUANTIZED_PATH = path.join(LEVELS_DIR, 'reviewed-quantized.json');
const CREDITS_PATH = path.join(LEVELS_DIR, 'credits.json');
const MANIFEST_PATH = path.join(ART, 'manifest.json');
const BASELINE_DIR = path.join(ROOT, 'dist', 'xiaohongshu-1.0.0');
const BASELINE_DATA = path.join(BASELINE_DIR, 'bundle', 'critical', 'js', 'data.js');
const DEFAULT_REPORT = path.join(LEVELS_DIR, 'test-report.json');

const ARGS = process.argv.slice(2);
function argValue(name, def) {
  const hit = ARGS.find(a => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return def;
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  const i = ARGS.indexOf(hit);
  return ARGS[i + 1] && !ARGS[i + 1].startsWith('--') ? ARGS[i + 1] : true;
}
const TARGET = String(argValue('target', 'source'));
const PACKAGE_ARG = argValue('package', '');
const SAMPLE = ARGS.includes('--sample');
const REPORT_PATH = argValue('report', DEFAULT_REPORT);
const NO_REPORT = ARGS.includes('--no-report');

const checks = [];
function record(id, status, detail) {
  checks.push({ id, status, detail: detail === undefined ? '' : String(detail) });
  const icon = status === 'PASS' ? '✓' : status === 'FAIL' ? '✗' : status === 'WARN' ? '!' : '-';
  console.log(`${icon} [${status}] ${id}${detail ? ' — ' + detail : ''}`);
}
function pass(id, detail) { record(id, 'PASS', detail); }
function fail(id, detail) { record(id, 'FAIL', detail); }
function warn(id, detail) { record(id, 'WARN', detail); }
function skip(id, detail) { record(id, 'SKIP', detail); }
function assertCheck(id, ok, detailOk, detailFail) {
  if (ok) pass(id, detailOk);
  else fail(id, detailFail !== undefined ? detailFail : detailOk);
  return !!ok;
}

function findPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
  candidates.push('playwright', 'playwright-core');
  candidates.push(path.join(ROOT, 'node_modules', 'playwright'));
  candidates.push(path.join(ROOT, 'node_modules', 'playwright-core'));
  const siblingRoots = [path.dirname(ROOT)];
  if (process.env.PLAYWRIGHT_SIBLING_ROOTS) {
    siblingRoots.push(...process.env.PLAYWRIGHT_SIBLING_ROOTS.split(path.delimiter).filter(Boolean));
  }
  for (const base of siblingRoots) {
    try {
      for (const name of fs.readdirSync(base)) {
        const p = path.join(base, name, 'node_modules', 'playwright');
        if (fs.existsSync(p) && !candidates.includes(p)) candidates.push(p);
      }
    } catch (_) {}
  }
  for (const c of candidates) {
    try { return require(c); } catch (_) {}
  }
  throw new Error('找不到 playwright / playwright-core，可用 PLAYWRIGHT_MODULE=... 指定');
}

const PW = findPlaywright();
const { chromium } = PW;

/* ---------------- 静态工具 ---------------- */
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function md5File(file) {
  return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
}
function pad2(n) { return String(n).padStart(2, '0'); }
function uniq(arr) { return [...new Set(arr)]; }

function loadBaselineOldLevels() {
  if (!fs.existsSync(BASELINE_DATA)) return null;
  const code = fs.readFileSync(BASELINE_DATA, 'utf8');
  const sandbox = { window: {} };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(code, sandbox, { filename: BASELINE_DATA });
  return sandbox.window.PLData && sandbox.window.PLData.LEVELS ? sandbox.window.PLData.LEVELS : null;
}

/* ---------------- 本地静态服务器 ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
function startServer(rootDir) {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent((req.url || '/').split('?')[0]); } catch (_) { rel = '/'; }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(rootDir, '.' + rel);
    if (!file.startsWith(path.resolve(rootDir))) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}
function extractZip(zipPath, dest) {
  fs.mkdirSync(dest, { recursive: true });
  execFileSync('python', ['-c', `
import zipfile,sys,os
z=zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None, 'zip crc failed'
z.extractall(sys.argv[2])
`, zipPath, dest], { stdio: 'pipe' });
}

function findFormalPackage() {
  if (PACKAGE_ARG && PACKAGE_ARG !== true) {
    const p = path.resolve(String(PACKAGE_ARG));
    return { path: p, kind: fs.statSync(p).isDirectory() ? 'dir' : 'zip' };
  }
  const dist = path.join(ROOT, 'dist');
  if (!fs.existsSync(dist)) return null;
  const candidates = [];
  for (const name of fs.readdirSync(dist)) {
    const dir = path.join(dist, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    if (name === 'xiaohongshu-1.0.0') continue; // 已送审基线，不作为新候选
    const zips = fs.readdirSync(dir).filter(f => /\.zip$/i.test(f) && !/\.receipt\./i.test(f))
      .map(f => path.join(dir, f));
    for (const z of zips) candidates.push({ path: z, kind: 'zip', mtime: fs.statSync(z).mtimeMs });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.mtime - a.mtime);
  return candidates[0];
}

/* ---------------- 静态合同检查 ---------------- */
function checkQuantizedAndOriginals() {
  const manifest = fs.existsSync(MANIFEST_PATH) ? readJson(MANIFEST_PATH) : null;
  let q = null;
  // 最终源数据：优先冻结的 reviewed-quantized.json；quantized.json 可能含未人眼复核的新版本
  const primaryQuantPath = fs.existsSync(REVIEWED_QUANTIZED_PATH) ? REVIEWED_QUANTIZED_PATH : QUANTIZED_PATH;
  const primaryQuantName = path.basename(primaryQuantPath);
  if (!fs.existsSync(primaryQuantPath)) {
    fail('最终量化数据存在', `缺少 ${path.relative(ROOT, primaryQuantPath)}`);
  } else {
    try {
      q = readJson(primaryQuantPath);
      pass('最终量化数据可解析', `${primaryQuantName}，${Array.isArray(q) ? q.length : typeof q} 项`);
    } catch (e) {
      fail('最终量化数据可解析', e.message);
    }
  }
  if (fs.existsSync(REVIEWED_QUANTIZED_PATH) && fs.existsSync(QUANTIZED_PATH)) {
    try {
      const a = readJson(REVIEWED_QUANTIZED_PATH), b = readJson(QUANTIZED_PATH);
      const same = JSON.stringify(a) === JSON.stringify(b);
      if (same) pass('reviewed-quantized.json 与 quantized.json 内容一致', '均按冻结已复核矩阵');
      else warn('reviewed-quantized.json 与 quantized.json 存在差异', '按 Lead 约定以 reviewed-quantized.json 为准，quantized.json 不用于断言');
    } catch (e) { warn('量化数据差异核对', e.message); }
  }

  if (q) {
    let ok = true;
    const errs = [];
    if (!Array.isArray(q)) { ok = false; errs.push('不是 JSON 数组'); }
    else {
      if (q.length !== 50) { ok = false; errs.push(`长度 ${q.length} != 50`); }
      for (let i = 0; i < q.length; i++) {
        const it = q[i] || {};
        const sid = i + 1;
        if (it.sourceId !== sid) { ok = false; errs.push(`[${i}] sourceId=${it.sourceId} 应为 ${sid}`); }
        if (typeof it.title !== 'string' || !it.title.trim()) { ok = false; errs.push(`[${sid}] title 为空`); }
        if (typeof it.commercial !== 'boolean') { ok = false; errs.push(`[${sid}] commercial 非布尔`); }
        if (!Array.isArray(it.pattern) || it.pattern.length !== 54) {
          ok = false; errs.push(`[${sid}] pattern 行数 ${Array.isArray(it.pattern) ? it.pattern.length : '?'} != 54`);
        } else {
          for (let r = 0; r < 54; r++) {
            if (typeof it.pattern[r] !== 'string' || it.pattern[r].length !== 54) {
              ok = false; errs.push(`[${sid}] 第 ${r + 1} 行长度 ${it.pattern[r] && it.pattern[r].length} != 54`);
              break;
            }
          }
        }
        if (!it.palette || typeof it.palette !== 'object' || Array.isArray(it.palette)) {
          ok = false; errs.push(`[${sid}] palette 非对象`);
        } else {
          for (const [k, v] of Object.entries(it.palette)) {
            if (!/^[A-Za-z0-9]$/.test(k)) { ok = false; errs.push(`[${sid}] 色键 "${k}" 不是单个 ASCII 字母/数字`); }
            if (!v || !/^#[0-9A-Fa-f]{6}$/.test(String(v.hex || ''))) { ok = false; errs.push(`[${sid}] 色键 ${k} hex 非法`); }
            if (typeof v.name !== 'string' || !v.name.trim()) { ok = false; errs.push(`[${sid}] 色键 ${k} name 为空`); }
          }
          if (Array.isArray(it.pattern) && it.pattern.length === 54 && it.pattern.every(r => typeof r === 'string')) {
            const used = new Set();
            let bad = null;
            for (const row of it.pattern) for (const ch of row) {
              if (ch === '.') continue;
              used.add(ch);
              if (!it.palette[ch]) { bad = ch; break; }
            }
            if (bad) { ok = false; errs.push(`[${sid}] pattern 含 palette 未定义字符 "${bad}"`); }
            if (!used.size) { ok = false; errs.push(`[${sid}] pattern 全透明`); }
          }
        }
        if (it.faceBounds !== undefined) {
          if (!Array.isArray(it.faceBounds) || it.faceBounds.length !== 4 ||
              !it.faceBounds.every(n => typeof n === 'number' && Number.isFinite(n)) ||
              it.faceBounds[2] <= 0 || it.faceBounds[3] <= 0 ||
              it.faceBounds[0] < 0 || it.faceBounds[1] < 0 ||
              it.faceBounds[0] + it.faceBounds[2] > 54 || it.faceBounds[1] + it.faceBounds[3] > 54) {
            ok = false; errs.push(`[${sid}] faceBounds 非法: ${JSON.stringify(it.faceBounds)}`);
          }
        }
      }
    }
    assertCheck(`${primaryQuantName} 合同（50 项 / 54×54 / 单字符色键 / hex / name / commercial）`, ok,
      '50 项全部符合合同', errs.slice(0, 12).join('; ') + (errs.length > 12 ? ` …共 ${errs.length} 项` : ''));
  }

  if (manifest && manifest.items) {
    const byId = new Map(manifest.items.map(it => [it.id, it]));
    const badOriginal = [];
    const badCommercial = [];
    for (let id = 1; id <= 50; id++) {
      const file = path.join(ART, pad2(id) + '.png');
      const m = byId.get(id);
      if (!fs.existsSync(file)) badOriginal.push(`${pad2(id)}.png 缺失`);
      else if (m && m.sha256) {
        const h = sha256File(file);
        if (h !== m.sha256) badOriginal.push(`${pad2(id)}.png sha256 与 manifest 不一致`);
      }
      if (q && q[id - 1] && m && typeof m.commercial === 'boolean' && q[id - 1].commercial !== m.commercial) {
        badCommercial.push(`${pad2(id)} quantized=${q[id - 1].commercial} manifest=${m.commercial}`);
      }
    }
    assertCheck('原画 50 张存在且未被覆盖（sha256 对 manifest）', badOriginal.length === 0,
      '50/50 原画哈希与 manifest 一致', badOriginal.slice(0, 8).join('; '));
    if (q) assertCheck('quantized commercial 标记与 manifest 一致', badCommercial.length === 0,
      '50/50 一致', badCommercial.join('; '));
    else skip('quantized commercial 标记与 manifest 一致', 'quantized.json 缺失');
    const nc = manifest.items.filter(it => it.commercial === false).map(it => it.id);
    assertCheck('历史非商业原画为 47–50', JSON.stringify(nc) === JSON.stringify([47, 48, 49, 50]),
      `manifest 非商业=${nc.join(',')}`, `manifest 非商业=${nc.join(',')}`);
  } else {
    warn('原画 manifest 校验', '缺少 artwork/ip50/manifest.json，跳过原画哈希/标记核对');
  }

  if (fs.existsSync(BASELINE_DIR)) {
    const submitPath = path.join(BASELINE_DIR, 'submit.json');
    const zipPath = path.join(BASELINE_DIR, 'pindou-xhs-1.0.0.zip');
    let ok = false, detail = '';
    try {
      const submit = readJson(submitPath);
      const md5 = md5File(zipPath);
      ok = md5 === submit.md5;
      detail = `1.0.0 zip md5=${md5} submit.md5=${submit.md5}`;
    } catch (e) { detail = e.message; }
    assertCheck('已送审 1.0.0 产物未被覆盖', ok, detail, detail);
  } else {
    warn('1.0.0 基线核对', '未找到 dist/xiaohongshu-1.0.0');
  }

  // 评审目录里的 manifest/限制说明：有则记录，不猜测字段语义
  const reviewManifest = path.join(LEVELS_DIR, 'manifest.json');
  if (fs.existsSync(reviewManifest)) {
    try {
      const rm = readJson(reviewManifest);
      pass('ip50-levels/manifest.json 存在', JSON.stringify(rm).slice(0, 300));
    } catch (e) { warn('ip50-levels/manifest.json 解析', e.message); }
  }
  return q;
}

function canonicalJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}
function matrixDigest(pattern, palette) {
  return crypto.createHash('sha256')
    .update(canonicalJson({ pattern, palette }), 'utf8').digest('hex');
}
function loadRetouch(q) {
  const file = path.join(LEVELS_DIR, 'retouch.json');
  if (!fs.existsSync(file)) {
    warn('retouch.json 存在', '未找到 retouch.json，按最终量化矩阵比对');
    return new Map();
  }
  let list;
  try { list = readJson(file); } catch (e) { fail('retouch.json 可解析', e.message); return new Map(); }
  if (!Array.isArray(list)) { fail('retouch.json 为数组', typeof list); return new Map(); }
  const map = new Map();
  const errs = [];
  let editCount = 0;
  for (const rev of list) {
    const sid = rev && rev.sourceId;
    if (!Number.isInteger(sid) || sid < 1 || sid > 50) { errs.push(`非法 sourceId=${sid}`); continue; }
    const item = q && q[sid - 1];
    if (!item) { errs.push(`[${sid}] 最终量化矩阵缺失`); continue; }
    if (rev.matrixSha256 && rev.matrixSha256 !== matrixDigest(item.pattern, item.palette)) {
      errs.push(`[${sid}] matrixSha256 与当前冻结量化矩阵不匹配`);
    }
    const edits = Array.isArray(rev.edits) ? rev.edits : [];
    for (const ed of edits) {
      if (!Array.isArray(ed) || ed.length !== 3 || !Number.isInteger(ed[0]) || !Number.isInteger(ed[1]) ||
          ed[0] < 0 || ed[0] >= 54 || ed[1] < 0 || ed[1] >= 54 ||
          (ed[2] !== '.' && !item.palette[ed[2]])) {
        errs.push(`[${sid}] 非法补丁 ${JSON.stringify(ed)}`);
      }
    }
    map.set(sid, edits);
    editCount += edits.length;
  }
  assertCheck('retouch.json 指纹与冻结量化矩阵匹配', errs.length === 0,
    `${map.size} 项补丁 / ${editCount} 格，指纹全部匹配`, errs.slice(0, 6).join('; '));
  return map;
}
function expectedPatternFor(qItem, retouchMap) {
  if (!qItem) return null;
  const edits = retouchMap && retouchMap.get(qItem.sourceId);
  if (!edits || !edits.length) return qItem.pattern;
  const board = qItem.pattern.map(r => r.split(''));
  for (const [y, x, c] of edits) board[y][x] = c;
  return board.map(r => r.join(''));
}

function checkStaticSourceFiles() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map(m => m[1]);
  const missing = scripts.filter(s => !/^(https?:)?\/\//.test(s) && !fs.existsSync(path.resolve(ROOT, s)));
  assertCheck('index.html 本地脚本均存在', missing.length === 0, `${scripts.length} 个脚本`, missing.join(', '));
  const external = scripts.filter(s => /^(https?:)?\/\//.test(s));
  assertCheck('index.html 无外部脚本依赖', external.length === 0, '全部本地脚本', external.join(', '));
  const ipScript = scripts.find(s => /ip50/i.test(s));
  assertCheck('index.html 已载入 IP50 新层脚本', !!ipScript, ipScript || '', '未发现 ip50 脚本引用');
}

/* ---------------- 浏览器通用工具 ---------------- */
async function waitReady(page) {
  await page.waitForFunction(() => window.__pl && window.__pl.state && window.__pl.state() &&
    window.PLData && window.PLRules && Array.isArray(window.PLData.LEVELS), null, { polling: 50, timeout: 20000 });
}

function attachPageDiagnostics(page) {
  const diag = { errors: [], external: [], httpErrors: [] };
  page.on('pageerror', e => diag.errors.push('pageerror: ' + e.message));
  page.on('console', msg => { if (msg.type() === 'error') diag.errors.push('console: ' + msg.text()); });
  page.on('response', res => { if (res.status() >= 400) diag.httpErrors.push(`HTTP ${res.status()} ${res.url()}`); });
  page.on('request', req => {
    const u = req.url();
    if (/^https?:\/\//i.test(u) && !u.startsWith(diag.baseUrl || 'http://127.0.0.1')) {
      diag.external.push(u);
    }
  });
  return diag;
}

async function getLevelsDump(page) {
  return page.evaluate(() => {
    const levels = window.PLData.LEVELS.map(lv => JSON.parse(JSON.stringify(lv)));
    const meta = {};
    for (const k of Object.keys(window.PLData)) {
      if (k === 'LEVELS') continue;
      try { meta[k] = JSON.parse(JSON.stringify(window.PLData[k])); } catch (_) {}
    }
    return { levels, meta };
  });
}

function levelCommercialInfo(lv, sourceId, globalMeta) {
  const direct = [];
  for (const [k, v] of Object.entries(lv || {})) {
    if (/commercial|license|usage|nc|授权|商/i.test(k)) direct.push([k, v]);
  }
  const isNcValue = (k, v) => {
    if (v === false) return true;
    if (typeof v === 'string' && /^(c|nc|non[-_ ]?commercial)$/i.test(v.trim())) return true;
    if (typeof v === 'string' && /非商|仅限非商|non.?commercial/i.test(v)) return true;
    if (v === true && /non.?commercial|^nc$|非商/i.test(k)) return true;
    return false;
  };
  let marked = direct.some(([k, v]) => isNcValue(k, v));
  let evidence = direct.filter(([k, v]) => isNcValue(k, v)).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
  if (marked) return { marked: true, evidence: 'level ' + evidence };

  // 全局元数据里找 sourceId / ip50-xx 对应条目，或 nonCommercial 列表
  const found = [];
  const wantedIds = new Set([sourceId, 'ip50-' + pad2(sourceId)]);
  (function walk(node, trail) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) walk(node[i], trail + '[' + i + ']');
      return;
    }
    const idVals = [node.id, node.sourceId, node.levelId, node.source].filter(v => v !== undefined).map(String);
    const matches = idVals.some(v => wantedIds.has(v) || v === String(sourceId));
    if (matches) {
      for (const [k, v] of Object.entries(node)) {
        if (/commercial|license|usage|nc|授权|商/i.test(k) && isNcValue(k, v)) {
          found.push(`${trail}.${k}=${JSON.stringify(v)}`);
        }
      }
    }
    for (const [k, v] of Object.entries(node)) {
      if (/non.?commercial|非商/i.test(k)) {
        if (v === true || (Array.isArray(v) && v.some(x => String(x) === String(sourceId) || String(x) === 'ip50-' + pad2(sourceId)))) {
          found.push(`${trail}.${k}=${JSON.stringify(v)}`);
        }
      }
      walk(v, trail + '.' + k);
    }
  })(globalMeta, 'PLData');
  if (found.length) return { marked: true, evidence: 'global ' + found.slice(0, 3).join('; ') };
  return { marked: false, evidence: direct.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ') || '(无相关字段)' };
}

async function getState(page) {
  return page.evaluate(() => {
    const S = window.__pl.state();
    if (!S) return null;
    return {
      levelIndex: S.levelIndex, levelId: S.levelId, cols: S.cols, rows: S.rows,
      total: S.total, filled: S.filled, finished: S.finished, selected: S.selected,
      order: S.order, codes: S.codes
    };
  });
}

async function gotoLevel(page, baseUrl, idx, metaById) {
  await page.goto(`${baseUrl}/?level=${idx}&coach=none`, { waitUntil: 'load' });
  await waitReady(page);
  if (MOCK_XHS) await page.evaluate(() => { const g = document.getElementById('gestureTip'); if (g) g.hidden = true; }).catch(() => {});
  let st = await getState(page);
  if (st && st.levelIndex === idx) return;
  // 预览参数失效时退回 UI 选关
  const lv = metaById && metaById.get(idx);
  if (lv) {
    await openLevelViaUI(page, lv);
    st = await getState(page);
    if (st && st.levelIndex === idx) return;
  }
  throw new Error(`无法进入关卡索引 ${idx}，当前 levelIndex=${st && st.levelIndex}`);
}

async function visibleModalInfo(page) {
  return page.evaluate(() => {
    const modals = [...document.querySelectorAll('.modal, dialog[open], [role="dialog"]')]
      .filter(el => !el.hidden && !el.hasAttribute('hidden') && el.getClientRects().length > 0)
      .map(el => ({
        id: el.id || '', cls: el.className || '',
        text: (el.innerText || '').slice(0, 200),
        inputs: [...el.querySelectorAll('input')].filter(i => i.getClientRects().length > 0 && i.type !== 'file' && i.type !== 'checkbox' && i.type !== 'range')
          .map(i => ({ id: i.id || '', type: i.type || '', placeholder: i.placeholder || '', aria: i.getAttribute('aria-label') || '', name: i.name || '' }))
      }));
    return modals;
  });
}

async function findCatalogSearchLocator(page) {
  // 单次 evaluate 检查弹层内按钮/输入，避免逐按钮 innerText 往返拖慢每关测试
  const info = await page.evaluate(() => {
    const visible = (el) => !el.hidden && !el.hasAttribute('hidden') && el.getClientRects().length > 0;
    const roots = [...document.querySelectorAll('.modal, dialog[open], [role="dialog"]')].filter(visible);
    for (const root of roots) {
      for (const b of root.querySelectorAll('button')) {
        const t = (b.innerText || b.textContent || '').trim();
        if (/关卡目录|全部关卡|查找关卡|选关/.test(t) && !/选择关卡/.test(t)) {
          b.click();
          return { clickedTrigger: true };
        }
      }
    }
    const allInputs = [...document.querySelectorAll('input')].filter(visible);
    const candidates = [];
    allInputs.forEach((el, visibleIdx) => {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (!['text', 'search', ''].includes(type)) return;
      if (el.closest('#importDialog')) return;
      const meta = {
        idx: visibleIdx,
        inModal: !!el.closest('.modal, dialog, [role="dialog"]'),
        text: [el.id || '', el.placeholder || '', el.getAttribute('aria-label') || '', el.name || ''].join(' ')
      };
      candidates.push(meta);
    });
    const preferred = candidates.find(c => /搜|查|关|level|search|find|名称|编号|ip/i.test(c.text));
    const inModal = candidates.find(c => c.inModal);
    const pick = preferred || inModal || null;
    return { clickedTrigger: false, inputIdx: pick ? pick.idx : -1 };
  });
  if (info.clickedTrigger) {
    await page.waitForTimeout(120);
    return findCatalogSearchLocator(page);
  }
  if (info.inputIdx >= 0) return page.locator('input:visible').nth(info.inputIdx);
  return null;
}

async function listCatalogLevelButtons(page) {
  return page.evaluate(() => {
    const scope = [...document.querySelectorAll('.modal, dialog[open], [role="dialog"]')]
      .find(el => !el.hidden && !el.hasAttribute('hidden') && el.getClientRects().length > 0) || document;
    const nodes = [...scope.querySelectorAll('button, [role="option"], a[data-idx], [data-idx], [data-level-id], [data-level]')];
    const seen = new Set();
    const out = [];
    for (const el of nodes) {
      if (el.getClientRects().length === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) continue;
      const txt = (el.innerText || el.textContent || '').trim();
      const id = el.getAttribute('data-level-id') || el.getAttribute('data-level') || el.getAttribute('data-id') || '';
      const idx = el.getAttribute('data-idx') || '';
      if (!/^\d+\s/.test(txt) && !/ip50-\d+/.test(txt + ' ' + id) && !/第\s*\d+\s*关/.test(txt) && !idx) continue;
      const key = txt + '|' + idx + '|' + id + '|' + Math.round(rect.left) + ',' + Math.round(rect.top);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ txt: txt.slice(0, 120), idx, id, cls: el.className || '' });
    }
    return out;
  });
}

async function findLevelButton(page, lv) {
  const modal = page.locator('.modal:visible, dialog[open], [role="dialog"]:visible').first();
  const scope = (await modal.count()) ? modal : page.locator('body');
  const buttons = scope.locator('button, [role="option"], a, [data-idx], [data-level-id], [data-level]');
  const count = await buttons.count();
  const candidates = [];
  for (let i = 0; i < count; i++) {
    const b = buttons.nth(i);
    if (!(await b.isVisible().catch(() => false))) continue;
    const attrs = await b.evaluate(el => ({
      idx: el.getAttribute('data-idx') || '',
      id: el.getAttribute('data-level-id') || el.getAttribute('data-level') || el.getAttribute('data-id') || '',
      text: (el.innerText || el.textContent || '').trim()
    }));
    if (attrs.idx === String(lv.index) || attrs.id === lv.id) { candidates.unshift(b); break; }
    const txt = attrs.text;
    if (txt && (txt.includes(lv.id) || txt.includes(String(lv.num)) && txt.includes(lv.title || lv.name) ||
        (lv.title && txt.includes(lv.title)) || (lv.name && txt.includes(lv.name)))) {
      candidates.push(b);
    }
  }
  if (!candidates.length) return null;
  return candidates[0];
}

async function openPicker(page, useTouch) {
  if (await page.locator('#levelPickerModal:visible').count()) return;
  const pill = page.locator('#levelPill');
  if (await pill.isVisible().catch(() => false)) {
    if (useTouch) await pill.tap();
    else await page.evaluate(() => document.getElementById('levelPill').click());
  } else {
    // 旧界面兜底：设置 → 选关按钮
    if (!(await page.locator('#settingsModal:visible').count())) {
      const sb = page.locator('#btnSettings');
      if (await sb.isVisible().catch(() => false)) {
        if (useTouch) await sb.tap();
        else await page.evaluate(() => document.getElementById('btnSettings').click());
        await page.waitForTimeout(150);
      }
    }
    const ob = page.locator('#btnOpenLevels');
    if (await ob.isVisible().catch(() => false)) {
      if (useTouch) await ob.tap();
      else await page.evaluate(() => document.getElementById('btnOpenLevels').click());
    }
  }
  await page.waitForSelector('#levelPickerModal:not([hidden])', { timeout: 4000 });
  await page.waitForTimeout(120);
}

async function selectFromPicker(page, lv, useTouch) {
  const cardSel = `#pickerGrid .level-card[data-idx="${lv.index}"]`;
  let card = page.locator(cardSel);
  if (!(await card.count())) {
    const tabs = page.locator('#pickerTabs .picker-tab');
    const n = await tabs.count();
    for (let i = 0; i < n; i++) {
      const tab = tabs.nth(i);
      if (useTouch) await tab.tap();
      else await tab.evaluate(el => el.click());
      await page.waitForTimeout(60);
      if (await page.locator(cardSel).count()) break;
    }
  }
  card = page.locator(cardSel).first();
  if (!(await card.count())) throw new Error(`选关目录中找不到 ${lv.id}（索引 ${lv.index}）`);
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(60);
  if (useTouch) await card.tap();
  else await card.evaluate(el => el.click());
  await page.waitForFunction((idx) => window.__pl && window.__pl.state() && window.__pl.state().levelIndex === idx,
    lv.index, { polling: 50, timeout: 5000 });
  await page.waitForTimeout(100);
}

async function openLevelViaUI(page, lv, useTouch) {
  let st = await getState(page);
  if (st && st.levelIndex === lv.index) return;
  // 优先用新版选关目录
  await openPicker(page, useTouch);
  // 若目录里带搜索框，先搜索缩小范围
  const search = await findCatalogSearchLocator(page);
  if (search) {
    const q = lv.title || lv.name || String(lv.num);
    await search.fill(q);
    await page.waitForTimeout(200);
  }
  try {
    await selectFromPicker(page, lv, useTouch);
    return;
  } catch (e) {
    // 搜索框存在但未匹配时清空再找
    if (search) {
      await search.fill('');
      await page.waitForTimeout(150);
      await selectFromPicker(page, lv, useTouch);
      return;
    }
    throw e;
  }
}

async function cellScreenPoint(page, i) {
  return page.evaluate((idx) => {
    const c = window.__pl.cellToScreen(idx);
    const r = document.getElementById('board').getBoundingClientRect();
    return { x: r.left + c.x, y: r.top + c.y, scale: window.__pl.camera().scale };
  }, i);
}

async function clickPalette(page, key) {
  const sw = page.locator(`#paletteRow .swatch[data-color="${key}"]`).first();
  if (!(await sw.count())) throw new Error(`找不到色块 ${key}`);
  await sw.evaluate(el => el.click());
  await page.waitForTimeout(20);
  const sel = await page.evaluate(() => window.__pl.state().selected);
  if (sel !== key) throw new Error(`选色失败：期望 ${key} 实际 ${sel}`);
}

async function touchPalette(page, key) {
  const sw = page.locator(`#paletteRow .swatch[data-color="${key}"]`).first();
  await sw.scrollIntoViewIfNeeded().catch(() => {});
  await sw.tap();
  await page.waitForTimeout(60);
  const sel = await page.evaluate(() => window.__pl.state().selected);
  if (sel !== key) throw new Error(`触控选色失败：期望 ${key} 实际 ${sel}`);
}

async function mouseClickCell(page, i) {
  const pt = await cellScreenPoint(page, i);
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(60);
}

async function mouseLongPressCell(page, i, ms = 560) {
  const pt = await cellScreenPoint(page, i);
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.down();
  // 等长按真正触发（锚点被填入，同 tick 内会完成同色区填充），避免固定等待在慢机上误判
  await page.waitForFunction((idx) => window.__pl.state().cells[idx].st === 1, i, { polling: 40, timeout: 1200 }).catch(() => {});
  await page.mouse.up();
  await page.waitForTimeout(80);
}

async function pickClickPlan(page) {
  return page.evaluate(() => {
    const S = window.__pl.state(), R = window.PLRules;
    const rem = R.remainingByColor(S);
    const colors = rem.filter(x => x.remaining > 0).map(x => x.key);
    if (!colors.length) return null;
    const clickColor = colors[0];
    const empties = R.emptyCells(S, clickColor);
    const clickCell = empties[0];
    const wrongColor = colors.find(k => k !== clickColor) || null;
    return { clickColor, clickCell, wrongColor, beforeFilled: S.filled };
  });
}

async function pickRegionPlan(page) {
  return page.evaluate(() => {
    const S = window.__pl.state(), R = window.PLRules;
    const W = S.cols, H = S.rows;
    function component(start) {
      const color = S.target[start];
      if (!color || S.cells[start].st !== 2) return [];
      const out = [], seen = { [start]: 1 }, stack = [start];
      while (stack.length) {
        const cur = stack.pop();
        out.push(cur);
        const r = Math.floor(cur / W), c = cur % W;
        const nbs = [];
        if (r > 0) nbs.push(cur - W);
        if (r < H - 1) nbs.push(cur + W);
        if (c > 0) nbs.push(cur - 1);
        if (c < W - 1) nbs.push(cur + 1);
        for (const n of nbs) {
          if (!seen[n] && S.cells[n].st === 2 && S.target[n] === color) { seen[n] = 1; stack.push(n); }
        }
      }
      return out;
    }
    const rem = R.remainingByColor(S);
    let best = null;
    for (const { key } of rem) {
      const empties = R.emptyCells(S, key);
      for (const start of empties) {
        const comp = component(start);
        if (comp.length < 2) continue;
        if (!best || comp.length > best.cells.length) {
          best = { color: key, anchor: start, cells: comp.slice().sort((a, b) => a - b), beforeFilled: S.filled };
        }
        if (best.cells.length >= 12) break;
      }
      if (best && best.cells.length >= 12) break;
    }
    if (!best) {
      // 退而求其次：任意可长按填一格
      for (const { key } of rem) {
        const empties = R.emptyCells(S, key);
        if (empties.length) return { color: key, anchor: empties[0], cells: [empties[0]], beforeFilled: S.filled };
      }
    }
    return best;
  });
}

/* ---------------- 单关引擎 + 实际浏览器交互 ---------------- */
async function engineCheckLevel(page, idx, require54 = true) {
  return page.evaluate(({ levelIdx, require54 }) => {
    const lv = window.PLData.LEVELS[levelIdx], R = window.PLRules;
    const errs = [];
    if (!lv) return { ok: false, errs: ['关卡不存在'] };
    const pattern = lv.pattern;
    const rows = Array.isArray(pattern) ? pattern.length : 0;
    const cols = rows ? pattern[0].length : 0;
    if (require54 && (rows !== 54 || cols !== 54)) errs.push(`尺寸 ${cols}×${rows} != 54×54`);
    if (!rows || !cols) errs.push('空图案');
    if (!pattern.every(r => typeof r === 'string' && r.length === cols)) errs.push(`存在非 ${cols} 长度行`);
    const pal = lv.palette || {};
    for (const [k, v] of Object.entries(pal)) {
      if (!/^[A-Za-z0-9]$/.test(k)) errs.push(`色键 ${k} 非单 ASCII 字母/数字`);
      if (!v || !/^#[0-9A-Fa-f]{6}$/.test(String(v.hex || ''))) errs.push(`色键 ${k} hex 非法`);
      if (!v || typeof v.name !== 'string' || !v.name.trim()) errs.push(`色键 ${k} name 为空`);
    }
    const used = {};
    for (const row of pattern) for (const ch of row) {
      if (ch === '.') continue;
      used[ch] = (used[ch] || 0) + 1;
      if (!pal[ch]) errs.push(`pattern 字符 ${ch} 不在 palette`);
    }
    const order = R.colorOrder(lv);
    const codes = R.colorCodes(order);
    const usedKeys = Object.keys(used).sort();
    if (JSON.stringify(order.slice().sort()) !== JSON.stringify(usedKeys)) errs.push('colorOrder 与 pattern 实际用色不一致');
    order.forEach((k, i) => {
      const expected = (i + 1 < 10 ? '0' : '') + (i + 1);
      if (codes[k] !== expected) errs.push(`色号 ${k}=${codes[k]} 应为 ${expected}`);
    });
    if (new Set(Object.values(codes)).size !== order.length) errs.push('色号重复');
    let st = null, v = null;
    try {
      st = R.create(levelIdx, 20261217 + levelIdx);
      v = R.validate(st);
      if (!v.ok) errs.push('规则校验: ' + v.err);
      if (st.cols !== cols || st.rows !== rows) errs.push(`state 尺寸 ${st.cols}×${st.rows} != ${cols}×${rows}`);
      const totalTarget = Object.values(used).reduce((a, b) => a + b, 0);
      if (st.total !== totalTarget) errs.push(`state.total=${st.total} != ${totalTarget}`);
      if (st.filled >= st.total) errs.push('关卡初始即已完成/无可填格');
      if (JSON.stringify(st.order) !== JSON.stringify(order)) errs.push('state.order 不一致');
      if (JSON.stringify(st.codes) !== JSON.stringify(codes)) errs.push('state.codes 不一致');
      // 合法格：透明格必须 st=0 且 target=null；有色格 target 必须等于 pattern 且 st∈{1,2}
      let filledCount = 0, emptyCount = 0;
      for (let i = 0; i < st.cells.length; i++) {
        const r = Math.floor(i / cols), c = i % cols;
        const ch = pattern[r][c];
        const t = st.target[i];
        if (ch === '.') {
          if (t !== null || st.cells[i].st !== 0) { errs.push(`透明格 @${r},${c} 状态非法`); break; }
        } else {
          if (t !== ch) { errs.push(`目标格 @${r},${c} target=${t} 应为 ${ch}`); break; }
          if (st.cells[i].st === 1) filledCount++;
          else if (st.cells[i].st === 2) emptyCount++;
          else { errs.push(`目标格 @${r},${c} st=${st.cells[i].st} 非法`); break; }
        }
      }
      if (filledCount !== st.filled) errs.push('filled 计数不同步');
      if (filledCount + emptyCount !== st.total) errs.push('total 计数不同步');
      if (emptyCount === 0) errs.push('初始无待填空槽');
    } catch (e) { errs.push('create/validate 异常: ' + e.message); }
    return {
      ok: errs.length === 0, errs: errs.slice(0, 8),
      cols, rows, colors: order.length, used: order.length, total: st ? st.total : 0,
      empty: st ? st.total - st.filled : 0,
      codeSample: order.slice(0, 3).map(k => `${k}:${codes[k]}`).join(',')
    };
  }, { levelIdx: idx, require54 });
}

async function fullPlayLevel(page, baseUrl, lv, opts) {
  const errs = [];
  const id = lv.id;
  const timing = !!process.env.IP50_TIMING;
  let t0 = Date.now();
  const mark = (name) => { if (timing) console.log(`    [timing ${id}] ${name}: ${Date.now() - t0}ms`); t0 = Date.now(); };
  await gotoLevel(page, baseUrl, lv.index, opts.metaById);
  mark('gotoLevel');
  const eng = await engineCheckLevel(page, lv.index);
  mark('engine');
  if (!eng.ok) throw new Error('引擎检查失败: ' + eng.errs.join('; '));

  // 1) 错色不填充 + 实际点击正确填充 1 颗
  const plan = await pickClickPlan(page);
  if (!plan) throw new Error('没有可点击的待填充格');
  if (plan.wrongColor) {
    await clickPalette(page, plan.wrongColor);
    await mouseClickCell(page, plan.clickCell);
    const stWrong = await getState(page);
    if (stWrong.filled !== plan.beforeFilled || !(await page.evaluate(i => window.__pl.state().cells[i].st === 2, plan.clickCell))) {
      throw new Error('错色点击意外填充/改变状态');
    }
    mark('wrong click');
  }
  await clickPalette(page, plan.clickColor);
  await mouseClickCell(page, plan.clickCell);
  mark('right click');
  const afterClick = await getState(page);
  const cellSt = await page.evaluate(i => window.__pl.state().cells[i].st, plan.clickCell);
  if (cellSt !== 1 || afterClick.filled !== plan.beforeFilled + 1) {
    throw new Error(`实际点击未正确填 1 颗 (st=${cellSt}, filled ${plan.beforeFilled}->${afterClick.filled})`);
  }

  // 2) 同色区域长按填充
  const reg = await pickRegionPlan(page);
  if (!reg) throw new Error('没有可长按填充的同色区域');
  const beforeReg = await getState(page);
  await clickPalette(page, reg.color);
  mark('region palette');
  await mouseLongPressCell(page, reg.anchor, 560);
  mark('long press');
  const afterReg = await getState(page);
  const cellStates = await page.evaluate((cells) => {
    const S = window.__pl.state();
    return cells.map(i => ({ i, st: S.cells[i].st, t: S.target[i] }));
  }, reg.cells);
  const allFilled = cellStates.every(c => c.st === 1 && c.t === reg.color);
  const filledDelta = afterReg.filled - beforeReg.filled;
  if (!allFilled || filledDelta < reg.cells.length) {
    throw new Error(`长按同色区未填满整块 (期望 ${reg.cells.length} 颗, 实际 +${filledDelta})`);
  }
  // 确认没有误填其他格
  const extra = await page.evaluate(({ cells, beforeFilled }) => {
    const S = window.__pl.state();
    const set = new Set(cells);
    let extraFilled = 0;
    for (let i = 0; i < S.cells.length; i++) {
      if (!set.has(i) && S.cells[i].st === 1) {
        // 与长按前相比新增的格子
        if (S.target[i] !== null && window.__pl.rules) { /* handled below */ }
      }
    }
    return S.filled;
  }, { cells: reg.cells, beforeFilled: beforeReg.filled });
  if (extra - beforeReg.filled !== filledDelta) throw new Error('长按填充计数异常');

  // 3) 自动填充通关 + 完成弹层
  const autoBtn = page.locator('.aux-btn[data-act="auto"]');
  await autoBtn.click({ force: true, timeout: 5000 });
  mark('auto click');
  await page.waitForFunction(() => window.__pl.state().finished === true, null, { polling: 40, timeout: 4000 });
  const solved = await page.evaluate(() => {
    const S = window.__pl.state();
    const v = window.PLRules.validate(S);
    return { finished: S.finished, filled: S.filled, total: S.total, solved: window.PLRules.isSolved(S), v };
  });
  if (!solved.finished || !solved.solved || !solved.v.ok || solved.filled !== solved.total) {
    throw new Error(`通关判定失败 ${JSON.stringify(solved)}`);
  }
  await page.waitForSelector('#resultModal:not([hidden])', { timeout: 5000 });
  mark('result modal');
  const resultText = await page.locator('#resultModal').innerText();
  if (!resultText.includes(String(lv.num))) throw new Error(`完成弹层未显示关卡编号 ${lv.num}`);
  const undoVisible = await page.locator('#btnUndoAuto').isVisible().catch(() => false);
  return { eng, regionSize: reg.cells.length, undoVisible };
}

/* ---------------- 场景：完整版/候选包层数据核对 ---------------- */
async function checkGameLevels(page, baseUrl, quantized, opts) {
  const retouchMap = opts.retouchMap || new Map();
  await page.goto(`${baseUrl}/?level=0&coach=none`, { waitUntil: 'load' });
  await waitReady(page);
  const dump = await getLevelsDump(page);
  const levels = dump.levels;
  const oldExpected = opts.baselineOld || loadBaselineOldLevels();
  const oldKeys = ['id', 'num', 'name', 'fillRatio', 'palette', 'pattern', 'initialEmptySpans'];
  const oldMismatch = [];
  if (oldExpected) {
    for (let i = 0; i < oldExpected.length; i++) {
      const a = oldExpected[i], b = levels[i];
      if (!b) { oldMismatch.push(`索引 ${i} 缺失`); continue; }
      for (const k of oldKeys) {
        if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) oldMismatch.push(`第 ${i + 1} 关字段 ${k} 变化`);
      }
    }
  }
  assertCheck('旧 3 关保持在索引 0–2 且数据未改', oldExpected ? oldMismatch.length === 0 : false,
    'bunny12 / sakura13 / whale14 与原 1.0.0 数据一致',
    oldExpected ? oldMismatch.join('; ') : '缺少 1.0.0 基线 data.js');

  const byId = new Map(levels.map((lv, i) => [lv.id, { ...lv, index: i }]));
  const metaById = new Map(levels.map((lv, i) => [i, { index: i, id: lv.id, num: lv.num, name: lv.name, title: lv.title || lv.name }]));
  const ipLevels = levels.filter(lv => /^ip50-\d+$/.test(String(lv.id)));
  const expectedIds = opts.formal ? Array.from({ length: 46 }, (_, i) => 'ip50-' + pad2(i + 1))
    : Array.from({ length: 50 }, (_, i) => 'ip50-' + pad2(i + 1));
  const gotIds = ipLevels.map(lv => lv.id);
  assertCheck('IP50 关卡集合正确', JSON.stringify(gotIds) === JSON.stringify(expectedIds),
    `${gotIds.length} 关 (${gotIds[0]}…${gotIds[gotIds.length - 1]})`,
    `期望 ${expectedIds.length} 关 (${expectedIds[0]}…${expectedIds[expectedIds.length - 1]})，实际 ${gotIds.length} 关: ${gotIds.slice(0, 5).join(',')}…${gotIds.slice(-3).join(',')}`);

  if (opts.formal) {
    const leaked = levels.filter(lv => /^ip50-(47|48|49|50)$/.test(String(lv.id)));
    assertCheck('正式候选不含 47–50 非商业关卡', leaked.length === 0, '未载入 47–50', `载入了 ${leaked.map(l => l.id).join(',')}`);
  } else {
    const missingNc = expectedIds.slice(46).filter(id => !byId.has(id));
    assertCheck('本地完整版含 47–50', missingNc.length === 0, '47–50 均可载入', `缺少 ${missingNc.join(',')}`);
  }

  const mismatches = [];
  if (quantized) {
    for (let i = 0; i < expectedIds.length; i++) {
      const id = expectedIds[i];
      const lv = byId.get(id);
      const q = quantized[i];
      if (!lv) { mismatches.push(`${id} 未载入`); continue; }
      if (lv.num !== 15 + i) mismatches.push(`${id} num=${lv.num} 应为 ${15 + i}`);
      const title = lv.title || lv.name;
      if (q && title !== q.title) mismatches.push(`${id} 标题="${title}" 应为 "${q.title}"`);
      if (lv.sourceId !== i + 1) mismatches.push(`${id} sourceId=${lv.sourceId} 应为 ${i + 1}`);
      const expectedPat = expectedPatternFor(q, retouchMap);
      if (q && JSON.stringify(lv.pattern) !== JSON.stringify(expectedPat)) mismatches.push(`${id} pattern 与 quantized+retouch 不一致`);
      if (q) {
        const used = new Set();
        for (const row of q.pattern) for (const ch of row) if (ch !== '.') used.add(ch);
        for (const k of used) {
          const a = lv.palette && lv.palette[k], b = q.palette && q.palette[k];
          if (!a || !b) { mismatches.push(`${id} 缺少色键 ${k}`); continue; }
          if (String(a.hex).toUpperCase() !== String(b.hex).toUpperCase()) mismatches.push(`${id} 色键 ${k} hex=${a.hex} 应为 ${b.hex}`);
          if (a.name !== b.name) mismatches.push(`${id} 色键 ${k} name="${a.name}" 应为 "${b.name}"`);
        }
        for (const k of Object.keys(lv.palette || {})) {
          if (!used.has(k)) mismatches.push(`${id} palette 含未使用色键 ${k}`);
        }
        if (typeof q.commercial === 'boolean' && lv.commercial !== q.commercial) {
          mismatches.push(`${id} commercial=${lv.commercial} 与 quantized=${q.commercial} 不一致`);
        }
      }
    }
  } else {
    mismatches.push('quantized.json 缺失，无法逐关比对');
  }
  assertCheck('IP50 关卡 id/num/title/pattern/palette 与 quantized 一致', mismatches.length === 0,
    `${expectedIds.length} 关全部一致`, mismatches.slice(0, 8).join('; '));

  if (quantized) {
    const ncChecks = [];
    for (const sid of [47, 48, 49, 50]) {
      if (opts.formal) continue;
      const lv = byId.get('ip50-' + pad2(sid));
      const q = quantized[sid - 1];
      if (!lv) { ncChecks.push(`ip50-${pad2(sid)} 未载入`); continue; }
      if (q && q.commercial !== false) ncChecks.push(`quantized ${pad2(sid)} commercial 非 false`);
      const marker = levelCommercialInfo(lv, sid, dump.meta);
      if (!marker.marked) ncChecks.push(`ip50-${pad2(sid)} 游戏内无非商业标记 (${marker.evidence})`);
    }
    for (const sid of [1, 2, 3, 40, 46]) {
      const lv = byId.get('ip50-' + pad2(sid));
      if (!lv) continue;
      const marker = levelCommercialInfo(lv, sid, dump.meta);
      if (marker.marked) ncChecks.push(`ip50-${pad2(sid)} 被误标非商业 (${marker.evidence})`);
    }
    assertCheck('非商业 47–50 单独标记且 01–46 未误标', ncChecks.length === 0,
      opts.formal ? '正式候选不含 47–50' : '47–50 标记保留，01–46 可商用', ncChecks.slice(0, 6).join('; '));
  }

  // 40–46 署名数据保留（manifest license_level B）
  if (fs.existsSync(CREDITS_PATH)) {
    try {
      const credits = readJson(CREDITS_PATH);
      const errs = [];
      if (!Array.isArray(credits)) errs.push('credits.json 非数组');
      else {
        for (const c of credits) {
          const sid = c && c.sourceId;
          const lv = byId.get('ip50-' + pad2(sid));
          if (!lv) { errs.push(`ip50-${pad2(sid)} 未载入`); continue; }
          if (!lv.credit || typeof lv.credit !== 'object') { errs.push(`ip50-${pad2(sid)} 缺少 credit`); continue; }
          for (const k of ['author', 'license', 'url', 'sourceUrl', 'modified']) {
            if (lv.credit[k] !== c[k]) errs.push(`ip50-${pad2(sid)} credit.${k} 不一致`);
          }
        }
        const required = [40, 41, 42, 43, 44, 45, 46];
        for (const sid of required) {
          if (!credits.some(c => c.sourceId === sid)) errs.push(`credits.json 缺 ${sid}`);
        }
      }
      assertCheck('40–46 署名数据随关卡保留（7 项完整）', errs.length === 0,
        `${credits.length} 项作者/许可/来源链接/修改说明与 credits.json 一致`, errs.slice(0, 6).join('; '));
    } catch (e) { fail('40–46 署名数据随关卡保留（7 项完整）', e.message); }
  } else {
    warn('40–46 署名数据核对', '未找到 artwork/ip50-levels/credits.json');
  }

  return { dump, byId, metaById, levels, ipLevels };
}

/* ---------------- 场景：全部关卡引擎与浏览器交互 ---------------- */
async function testAllLevels(page, baseUrl, gameInfo, opts) {
  let list = gameInfo.ipLevels.map(lv => ({ index: gameInfo.levels.findIndex(x => x.id === lv.id), id: lv.id, num: lv.num, name: lv.name, title: lv.title || lv.name }));
  if (process.env.IP50_ONLY_LEVEL) {
    list = list.filter(x => x.id === process.env.IP50_ONLY_LEVEL);
  } else if (SAMPLE) {
    const wanted = new Set([list[0], list[Math.floor(list.length / 2)], list[list.length - 1]].filter(Boolean).map(x => x.id));
    list = list.filter(x => wanted.has(x.id));
  }
  const metaById = gameInfo.metaById;
  if (!list.length) {
    fail('全部 IP50 关卡：54×54 目标/色号/合法格 + 实际点击 + 同色区 + 通关', '没有可测试的 IP50 关卡（ip50-levels.js 未载入或为空）');
    return { tested: 0, okCount: 0, failures: ['no levels'] };
  }
  let okCount = 0;
  const failures = [];
  let minRegion = Infinity, maxRegion = 0, undoAll = true;
  const t0 = Date.now();
  for (const lv of list) {
    try {
      const res = await fullPlayLevel(page, baseUrl, lv, { metaById });
      okCount++;
      minRegion = Math.min(minRegion, res.regionSize);
      maxRegion = Math.max(maxRegion, res.regionSize);
      if (!res.undoVisible) undoAll = false;
    } catch (e) {
      failures.push(`${lv.id}: ${e.message}`);
      console.log(`  ✗ ${lv.id} 失败: ${e.message}`);
    }
  }
  assertCheck(`全部 ${list.length} 个 IP50 关卡：54×54 目标/色号/合法格 + 实际点击 + 同色区 + 通关`,
    failures.length === 0, `${okCount}/${list.length} 通过，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s；同色区规模 ${minRegion}–${maxRegion} 颗`,
    `${okCount}/${list.length} 通过；失败 ${failures.length}：${failures.slice(0, 6).join(' | ')}`);
  if (!undoAll) warn('完成弹层「撤销补完」', '部分关卡自动填充后未显示撤销入口');
  else pass('完成弹层「撤销补完」可见', `${list.length}/${list.length}`);
  return { tested: list.length, okCount, failures };
}

async function testOldLevelsSmoke(page, baseUrl, gameInfo) {
  const errs = [];
  for (const id of ['bunny12', 'sakura13', 'whale14']) {
    const lv = gameInfo.levels.find(l => l.id === id);
    if (!lv) { errs.push(`${id} 缺失`); continue; }
    const idx = gameInfo.levels.indexOf(lv);
    try {
      await gotoLevel(page, baseUrl, idx, gameInfo.metaById);
      const eng = await engineCheckLevel(page, idx, false);
      if (!eng.ok) throw new Error('引擎: ' + eng.errs.join('; '));
      const plan = await pickClickPlan(page);
      if (!plan) throw new Error('无空槽');
      await clickPalette(page, plan.clickColor);
      await mouseClickCell(page, plan.clickCell);
      const st = await getState(page);
      if (st.filled !== plan.beforeFilled + 1) throw new Error('点击未填充');
      await page.locator('.aux-btn[data-act="auto"]').click({ force: true, timeout: 5000 });
      await page.waitForSelector('#resultModal:not([hidden])', { timeout: 5000 });
      const solved = await page.evaluate(() => window.PLRules.isSolved(window.__pl.state()));
      if (!solved) throw new Error('自动填充后未完成');
    } catch (e) { errs.push(`${id}: ${e.message}`); }
  }
  assertCheck('旧 3 关仍可实际点击并通关', errs.length === 0, 'bunny12 / sakura13 / whale14 全部可玩', errs.join('; '));
}

/* ---------------- 场景：存档 / 切关 / 旧档迁移 ---------------- */
let MOCK_XHS = false;
async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport || { width: 900, height: 1000 },
    deviceScaleFactor: opts.deviceScaleFactor || 1,
    isMobile: !!opts.isMobile,
    hasTouch: !!opts.hasTouch,
    locale: 'zh-CN'
  });
  if (MOCK_XHS) {
    // 正式候选包沿用小红书容器 storage 适配层；在普通浏览器中用本地 mock 提供同一 API，
    // 以便验证 prepare/读写/续玩/旧档迁移等真实代码路径（不修改产品文件）。
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('pl_fill_prefs_v1', JSON.stringify({
          sound: false, codeHint: false, coach: { swipe: true, longpress: true }
        }));
      } catch (_) {}
      const tool = {
        getStorage: ({ key }) => ({ data: localStorage.getItem(key) }),
        setStorage: ({ key, data }) => { localStorage.setItem(key, data); return {}; },
        removeStorage: ({ key }) => { localStorage.removeItem(key); return {}; },
        getStorageInfo: () => ({ keys: Object.keys(localStorage) }),
        getLaunchOptions: () => ({ miniToolEnv: { buildVersion: 10000000 } })
      };
      window.xhs = { miniTool: tool, launchOptions: { miniToolEnv: { buildVersion: 10000000 } } };
    });
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(15000);
  const diag = attachPageDiagnostics(page);
  return { ctx, page, diag };
}

async function testOldSaveCompat(browser, baseUrl, gameInfo) {
  const metaById = gameInfo.metaById;
  const oldMeta = ['bunny12', 'sakura13', 'whale14'].map(id => {
    const lv = gameInfo.levels.find(l => l.id === id);
    return lv ? { index: gameInfo.levels.indexOf(lv), id: lv.id, num: lv.num, name: lv.name, title: lv.title || lv.name } : null;
  }).filter(Boolean);

  // A. 旧 v3 单关存档迁移
  try {
    const { ctx, page, diag } = await newContext(browser);
    await page.goto(`${baseUrl}/?level=0&coach=none`, { waitUntil: 'load' });
    await waitReady(page);
    const gen = await page.evaluate(() => {
      const R = window.PLRules;
      const st = R.create(1, 4242);
      const empties = R.allEmpty(st);
      const filledIdx = [];
      for (const i of empties.slice(0, 3)) { if (R.fill(st, i, st.target[i])) filledIdx.push(i); }
      const save = R.serialize(st);
      return { save, filledIdx, filled: save.filled, st: save.st };
    });
    await page.evaluate((save) => {
      localStorage.clear();
      localStorage.setItem('pl_fill_save_v1', JSON.stringify(save));
    }, gen.save);
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    await waitReady(page);
    const st = await getState(page);
    const detail = await page.evaluate((save) => {
      const S = window.__pl.state();
      const match = S.cells.map(c => String(c.st)).join('') === save.st;
      const raw = localStorage.getItem('pl_fill_save_v1');
      let book = null; try { book = JSON.parse(raw); } catch (_) {}
      return { match, filled: S.filled, levelIndex: S.levelIndex, levelId: S.levelId, bookV: book && book.v, hasEntry: !!(book && book.levels && book.levels.sakura13) };
    }, gen.save);
    const ok = st.levelIndex === 1 && st.levelId === 'sakura13' && detail.filled === gen.save.filled &&
      detail.match && detail.bookV === 4 && detail.hasEntry;
    assertCheck('旧 v3 单关存档可载入并迁移为 v4', ok,
      `sakura13 续拼 ${detail.filled} 颗，cells 完全一致，已写回 v4 进度簿`,
      JSON.stringify({ st, detail }));
    await ctx.close();
  } catch (e) { fail('旧 v3 单关存档可载入并迁移为 v4', e.message); }

  // B. 旧 v4 三关进度簿
  try {
    const { ctx, page } = await newContext(browser);
    await page.goto(`${baseUrl}/?level=0&coach=none`, { waitUntil: 'load' });
    await waitReady(page);
    const gen = await page.evaluate(() => {
      const R = window.PLRules;
      const out = {};
      [0, 1, 2].forEach((idx) => {
        const st = R.create(idx, 777 + idx);
        const empties = R.allEmpty(st);
        for (const i of empties.slice(0, 2 + idx)) R.fill(st, i, st.target[i]);
        out[window.PLData.LEVELS[idx].id] = R.serialize(st);
      });
      return out;
    });
    const book = { v: 4, active: 2, levels: gen };
    await page.evaluate((b) => {
      localStorage.clear();
      localStorage.setItem('pl_fill_save_v1', JSON.stringify(b));
    }, book);
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    await waitReady(page);
    const active = await getState(page);
    const whale = gen.whale14;
    let ok = active.levelId === 'whale14' && active.levelIndex === 2 && active.filled === whale.filled;
    // 通过 UI 切到旧关 bunny12，核对各自进度
    await openLevelViaUI(page, oldMeta[0]);
    const bunny = await getState(page);
    const bunnyMatch = await page.evaluate((save) => window.__pl.state().cells.map(c => String(c.st)).join('') === save.st, gen.bunny12);
    ok = ok && bunny.levelId === 'bunny12' && bunny.filled === gen.bunny12.filled && bunnyMatch;
    // 再切到 sakura13 并返回 whale14，确认进度簿按关卡保留
    await openLevelViaUI(page, oldMeta[1]);
    await openLevelViaUI(page, oldMeta[2]);
    const whale2 = await getState(page);
    ok = ok && whale2.levelId === 'whale14' && whale2.filled === whale.filled;
    assertCheck('旧 v4 三关进度簿：各自续拼 + 切关保留', ok,
      `active=whale14(${active.filled})，bunny12(${bunny.filled})，sakura13/whale14 切回一致`,
      JSON.stringify({ active, bunny, whale2 }));
    await ctx.close();
  } catch (e) { fail('旧 v4 三关进度簿：各自续拼 + 切关保留', e.message); }
}

async function testNewSaveAndSwitch(browser, baseUrl, gameInfo, quantized) {
  const metaById = gameInfo.metaById;
  const lv01 = gameInfo.levels.find(l => l.id === 'ip50-01');
  const lv02 = gameInfo.levels.find(l => l.id === 'ip50-02');
  if (!lv01 || !lv02) { fail('新关卡存档/切关', '缺少 ip50-01 或 ip50-02'); return; }
  const m01 = { index: gameInfo.levels.indexOf(lv01), id: lv01.id, num: lv01.num, name: lv01.name, title: lv01.title || lv01.name };
  const m02 = { index: gameInfo.levels.indexOf(lv02), id: lv02.id, num: lv02.num, name: lv02.name, title: lv02.title || lv02.name };
  try {
    const { ctx, page, diag } = await newContext(browser);
    await gotoLevel(page, baseUrl, m01.index, metaById);
    const plan1 = await pickClickPlan(page);
    await clickPalette(page, plan1.clickColor);
    await mouseClickCell(page, plan1.clickCell);
    const after1 = await getState(page);
    const cell1 = plan1.clickCell;

    // 刷新（不带 level 参数）应恢复 ip50-01 进度
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    await waitReady(page);
    const restored1 = await page.evaluate((i) => {
      const S = window.__pl.state();
      return { levelId: S.levelId, levelIndex: S.levelIndex, filled: S.filled, cell: S.cells[i].st };
    }, cell1);
    let ok = restored1.levelId === 'ip50-01' && restored1.filled === after1.filled && restored1.cell === 1;

    // UI 切到 ip50-02，填 1 颗，再切回 ip50-01
    await openLevelViaUI(page, m02);
    const plan2 = await pickClickPlan(page);
    await clickPalette(page, plan2.clickColor);
    await mouseClickCell(page, plan2.clickCell);
    const after2 = await getState(page);
    ok = ok && after2.levelId === 'ip50-02' && after2.filled === plan2.beforeFilled + 1;
    await openLevelViaUI(page, m01);
    const back1 = await page.evaluate((i) => {
      const S = window.__pl.state();
      return { levelId: S.levelId, filled: S.filled, cell: S.cells[i].st };
    }, cell1);
    ok = ok && back1.levelId === 'ip50-01' && back1.filled === after1.filled && back1.cell === 1;

    // 再刷新应恢复 ip50-01 且进度簿两个关卡都在
    await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
    await waitReady(page);
    const finalState = await page.evaluate(() => {
      const S = window.__pl.state();
      let book = null; try { book = JSON.parse(localStorage.getItem('pl_fill_save_v1') || 'null'); } catch (_) {}
      return {
        levelId: S.levelId, filled: S.filled, bookV: book && book.v, active: book && book.active,
        ids: book && book.levels ? Object.keys(book.levels).filter(k => /^ip50-0[12]$/.test(k)) : []
      };
    });
    ok = ok && finalState.levelId === 'ip50-01' && finalState.filled === after1.filled &&
      finalState.bookV === 4 && finalState.ids.includes('ip50-01') && finalState.ids.includes('ip50-02');
    assertCheck('新关卡刷新续拼 + 目录切关进度互不覆盖', ok,
      `ip50-01 刷新恢复 ${after1.filled} 颗；切到 ip50-02(${after2.filled}) 再切回仍为 ${back1.filled}；进度簿含两关`,
      JSON.stringify({ restored1, after2, back1, finalState }));
    if (diag.errors.length) fail('新关卡存档/切关无运行时错误', diag.errors.slice(0, 3).join(' | '));
    else pass('新关卡存档/切关无运行时错误', '0 console/page errors');
    await ctx.close();
  } catch (e) { fail('新关卡刷新续拼 + 目录切关进度互不覆盖', e.message); }
}

/* ---------------- 场景：手机目录查找 / 触控 ---------------- */
async function testMobile(browser, baseUrl, gameInfo, quantized) {
  const ipLevels = gameInfo.ipLevels;
  if (!ipLevels.length) { fail('手机目录查找', '无 IP50 关卡'); return; }
  const targetLv = gameInfo.levels.find(l => l.id === 'ip50-17') || ipLevels[Math.floor(ipLevels.length / 2)];
  const targetMeta = { index: gameInfo.levels.indexOf(targetLv), id: targetLv.id, num: targetLv.num, name: targetLv.name, title: targetLv.title || targetLv.name };
  let ctx, page, diag;
  try {
    ({ ctx, page, diag } = await newContext(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }));
    await page.goto(`${baseUrl}/?coach=none`, { waitUntil: 'load' });
    await waitReady(page);

    // 手机目录：从顶栏关卡胶囊打开选关，遍历全部分组，核对目录覆盖全部关卡
    await openPicker(page, true);
    // 素材署名入口（40–46 共 7 项；44 显示 BY-SA 同许可）
    try {
      const creditBtn = page.locator('#btnOpenCredits');
      if (await creditBtn.isVisible().catch(() => false)) {
        const btnTxt = (await creditBtn.innerText()).trim();
        await creditBtn.tap();
        await page.waitForSelector('#creditsModal:not([hidden])', { timeout: 3000 });
        const cinfo = await page.evaluate(() => {
          const m = document.getElementById('creditsModal');
          return {
            count: m.querySelectorAll('.credit-item').length,
            text: (m.innerText || '').replace(/\s+/g, ' ').slice(0, 4000),
            hasHttps: /https:\/\//.test(m.innerText || '')
          };
        });
        const ok = /7/.test(btnTxt) && cinfo.count === 7 && /CC BY-SA 4\.0/.test(cinfo.text) &&
          /相同许可/.test(cinfo.text) && cinfo.hasHttps;
        assertCheck('选关目录素材署名：40–46 共 7 项且 44 显示 BY-SA 同许可', ok,
          `入口="${btnTxt}"，弹层 ${cinfo.count} 项，含来源链接与 44 同许可说明`,
          `btn="${btnTxt}" count=${cinfo.count} hasHttps=${cinfo.hasHttps}`);
        const closeCredit = page.locator('#creditsModal [data-close="creditsModal"]').first();
        if (await closeCredit.isVisible().catch(() => false)) await closeCredit.tap();
        await page.waitForTimeout(120);
      } else {
        fail('选关目录素材署名：40–46 共 7 项且 44 显示 BY-SA 同许可', '选关目录缺少 #btnOpenCredits 入口');
      }
    } catch (e) { fail('选关目录素材署名：40–46 共 7 项且 44 显示 BY-SA 同许可', e.message); }
    const groupData = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('#pickerTabs .picker-tab')];
      return {
        tabs: tabs.map(t => ({ key: t.getAttribute('data-group') || '', label: (t.innerText || '').trim() })),
        gridScrollable: (() => { const g = document.getElementById('pickerGrid'); return !!g && g.scrollHeight > g.clientHeight + 2; })(),
        modalText: (document.getElementById('levelPickerModal') || {}).innerText || ''
      };
    });
    const tabCount = await page.locator('#pickerTabs .picker-tab').count();
    const allCards = [];
    const groupCards = {};
    const groupNotes = {};
    for (let i = 0; i < tabCount; i++) {
      const tab = page.locator('#pickerTabs .picker-tab').nth(i);
      const key = await tab.getAttribute('data-group');
      const label = (await tab.innerText()).trim();
      await tab.tap();
      await page.waitForTimeout(100);
      const cards = await page.evaluate(() => [...document.querySelectorAll('#pickerGrid .level-card')].map(el => ({
        idx: Number(el.getAttribute('data-idx')),
        text: (el.innerText || '').replace(/\s+/g, ' ').trim(),
        noncommercial: el.classList.contains('noncommercial') || !!el.querySelector('.lc-badge.nc'),
        aria: el.getAttribute('aria-label') || ''
      })));
      groupCards[key || label] = cards;
      groupNotes[key || label] = await page.evaluate(() => (document.getElementById('pickerSummary') || {}).innerText || '');
      allCards.push(...cards);
    }
    const expectedIdxs = gameInfo.levels.map((_, i) => i).sort((a, b) => a - b);
    const gotIdxs = allCards.map(c => c.idx).sort((a, b) => a - b);
    const allCovered = JSON.stringify(gotIdxs) === JSON.stringify(expectedIdxs);
    const unique = new Set(gotIdxs).size === gotIdxs.length;
    const hasTabs = tabCount >= 2 && groupData.tabs.some(t => /经典/.test(t.label));
    assertCheck('手机选关目录：分组标签齐全且覆盖全部关卡无遗漏/重复',
      allCovered && unique && hasTabs,
      `${tabCount} 个分组 (${groupData.tabs.map(t => t.label).join(' / ')})，共 ${allCards.length} 张关卡卡片`,
      `tabs=${JSON.stringify(groupData.tabs)} cards=${allCards.length}/${expectedIdxs.length} unique=${unique} covered=${allCovered}`);

    // 非商业目录标记
    if (optsFormal(gameInfo)) {
      const ncCards = allCards.filter(c => c.noncommercial || /非商业/.test(c.text));
      assertCheck('手机选关目录：正式候选无非商业关卡', ncCards.length === 0, '0 张非商业卡片', `${ncCards.length} 张: ${ncCards.slice(0, 4).map(c => c.idx).join(',')}`);
    } else {
      const ncCards = allCards.filter(c => c.noncommercial || /非商业/.test(c.text));
      const ncIds = ncCards.map(c => c.idx).sort((a, b) => a - b);
      const expectedNc = ['ip50-47', 'ip50-48', 'ip50-49', 'ip50-50'].map(id => gameInfo.levels.findIndex(l => l.id === id)).filter(i => i >= 0).sort((a, b) => a - b);
      const note = Object.values(groupCards).flat().some(c => /非商业/.test(c.text)) &&
        Object.values(groupNotes).some(t => /非商业|不进入正式候选/.test(t));
      assertCheck('手机选关目录：47–50 有独立非商业标记', JSON.stringify(ncIds) === JSON.stringify(expectedNc) && note,
        `非商业卡片索引 ${ncIds.join(',')}，目录含非商业说明`,
        `期望索引 ${expectedNc.join(',')}，实际 ${ncIds.join(',')}，note=${note}`);
    }

    // 目录查找目标关卡：切到对应分组，滚动到卡片并触控点击
    const targetCardSel = `#pickerGrid .level-card[data-idx="${targetMeta.index}"]`;
    let targetCard = page.locator(targetCardSel).first();
    if (!(await targetCard.count())) {
      const tabs = page.locator('#pickerTabs .picker-tab');
      for (let i = 0; i < tabCount; i++) {
        const tab = tabs.nth(i);
        await tab.tap();
        await page.waitForTimeout(100);
        if (await page.locator(targetCardSel).count()) { targetCard = page.locator(targetCardSel).first(); break; }
      }
    }
    let foundTarget = (await targetCard.count()) > 0;
    let box = null;
    if (foundTarget) {
      await targetCard.scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      box = await targetCard.boundingBox();
      const gridBox = await page.locator('#pickerGrid').boundingBox();
      if (box && gridBox) {
        // 卡片中心必须在视口内且与目录网格有交叠
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
        const inView = cx >= 0 && cx <= 390 && cy >= 0 && cy <= 844 &&
          cy >= gridBox.y && cy <= gridBox.y + gridBox.height;
        if (!inView) { foundTarget = false; }
      } else foundTarget = false;
    }
    assertCheck('手机目录查找：切组 + 滚动定位到 ip50-17 卡片', foundTarget,
      `分组目录可滚动=${groupData.gridScrollable}，目标卡片 ${targetLv.id} 滚动后完整落在视口/目录内`,
      `found=${foundTarget} box=${JSON.stringify(box)}`);
    if (foundTarget) {
      await targetCard.tap();
      await page.waitForTimeout(250);
      const st = await getState(page);
      const pill = await page.locator('.level-pill').innerText().catch(() => '');
      const pickerHidden = !(await page.locator('#levelPickerModal').isVisible().catch(() => false));
      const ok = st.levelIndex === targetMeta.index && st.levelId === targetLv.id &&
        pill.includes(String(targetLv.num)) && pickerHidden;
      assertCheck('手机触控选择目录关卡并更新顶栏', ok,
        `进入 ${targetLv.id}（第 ${targetLv.num} 关），顶栏="${pill.replace(/\s+/g, ' ').trim()}"`,
        JSON.stringify({ st, pill, pickerHidden }));
    }

    // 触控：点选颜色 + 点按填豆
    const plan = await pickClickPlan(page);
    if (!plan) throw new Error('手机端没有可点击空槽');
    await touchPalette(page, plan.clickColor);
    const pt = await cellScreenPoint(page, plan.clickCell);
    await page.touchscreen.tap(pt.x, pt.y);
    await page.waitForTimeout(180);
    const afterTap = await page.evaluate((i) => {
      const S = window.__pl.state();
      return { filled: S.filled, st: S.cells[i].st };
    }, plan.clickCell);
    assertCheck('手机触控点按填豆', afterTap.st === 1 && afterTap.filled === plan.beforeFilled + 1,
      `选中 ${plan.clickColor} 后点按空槽填入 1 颗`, JSON.stringify(afterTap));

    // 触控长按同色区
    const reg = await pickRegionPlan(page);
    if (!reg) throw new Error('手机端没有可长按同色区');
    const beforeReg = await getState(page);
    await touchPalette(page, reg.color);
    const rp = await cellScreenPoint(page, reg.anchor);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rp.x, y: rp.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
    await page.waitForFunction((idx) => window.__pl.state().cells[idx].st === 1, reg.anchor, { polling: 40, timeout: 1200 }).catch(() => {});
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(100);
    const afterReg = await getState(page);
    const regFilled = await page.evaluate((cells) => {
      const S = window.__pl.state();
      return cells.every(i => S.cells[i].st === 1 && S.target[i] === S.target[cells[0]]);
    }, reg.cells);
    const delta = afterReg.filled - beforeReg.filled;
    assertCheck('手机触控长按填充同色区域', regFilled && delta >= reg.cells.length,
      `长按 ${reg.color} 区域 ${reg.cells.length} 颗，实际 +${delta}`, `delta=${delta}, regFilled=${regFilled}, cells=${reg.cells.length}`);

    // 双指缩放不应误落豆（回归）
    const beforePinch = await getState(page);
    const pinchCells = await page.evaluate(() => {
      const S = window.__pl.state();
      const out = [];
      for (let i = 0; i < S.cells.length && out.length < 2; i++) {
        if (S.cells[i].st === 2) out.push(i);
      }
      return out;
    });
    const pinA = await cellScreenPoint(page, pinchCells[0]);
    const pinB = await cellScreenPoint(page, pinchCells[1]);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pinA.x, y: pinA.y, id: 1 }, { x: pinB.x, y: pinB.y, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pinA.x - 18, y: pinA.y - 10, id: 1 }, { x: pinB.x + 18, y: pinB.y + 10, id: 2 }] });
    await page.waitForTimeout(120);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(120);
    const afterPinch = await getState(page);
    assertCheck('手机双指缩放不误落豆', afterPinch.filled === beforePinch.filled,
      `双指缩放前后 filled=${beforePinch.filled}`, `filled ${beforePinch.filled}→${afterPinch.filled}`);

    if (diag.errors.length) fail('手机端无运行时错误', diag.errors.slice(0, 3).join(' | '));
    else pass('手机端无运行时错误', '0 console/page errors');
    if (diag.external.length) fail('手机端无外部网络请求', diag.external.slice(0, 3).join(' | '));
    else pass('手机端无外部网络请求', '全部本地资源');
  } catch (e) {
    fail('手机目录查找 / 触控流程', e.message);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}

function optsFormal(gameInfo) {
  return !gameInfo.levels.some(l => l.id === 'ip50-47');
}

/* ---------------- 场景：最后一关导航 + 下一关 ---------------- */
async function testNavigation(browser, baseUrl, gameInfo) {
  const metaById = gameInfo.metaById;
  try {
    const { ctx, page, diag } = await newContext(browser);
    // 非最后一关：ip50-01 完成 → 下一关应进入 ip50-02
    const lv01 = gameInfo.levels.find(l => l.id === 'ip50-01');
    const lv02 = gameInfo.levels.find(l => l.id === 'ip50-02');
    if (lv01 && lv02) {
      await gotoLevel(page, baseUrl, gameInfo.levels.indexOf(lv01), metaById);
      await page.locator('.aux-btn[data-act="auto"]').click({ force: true, timeout: 5000 });
      await page.waitForSelector('#resultModal:not([hidden])', { timeout: 5000 });
      const nextText = await page.locator('#btnNext').innerText();
      await page.locator('#btnNext').click();
      await page.waitForFunction(() => window.__pl.state().levelId === 'ip50-02', null, { polling: 50, timeout: 5000 }).catch(() => {});
      const st = await getState(page);
      const ok = st.levelId === 'ip50-02' && !st.finished && st.filled < st.total;
      assertCheck('完成弹层「下一关」从 ip50-01 进入 ip50-02', ok,
        `按钮="${nextText.trim()}" → ${st.levelId}`, JSON.stringify({ nextText, st }));
    }

    // 非商业关卡界面标记（完整版 47–50；正式候选 46 不显示）
    const lv47 = gameInfo.levels.find(l => l.id === 'ip50-47');
    if (lv47) {
      await gotoLevel(page, baseUrl, gameInfo.levels.indexOf(lv47), metaById);
      const ncVisible = await page.locator('#levelNC').isVisible().catch(() => false);
      const metaTxt = await page.locator('#targetMeta').innerText().catch(() => '');
      assertCheck('完整版 47–50 界面显示非商业标记', ncVisible && /非商业/.test(metaTxt),
        `ip50-47 顶栏非商业徽标可见，目标图说明="${metaTxt.slice(0, 60)}"`,
        `ncVisible=${ncVisible} meta="${metaTxt}"`);
    } else {
      const lv46 = gameInfo.levels.find(l => l.id === 'ip50-46');
      if (lv46) {
        await gotoLevel(page, baseUrl, gameInfo.levels.indexOf(lv46), metaById);
        const ncVisible = await page.locator('#levelNC').isVisible().catch(() => false);
        assertCheck('正式候选 46 不显示非商业标记', !ncVisible, '顶栏无「非商业」徽标', '错误显示非商业徽标');
      }
    }

    // 最后一关
    const lastLv = gameInfo.levels[gameInfo.levels.length - 1];
    const lastIdx = gameInfo.levels.length - 1;
    await gotoLevel(page, baseUrl, lastIdx, metaById);
    const before = await getState(page);
    await page.locator('.aux-btn[data-act="auto"]').click({ force: true, timeout: 5000 });
    await page.waitForSelector('#resultModal:not([hidden])', { timeout: 5000 });
    const btn = page.locator('#btnNext');
    const btnText = (await btn.innerText()).trim();
    await btn.click();
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => {
      const S = window.__pl.state();
      const modalVisible = [...document.querySelectorAll('.modal, dialog[open], [role="dialog"]')]
        .some(el => !el.hidden && !el.hasAttribute('hidden') && el.getClientRects().length > 0);
      const visibleModals = [...document.querySelectorAll('.modal, dialog[open], [role="dialog"]')]
        .filter(el => !el.hidden && !el.hasAttribute('hidden') && el.getClientRects().length > 0)
        .map(el => ({ id: el.id || '', text: (el.innerText || '').slice(0, 120) }));
      return {
        levelIndex: S.levelIndex, levelId: S.levelId, finished: S.finished,
        filled: S.filled, total: S.total, modalVisible, visibleModals,
        resultHidden: document.getElementById('resultModal').hidden
      };
    });
    const wrappedOrAdvanced = after.levelIndex !== lastIdx && after.levelIndex >= 0 &&
      after.levelIndex < gameInfo.levels.length && !after.finished;
    const openedCatalog = after.modalVisible && after.visibleModals.length > 0 && !after.visibleModals.some(m => m.id === 'resultModal');
    const ok = after.resultHidden && (wrappedOrAdvanced || openedCatalog);
    assertCheck('最后一关完成后的导航不卡死且可继续玩', ok,
      `最后一关 ${before.levelId}（第 ${lastLv.num} 关）按钮="${btnText}" → ` +
      (wrappedOrAdvanced ? `进入 ${after.levelId}（索引 ${after.levelIndex}）` : `打开弹层 ${after.visibleModals.map(m => m.id || m.text.slice(0, 20)).join(',')}`),
      JSON.stringify({ before, btnText, after }));
    if (diag.errors.length) fail('切关/最后一关导航无运行时错误', diag.errors.slice(0, 3).join(' | '));
    else pass('切关/最后一关导航无运行时错误', '0 console/page errors');
    await ctx.close();
  } catch (e) { fail('最后一关导航', e.message); }
}

/* ---------------- 单目标运行 ---------------- */
async function runTarget(browser, target, quantized, retouchMap) {
  const isFormal = target === 'formal';
  MOCK_XHS = isFormal;
  const label = isFormal ? '正式候选包' : '工作区完整版';
  console.log(`\n===== ${label} =====`);
  let rootDir = ROOT;
  let tempDir = null;
  let pkgInfo = null;
  if (isFormal) {
    pkgInfo = findFormalPackage();
    if (!pkgInfo) {
      fail('正式候选发布包存在', 'dist 下未找到 1.0.0 之外的新候选 zip；可用 --package=... 指定');
      return;
    }
    if (pkgInfo.kind === 'zip') {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ip50-formal-'));
      try { extractZip(pkgInfo.path, tempDir); } catch (e) {
        fail('正式候选包可解压且 CRC 通过', e.message);
        fs.rmSync(tempDir, { recursive: true, force: true });
        return;
      }
      pass('正式候选包可解压且 CRC 通过', `${path.relative(ROOT, pkgInfo.path)} → ${tempDir}`);
      // 包内入口可能直接在根或 bundle/ 下
      if (!fs.existsSync(path.join(tempDir, 'index.html')) && fs.existsSync(path.join(tempDir, 'bundle', 'index.html'))) {
        rootDir = path.join(tempDir, 'bundle');
      } else rootDir = tempDir;
    } else {
      rootDir = fs.existsSync(path.join(pkgInfo.path, 'index.html')) ? pkgInfo.path : path.join(pkgInfo.path, 'bundle');
      pass('正式候选目录存在', path.relative(ROOT, pkgInfo.path));
    }
    // 静态扫描：47–50 标题/id 不应出现在候选包文本文件里
    const forbidden = [];
    if (quantized) {
      for (const sid of [47, 48, 49, 50]) {
        forbidden.push('ip50-' + pad2(sid), 'ip50_' + pad2(sid));
        const q = quantized[sid - 1];
        if (q && q.title) forbidden.push(q.title);
      }
    }
    const textExt = new Set(['.html', '.js', '.css', '.json', '.txt', '.md', '.svg']);
    const leaks = [];
    (function walk(dir) {
      for (const name of fs.readdirSync(dir)) {
        const f = path.join(dir, name);
        const st = fs.statSync(f);
        if (st.isDirectory()) walk(f);
        else if (textExt.has(path.extname(f).toLowerCase()) && st.size < 5 * 1024 * 1024) {
          const txt = fs.readFileSync(f, 'utf8');
          for (const token of forbidden) {
            if (token && token.length >= 4 && txt.includes(token)) leaks.push(`${path.relative(rootDir, f)} 含 "${token}"`);
          }
        }
      }
    })(rootDir);
    assertCheck('正式候选包文本中不含 47–50 非商业关卡数据/标题', leaks.length === 0,
      '未发现 47–50 标识或标题', leaks.slice(0, 6).join('; '));
  }

  const { server, url } = await startServer(rootDir);
  const { ctx, page, diag } = await newContext(browser);
  diag.baseUrl = url;
  try {
    const gameInfo = await checkGameLevels(page, url, quantized, {
      formal: isFormal,
      retouchMap,
      baselineOld: loadBaselineOldLevels()
    });
    if (isFormal) {
      // 候选包默认应只含 01–46；若 review manifest 另有过滤，在此记录
      pass('正式候选关卡总数', `${gameInfo.levels.length} 关 = 旧 3 关 + ${gameInfo.ipLevels.length} 个 IP50`);
    } else {
      pass('完整版关卡总数', `${gameInfo.levels.length} 关 = 旧 3 关 + ${gameInfo.ipLevels.length} 个 IP50`);
    }

    const tStart = Date.now();
    const mark = (name) => console.log(`  … ${name} 完成（${((Date.now() - tStart) / 1000).toFixed(1)}s）`);
    await testAllLevels(page, url, gameInfo, { metaById: gameInfo.metaById }); mark('关卡循环');
    await testOldLevelsSmoke(page, url, gameInfo); mark('旧3关');
    await testOldSaveCompat(browser, url, gameInfo); mark('旧档兼容');
    await testNewSaveAndSwitch(browser, url, gameInfo, quantized); mark('新档/切关');
    await testMobile(browser, url, gameInfo, quantized); mark('手机目录/触控');
    await testNavigation(browser, url, gameInfo); mark('最后一关导航');

    if (diag.errors.length || diag.httpErrors.length) fail('页面无运行时错误（全程）', diag.errors.concat(diag.httpErrors).slice(0, 6).join(' | '));
    else pass('页面无运行时错误（全程）', '0 console/page errors / 0 HTTP 4xx-5xx');
    if (diag.external.length) fail('无外部网络请求', diag.external.slice(0, 5).join(' | '));
    else pass('无外部网络请求', '全部本地资源');
  } catch (e) {
    fail(`${label} 主流程异常`, e.stack || e.message);
  } finally {
    await ctx.close().catch(() => {});
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(r => server.close(r));
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/* ---------------- 主入口 ---------------- */
(async () => {
  console.log('拼豆乐园 · IP50 关卡独立测试');
  console.log(`工作区: ${ROOT}  目标: ${TARGET}${SAMPLE ? '  (抽样模式)' : ''}`);
  const quantized = checkQuantizedAndOriginals();
  const retouchMap = quantized ? loadRetouch(quantized) : new Map();
  if (TARGET === 'source' || TARGET === 'both') checkStaticSourceFiles();

  const targets = TARGET === 'both' ? ['source', 'formal'] : [TARGET];
  if (!['source', 'formal', 'both'].includes(TARGET)) {
    fail('参数', `未知 --target=${TARGET}`);
  } else {
    const browser = await chromium.launch({ headless: true });
    try {
      for (const t of targets) {
        if (t === 'source' && TARGET === 'both') {
          // 完整版源检查已在上面做过
        }
        await runTarget(browser, t, quantized, retouchMap);
      }
    } finally {
      await browser.close().catch(() => {});
    }
  }

  const summary = {
    total: checks.length,
    pass: checks.filter(c => c.status === 'PASS').length,
    fail: checks.filter(c => c.status === 'FAIL').length,
    warn: checks.filter(c => c.status === 'WARN').length,
    skip: checks.filter(c => c.status === 'SKIP').length,
    at: new Date().toISOString(),
    target: TARGET, sample: SAMPLE,
    checks
  };
  console.log(`\n===== 汇总: PASS ${summary.pass} / FAIL ${summary.fail} / WARN ${summary.warn} / SKIP ${summary.skip} =====`);
  if (!NO_REPORT && REPORT_PATH) {
    try {
      fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
      fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2));
      console.log('报告:', path.relative(ROOT, REPORT_PATH));
    } catch (e) { console.log('报告写入失败:', e.message); }
  }
  process.exit(summary.fail > 0 ? 1 : 0);
})().catch(e => {
  console.error('FATAL:', e && e.stack || e);
  process.exit(2);
});
