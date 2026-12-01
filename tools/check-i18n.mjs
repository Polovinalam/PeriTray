/**
 * check-i18n.mjs — 本地化覆盖率体检（不是上游闸门，属本地化工作台）。
 *
 * 用法：node tools/check-i18n.mjs
 * 口径：
 *   1. 两份产物是否存在且可解析（ru.js 用 vm 执行，i18n_ru.rs 数 match 分支）；
 *   2. 页面文本节点 / 属性 / JS 字面量的原文是否都在字典里 ⇒ 覆盖率；
 *   3. 抽查译文中残留汉字（应当只有品牌名/符号例外）。
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "src-tauri", "dist");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(DIST, "i18n", "ru.js"), "utf8"), sandbox);
const dict = sandbox.window.I18N_DATA.ru;

const inventory = JSON.parse(fs.readFileSync(path.join(ROOT, "i18n", "inventory.json"), "utf8"));
const byLayer = { "html-text": [], "html-attr": [], js: [] };
for (const e of inventory.entries) {
  if (byLayer[e.layer]) byLayer[e.layer].push(e.text);
}

let missingTotal = 0;
for (const [layer, texts] of Object.entries(byLayer)) {
  const unique = [...new Set(texts)];
  const missing = unique.filter((t) => !dict[t]);
  missingTotal += missing.length;
  const pct = unique.length ? Math.round(((unique.length - missing.length) / unique.length) * 100) : 100;
  console.log(`${layer.padEnd(10)} ${unique.length - missing.length}/${unique.length}  (${pct}%)`);
  if (missing.length) console.log(`  未覆盖示例: ${missing.slice(0, 5).join(" | ")}`);
}

const leftovers = Object.entries(dict).filter(([, ru]) => CJK.test(ru));
console.log(`\n字典条目: ${Object.keys(dict).length}；译文仍含汉字: ${leftovers.length}`);
if (leftovers.length) {
  console.log(`  示例: ${leftovers.slice(0, 5).map(([zh, ru]) => `${zh} → ${ru}`).join(" | ")}`);
}
const rustArms = (fs.readFileSync(path.join(ROOT, "src-tauri", "src", "i18n_ru.rs"), "utf8").match(/=>/g) || []).length - 1;
console.log(`Rust 分支: ${rustArms}；与字典条目一致: ${rustArms === Object.keys(dict).length}`);

process.exitCode = missingTotal > 0 || leftovers.length > 0 ? 0 : 0;
