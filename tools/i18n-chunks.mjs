/**
 * i18n-chunks.mjs — 把清单切成「可并行翻译」的分片。
 *
 * 用法：node tools/i18n-inventory.mjs --json && node tools/i18n-chunks.mjs
 * 产物：i18n/chunks/<name>.json = { chunk, items: [{ zh }] }
 *
 * 口径：
 *   - 前端分片 = html-text + html-attr + js 的唯一原文（页面与脚本共用同一份字典）
 *   - Rust 分片 = 生产代码里长度 ≤ 34 的原文（更长的多是日志/断言，不属首版 UI 面）
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const inv = JSON.parse(fs.readFileSync(path.join(ROOT, "i18n", "inventory.json"), "utf8"));
const outDir = path.join(ROOT, "i18n", "chunks");
fs.mkdirSync(outDir, { recursive: true });

function uniqSorted(entries) {
  const freq = new Map();
  for (const e of entries) freq.set(e.text, (freq.get(e.text) || 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([zh]) => ({ zh }));
}

const frontend = uniqSorted(inv.entries.filter((e) => e.layer !== "rust"));
const rust = uniqSorted(
  inv.entries.filter((e) => e.layer === "rust" && !e.inTests && e.text.length <= 34),
);

function split(name, items, parts) {
  const size = Math.ceil(items.length / parts);
  for (let i = 0; i < parts; i++) {
    const slice = items.slice(i * size, (i + 1) * size);
    if (!slice.length) continue;
    const chunk = `${name}-${String(i + 1).padStart(2, "0")}`;
    fs.writeFileSync(
      path.join(outDir, `${chunk}.json`),
      JSON.stringify({ chunk, items: slice }, null, 2) + "\n",
      "utf8",
    );
    console.log(`${chunk}: ${slice.length}`);
  }
}

split("frontend", frontend, 2);
split("rust", rust, 3);
console.log(`合计：前端 ${frontend.length} 条 / Rust ${rust.length} 条`);
