/**
 * check-i18n-keys.mjs — 检查「代码里真正被 tr()/tr_fmt() 包裹的中文原文」是否都有译文。
 *
 * 用法：node tools/check-i18n-keys.mjs
 * 判据：tr() 缺条目时**静默回退中文**（i18n::tr 的实现），所以缺译不会报错，
 *       只会在界面里露出一行中文——本脚本把这个静默问题变成显式清单。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src-tauri", "src");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

const dict = new Set();
for (const f of fs.readdirSync(path.join(ROOT, "i18n", "parts"))) {
  if (!f.endsWith(".json")) continue;
  for (const zh of Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "i18n", "parts", f), "utf8")))) {
    dict.add(zh);
  }
}

function scan(file) {
  const src = fs.readFileSync(file, "utf8");
  const out = [];
  const re = /\b(?:crate::i18n::)?tr(?:_fmt)?\(\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(src))) {
    const raw = m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").replace(/\\n/g, "\n");
    if (!CJK.test(raw)) continue;
    const line = src.slice(0, m.index).split("\n").length;
    out.push({ file: path.relative(ROOT, file).replaceAll("\\", "/"), line, text: raw });
  }
  return out;
}

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".rs")) files.push(p);
  }
})(SRC);

const wrapped = files.flatMap(scan);
const missing = wrapped.filter((w) => !dict.has(w.text));

console.log(`tr()/tr_fmt() 包裹的中文原文：${wrapped.length} 处 / 唯一 ${new Set(wrapped.map((w) => w.text)).size} 条`);
if (missing.length) {
  console.log(`缺译文：${missing.length} 处`);
  for (const m of missing.slice(0, 40)) console.log(`  ${m.file}:${m.line}  ${m.text}`);
} else {
  console.log("全部命中字典");
}
