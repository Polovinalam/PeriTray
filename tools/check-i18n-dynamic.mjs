/**
 * check-i18n-dynamic.mjs — 统计「模板字面量里带 ${} 的条目」。
 *
 * 判据：字典按**完整文本**匹配，而 `"已连接 ${name}"` 这种模板在运行时被插值，
 * 替换后与键不同 ⇒ 这类条目永远不会命中。它们是「需要改成 t(原文, 参数) 调用点」的清单，
 * 不是字典缺译——本脚本把这个口径固定下来，避免被误当成缺译去补字典。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const partsDir = path.join(ROOT, "i18n", "parts");

let total = 0;
let braceTotal = 0;
const list = [];
const braceList = [];
for (const f of fs.readdirSync(partsDir)) {
  if (!f.endsWith(".json")) continue;
  const data = JSON.parse(fs.readFileSync(path.join(partsDir, f), "utf8"));
  for (const zh of Object.keys(data)) {
    if (zh.includes("${")) {
      total++;
      if (list.length < 20) list.push({ part: f, zh });
    }
    // Rust 侧模板：format! 的 {} 在运行时已被插值 ⇒ 精确匹配同样失效。
    // 它们只在前端展示（DOM）时才有意义，故单列一类统计。
    if (zh.includes("{}")) {
      braceTotal++;
      if (braceList.length < 10) braceList.push(zh);
    }
  }
}

console.log(`带 \${} 的字典键：${total} 条（运行时被插值，走模板规则）`);
for (const x of list) console.log(`  [${x.part}] ${x.zh}`);

console.log(`\n带 {} 的字典键：${braceTotal} 条（Rust format! 模板；前端展示时同样被插值）`);
for (const zh of braceList) console.log(`  ${zh}`);
