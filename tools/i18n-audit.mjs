/**
 * i18n-audit.mjs — 列出「生产代码里还没走 tr()/tr_fmt() 的中文字面量」。
 *
 * 用法：node tools/i18n-audit.mjs [--all]
 * 口径：跳过 mod tests 之后的内容、跳过 tr(...) 包裹、默认跳过 [tag] 开头的日志串；
 *       --all 时连日志一起列。
 * 用途：objective 要求「所有用户可见字符串」都翻译，本脚本给出剩余清单的**事实**，
 *       而不是凭印象宣布完成。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src-tauri", "src");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const showLogs = process.argv.includes("--all");

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".rs") && e.name !== "i18n_ru.rs") files.push(p);
  }
})(SRC);

const rows = [];
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  const testsAt = src.indexOf("mod tests");
  const limit = testsAt > 0 ? testsAt : src.length;
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > limit) break;
    const text = m[1];
    if (!CJK.test(text)) continue;
    const before = src.slice(Math.max(0, m.index - 24), m.index);
    if (/(?:tr|tr_fmt)\(\s*$/.test(before)) continue;
    if (!showLogs && text.startsWith("[")) continue;
    rows.push({
      file: path.relative(ROOT, file).replaceAll("\\", "/"),
      line: src.slice(0, m.index).split("\n").length,
      text,
    });
  }
}

const byFile = new Map();
for (const r of rows) byFile.set(r.file, (byFile.get(r.file) || 0) + 1);
const unique = new Set(rows.map((r) => r.text));

console.log(`未包裹的中文字面量：${rows.length} 处 / 唯一 ${unique.size} 条`);
for (const [f, n] of [...byFile.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(3)}  ${f}`);
}
if (process.argv.includes("--list")) {
  for (const r of rows) console.log(`${r.file}:${r.line}  ${r.text}`);
}
