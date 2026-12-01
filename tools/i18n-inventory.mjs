/**
 * i18n-inventory.mjs — 提取需要本地化的中文原文（gettext 风格：中文原文即键）。
 *
 * 用法：
 *   node tools/i18n-inventory.mjs            # 打印统计
 *   node tools/i18n-inventory.mjs --json     # 输出完整清单到 i18n/inventory.json
 *
 * 覆盖面：
 *   - dist/*.html 的文本节点与 title/placeholder/aria-label/alt 属性
 *   - dist/scripts/*.js 的字符串字面量（跳过注释）
 *   - src-tauri/src/**\/*.rs 的字符串字面量（跳过注释；标注是否位于 mod tests）
 *
 * 说明：这不是上游的完整性门禁（tools/check.mjs），只是本地化工作台。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "src-tauri", "dist");
const SRC = path.join(ROOT, "src-tauri", "src");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

const entries = [];

function push(layer, file, line, text, extra) {
  const t = text.trim();
  if (!t || !CJK.test(t)) return;
  entries.push({ layer, file: path.relative(ROOT, file).replaceAll("\\", "/"), line, text: t, ...extra });
}

/* ── HTML：文本节点 + 可翻译属性 ─────────────────────────────── */
function scanHtml(file) {
  const html = fs.readFileSync(file, "utf8");
  const lines = html.split("\n");
  // 去掉 <script>/<style> 内容，避免把 JS 字符串当成文本节点
  const masked = html.replace(/<script[\s\S]*?<\/script>/gi, (m) => m.replace(/[^\n]/g, " "));
  // 文本节点
  const re = />([^<>]+)</g;
  let m;
  while ((m = re.exec(masked))) {
    const raw = m[1];
    if (!CJK.test(raw)) continue;
    const line = masked.slice(0, m.index).split("\n").length;
    push("html-text", file, line, raw.replace(/\s+/g, " "));
  }
  // 属性
  const ATTR = /\b(title|placeholder|aria-label|alt)="([^"]*)"/g;
  while ((m = ATTR.exec(html))) {
    if (!CJK.test(m[2])) continue;
    const line = html.slice(0, m.index).split("\n").length;
    push("html-attr", file, line, m[2], { attr: m[1] });
  }
  void lines;
}

/* ── JS：字符串字面量（跳过注释） ───────────────────────────── */
function scanJs(file) {
  const src = fs.readFileSync(file, "utf8");
  const n = src.length;
  let i = 0;
  let line = 1;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "\n") { line++; i++; continue; }
    if (c === "/" && d === "*") {
      const j = src.indexOf("*/", i + 2);
      const end = j < 0 ? n : j + 2;
      line += (src.slice(i, end).match(/\n/g) || []).length;
      i = end;
      continue;
    }
    if (c === "/" && d === "/") {
      const j = src.indexOf("\n", i);
      i = j < 0 ? n : j;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      let text = "";
      while (j < n) {
        if (src[j] === "\\") { text += src[j + 1] ?? ""; j += 2; continue; }
        if (src[j] === c) break;
        text += src[j];
        j++;
      }
      if (CJK.test(text)) push("js", file, line, text);
      line += (src.slice(i, j).match(/\n/g) || []).length;
      i = j + 1;
      continue;
    }
    i++;
  }
}

/* ── Rust：字符串字面量（跳过注释；标注 mod tests 区内） ─────── */
function scanRust(file) {
  const src = fs.readFileSync(file, "utf8");
  const testsAt = src.indexOf("mod tests");
  const n = src.length;
  let i = 0;
  let line = 1;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "\n") { line++; i++; continue; }
    if (c === "/" && d === "/") {
      const j = src.indexOf("\n", i);
      i = j < 0 ? n : j;
      continue;
    }
    if (c === "/" && d === "*") {
      const j = src.indexOf("*/", i + 2);
      const end = j < 0 ? n : j + 2;
      line += (src.slice(i, end).match(/\n/g) || []).length;
      i = end;
      continue;
    }
    // 原始字符串 r"..." / r#"..."#（简版：不支持嵌套 # 深度 >1）
    if (c === "r" && (d === '"' || d === "#")) {
      const mm = /^r(#*)"/.exec(src.slice(i));
      if (mm) {
        const hashes = mm[1];
        const start = i + mm[0].length;
        const closer = '"' + hashes;
        const j = src.indexOf(closer, start);
        const end = j < 0 ? n : j;
        const text = src.slice(start, end);
        if (CJK.test(text)) push("rust", file, line, text, { inTests: testsAt >= 0 && i > testsAt });
        line += (src.slice(i, end).match(/\n/g) || []).length;
        i = end + closer.length;
        continue;
      }
    }
    if (c === '"') {
      let j = i + 1;
      let text = "";
      while (j < n) {
        if (src[j] === "\\") { text += src[j + 1] ?? ""; j += 2; continue; }
        if (src[j] === '"') break;
        text += src[j];
        j++;
      }
      if (CJK.test(text)) push("rust", file, line, text, { inTests: testsAt >= 0 && i > testsAt });
      line += (src.slice(i, j).match(/\n/g) || []).length;
      i = j + 1;
      continue;
    }
    i++;
  }
}

for (const f of fs.readdirSync(DIST)) {
  if (f.endsWith(".html")) scanHtml(path.join(DIST, f));
}
const scriptsDir = path.join(DIST, "scripts");
for (const f of fs.readdirSync(scriptsDir)) {
  if (f.endsWith(".js")) scanJs(path.join(scriptsDir, f));
}
function walkRust(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkRust(p);
    else if (e.name.endsWith(".rs")) scanRust(p);
  }
}
walkRust(SRC);

const unique = new Map();
for (const e of entries) {
  if (!unique.has(e.text)) unique.set(e.text, { text: e.text, layers: new Set(), files: new Set(), count: 0 });
  const u = unique.get(e.text);
  u.layers.add(e.layer);
  u.files.add(e.file);
  u.count++;
}

const byLayer = {};
for (const e of entries) byLayer[e.layer] = (byLayer[e.layer] || 0) + 1;

const summary = {
  occurrences: entries.length,
  unique: unique.size,
  byLayer,
  uniqueByLayer: {},
};
for (const layer of Object.keys(byLayer)) {
  summary.uniqueByLayer[layer] = [...unique.values()].filter((u) => u.layers.has(layer)).length;
}

if (process.argv.includes("--json")) {
  const outDir = path.join(ROOT, "i18n");
  fs.mkdirSync(outDir, { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    summary,
    entries,
    unique: [...unique.values()].map((u) => ({
      text: u.text,
      count: u.count,
      layers: [...u.layers],
      files: [...u.files],
    })),
  };
  fs.writeFileSync(path.join(outDir, "inventory.json"), JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(`i18n/inventory.json 写入完成：${entries.length} 处引用 / ${unique.size} 条唯一原文`);
} else {
  console.log(JSON.stringify(summary, null, 2));
}
