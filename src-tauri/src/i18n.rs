// ── 运行时语言 ──
//
// 口径：中文原文即键（gettext 风格）。`tr()` 在 zh 下原样返回，在 ru 下查
// `i18n_ru.rs` 的字典；缺条目回退原文 ⇒ 漏译只会看到中文，不会出现空串。
//
// 为什么不是 `rust-i18n` / `fluent` 这类框架：本仓所有界面文案都在 `format!`
// 与自绘 GDI 文本里就地拼装，引入模板引擎会把「一处文案」拆成「键 + 模板 + 加载器」
// 三处，而收益只有占位符校验。原文即键的最小实现与现有代码同形，迁移是机械替换。

use std::sync::atomic::{AtomicU8, Ordering};

use crate::i18n_ru;

const ZH: u8 = 0;
const RU: u8 = 1;

static LANG: AtomicU8 = AtomicU8::new(ZH);

/// 配置值 → 生效语言代码。`auto` 与任何未知值都按系统区域语言解析。
pub fn resolve(code: &str) -> &'static str {
    match code {
        "ru" => "ru",
        "zh" => "zh",
        _ => {
            if system_locale_is_russian() {
                "ru"
            } else {
                "zh"
            }
        }
    }
}

/// 应用语言。调用方负责在切换后刷新界面（托盘菜单 / 自绘任务栏 / 已开窗口重载）。
pub fn set_language(code: &str) {
    let next = if resolve(code) == "ru" { RU } else { ZH };
    LANG.store(next, Ordering::Relaxed);
}

/// 当前生效语言代码（`"zh"` / `"ru"`），下发前端用。
pub fn current() -> &'static str {
    if LANG.load(Ordering::Relaxed) == RU {
        "ru"
    } else {
        "zh"
    }
}

/// 启动时按已加载的配置初始化；配置加载失败时 `Config::default()` 的 `auto` 仍然生效。
pub fn init_from_config() {
    let code = crate::config::with_config(|c| c.language.clone());
    set_language(&code);
}

/// 中文原文 → 当前语言。zh 下零成本原样返回。
pub fn tr(zh: &'static str) -> &'static str {
    if LANG.load(Ordering::Relaxed) == RU {
        i18n_ru::ru(zh)
    } else {
        zh
    }
}

/// 带占位符的模板插值：`tr_fmt("电量：{s}", &[s])`。
///
/// 为什么需要它：`format!` 的第一个参数必须是**字面量**，而译文是运行时查表结果。
/// 这里按出现顺序替换 `{}` / `{s}` 两类占位符——本仓模板只有这两种形态
/// （`{}`：`format!` 风格；`{s}`：行内捕获变量风格）。
/// 占位符比参数多时保留原样（宁可露出 `{s}`，也不 panic）。
pub fn tr_fmt(template: &'static str, args: &[String]) -> String {
    let mut out = tr(template).to_string();
    for arg in args {
        let Some(pos) = out.find("{}").or_else(|| out.find("{s}")) else {
            break;
        };
        let len = if out[pos..].starts_with("{}") { 2 } else { 3 };
        out.replace_range(pos..pos + len, arg);
    }
    out
}

/// 系统区域语言是否俄语：读 `HKCU\Control Panel\International` 的 `LocaleName`
/// （`ru-RU` 这类 BCP-47 串）。读失败按非俄语处理 ⇒ 回落中文。
#[cfg(target_os = "windows")]
fn system_locale_is_russian() -> bool {
    registry_locale_name().is_some_and(|name| name.to_ascii_lowercase().starts_with("ru"))
}

#[cfg(not(target_os = "windows"))]
fn system_locale_is_russian() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn registry_locale_name() -> Option<String> {
    use windows_sys::core::w;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY_CURRENT_USER, KEY_READ, REG_SZ,
    };

    unsafe {
        let mut hkey = std::ptr::null_mut();
        let status = RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Control Panel\\International"),
            0,
            KEY_READ,
            &mut hkey,
        );
        if status != 0 {
            return None;
        }
        let mut buf = [0u16; 85];
        let mut size = (buf.len() * 2) as u32;
        let mut data_type: u32 = REG_SZ;
        let status = RegQueryValueExW(
            hkey,
            w!("LocaleName"),
            std::ptr::null_mut(),
            &mut data_type,
            buf.as_mut_ptr() as *mut u8,
            &mut size,
        );
        RegCloseKey(hkey);
        if status != 0 {
            return None;
        }
        let len = (size as usize / 2).min(buf.len());
        let end = buf[..len].iter().position(|&c| c == 0).unwrap_or(len);
        Some(String::from_utf16_lossy(&buf[..end]))
    }
}
