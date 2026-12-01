/**
 * i18n-build.mjs — 把 i18n/parts/*.json 合并成两份产物：
 *   - src-tauri/dist/i18n/ru.js   前端字典（window.I18N_DATA.ru）
 *   - src-tauri/src/i18n_ru.rs    Rust 字典（tr() 的 ru 查表）
 *
 * 用法：node tools/i18n-build.mjs
 * 判据：两份产物都从同一批 parts 生成 ⇒ 同一原文在两层的译文不会漂移。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const partsDir = path.join(ROOT, "i18n", "parts");
const files = fs.readdirSync(partsDir).filter((f) => f.endsWith(".json")).sort();

/* 合并顺序 = 覆盖顺序：Rust 分片先铺底，前端分片覆盖（逐屏校对过），
 * manual.json **最后**——它是人工精修的覆盖层，优先级必须最高，
 * 否则「Mica 被机翻成 Слюда」这类修正会被前面的分片重新盖回去。 */
const ordered = [
  ...files.filter((f) => f.startsWith("rust-")),
  ...files.filter((f) => f.startsWith("frontend-")),
  ...files.filter((f) => f === "manual.json"),
];

const merged = new Map();
for (const f of ordered) {
  const data = JSON.parse(fs.readFileSync(path.join(partsDir, f), "utf8"));
  for (const [zh, ru] of Object.entries(data)) {
    if (typeof ru !== "string" || !ru.trim()) continue;
    merged.set(zh, ru);
  }
}

const entries = [...merged.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

/* ── 前端：JSON 字面量，JSON.stringify 负责转义 ── */
const jsLines = entries.map(([zh, ru]) => `  ${JSON.stringify(zh)}: ${JSON.stringify(ru)},`);
const js = `/* ru.js — 俄语字典（自动生成，勿手改：node tools/i18n-build.mjs）
 * 加载序 1/N（在 scripts/i18n.js 之前）· 提供：window.I18N_DATA.ru
 * 依赖：无。键为中文原文，值为俄语译文。 */
window.I18N_DATA = window.I18N_DATA || {};
window.I18N_DATA.ru = {
${jsLines.join("\n")}
};
`;
fs.mkdirSync(path.join(ROOT, "src-tauri", "dist", "i18n"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "src-tauri", "dist", "i18n", "ru.js"), js, "utf8");

/* ── Rust：match 分支（Rust 字符串字面量转义与 JSON 不同，单独处理） ── */
function rustStr(s) {
  let out = "";
  for (const ch of s) {
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else out += ch;
  }
  return `"${out}"`;
}

const arms = entries.map(([zh, ru]) => `        ${rustStr(zh)} => ${rustStr(ru)},`).join("\n");
const rs = `// i18n_ru.rs — 俄语字典（自动生成，勿手改：node tools/i18n-build.mjs）
//
// 键 = 生产代码里的中文原文，值 = 俄语译文。缺条目时由 i18n::tr 回退原文。

pub(crate) fn ru(zh: &'static str) -> &'static str {
    match zh {
${arms}
        _ => zh,
    }
}
`;
fs.writeFileSync(path.join(ROOT, "src-tauri", "src", "i18n_ru.rs"), rs, "utf8");

console.log(`合并 ${files.length} 个分片：${entries.length} 条译文`);
console.log("产物：src-tauri/dist/i18n/ru.js, src-tauri/src/i18n_ru.rs");
