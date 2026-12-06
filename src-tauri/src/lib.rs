//! Shadowmoon Boost
//!
//! 本地网络加速 —— 只做「IP 优选 + hosts」，不做 HTTPS 中间人。
//!
//! 为什么不做 CA 证书那一套（Steam++ 的路子）：
//!   那等于把本机所有 HTTPS 的解密能力交给这个应用，需要用户信任一个自签证书。
//!   成本是「用户要付出极大的信任」，收益是「能改写响应」。
//!   而我们真正要解决的多数问题是 DNS 污染 —— 换一个能连通的 IP 就够了。
//!
//! 所以这条线画得很清楚：
//!   我们改 hosts（用户看得见、能随时还原），不碰证书，不解密流量。

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::time::{Duration, Instant};

const MARK_BEGIN: &str = "# >>> SHADOWMOON-BOOST BEGIN";
const MARK_END: &str = "# <<< SHADOWMOON-BOOST END";

/* ---------------- 目标与候选 IP ---------------- */

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub id: String,
    /// 显示名
    pub name: String,
    /// 要写进 hosts 的域名
    pub domain: String,
    /// 候选 IP（内置常用值，可在界面里改）
    pub candidates: Vec<String>,
    /// 这个目标解决什么问题
    pub note: String,
}

/// 内置候选 IP。
/// 这些地址变化不算频繁，但也不是永久有效 —— 界面上允许改，测速会挑最快的。
fn builtin_targets() -> Vec<Target> {
    vec![
        Target {
            id: "github".into(),
            name: "GitHub".into(),
            domain: "github.com".into(),
            candidates: vec![
                "140.82.112.3".into(),
                "140.82.113.3".into(),
                "140.82.114.3".into(),
                "140.82.121.4".into(),
            ],
            note: "仓库页面、Release 下载".into(),
        },
        Target {
            id: "github-raw".into(),
            name: "GitHub Raw".into(),
            domain: "raw.githubusercontent.com".into(),
            candidates: vec![
                "185.199.108.133".into(),
                "185.199.109.133".into(),
                "185.199.110.133".into(),
                "185.199.111.133".into(),
            ],
            note: "README 图片、脚本直链".into(),
        },
        Target {
            id: "github-api".into(),
            name: "GitHub API".into(),
            domain: "api.github.com".into(),
            candidates: vec![
                "140.82.112.6".into(),
                "140.82.113.6".into(),
                "140.82.114.6".into(),
            ],
            note: "Release 查询（Store 用得到）".into(),
        },
        Target {
            id: "github-assets".into(),
            name: "GitHub 下载".into(),
            domain: "objects.githubusercontent.com".into(),
            candidates: vec![
                "185.199.108.133".into(),
                "185.199.109.133".into(),
            ],
            note: "Release 资产的实际下载域名".into(),
        },
        Target {
            id: "steam-community".into(),
            name: "Steam 社区".into(),
            domain: "steamcommunity.com".into(),
            candidates: vec![
                "104.74.126.194".into(),
                "23.45.72.0".into(),
            ],
            note: "创意工坊、个人资料".into(),
        },
        Target {
            id: "steam-store".into(),
            name: "Steam 商店".into(),
            domain: "store.steampowered.com".into(),
            candidates: vec![
                "23.62.99.20".into(),
                "104.85.33.132".into(),
            ],
            note: "商店页面、购买".into(),
        },
    ]
}

#[tauri::command]
fn boost_targets() -> Vec<Target> {
    builtin_targets()
}

/* ---------------- 探测 ---------------- */

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub ip: String,
    /// 毫秒；0 表示连不上
    pub ms: u64,
    pub ok: bool,
}

fn probe_one(ip: &str, port: u16, timeout_ms: u64) -> Probe {
    let addr = format!("{ip}:{port}");
    let Ok(addrs) = addr.to_socket_addrs() else {
        return Probe { ip: ip.into(), ms: 0, ok: false };
    };
    let target: Option<SocketAddr> = addrs.into_iter().next();

    let Some(target) = target else {
        return Probe { ip: ip.into(), ms: 0, ok: false };
    };

    let start = Instant::now();
    match TcpStream::connect_timeout(&target, Duration::from_millis(timeout_ms)) {
        Ok(_) => Probe {
            ip: ip.into(),
            ms: start.elapsed().as_millis() as u64,
            ok: true,
        },
        Err(_) => Probe { ip: ip.into(), ms: 0, ok: false },
    }
}

/// 并行测多个 IP（串行的话 4 个 IP × 2 秒超时 = 8 秒，太慢）
#[tauri::command]
fn probe_ips(ips: Vec<String>, port: Option<u16>, timeout_ms: Option<u64>) -> Vec<Probe> {
    let port = port.unwrap_or(443);
    let timeout = timeout_ms.unwrap_or(2000);

    let handles: Vec<_> = ips
        .into_iter()
        .map(|ip| std::thread::spawn(move || probe_one(&ip, port, timeout)))
        .collect();

    handles
        .into_iter()
        .filter_map(|h| h.join().ok())
        .collect()
}

/* ---------------- hosts ---------------- */

fn hosts_path() -> PathBuf {
    PathBuf::from("C:\\Windows\\System32\\drivers\\etc\\hosts")
}

fn backup_path() -> PathBuf {
    PathBuf::from("C:\\Windows\\System32\\drivers\\etc\\hosts.shadowmoon.bak")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsStatus {
    /// 能不能写（没管理员权限时为 false）
    pub writable: bool,
    /// 当前是否已应用我们的规则
    pub applied: bool,
    /// 已写入的条目数
    pub entries: usize,
    /// 备份是否存在
    pub backup_exists: bool,
    pub path: String,
}

#[tauri::command]
fn hosts_status() -> HostsStatus {
    let path = hosts_path();
    let content = std::fs::read_to_string(&path).unwrap_or_default();
    let applied = content.contains(MARK_BEGIN);
    let entries = if applied {
        content
            .split(MARK_BEGIN)
            .nth(1)
            .and_then(|s| s.split(MARK_END).next())
            .map(|block| {
                block
                    .lines()
                    .filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
                    .count()
            })
            .unwrap_or(0)
    } else {
        0
    };

    // 判断可写：试着以追加模式打开但不写内容
    let writable = std::fs::OpenOptions::new().append(true).open(&path).is_ok();

    HostsStatus {
        writable,
        applied,
        entries,
        backup_exists: backup_path().exists(),
        path: path.to_string_lossy().to_string(),
    }
}

#[derive(Deserialize)]
struct HostEntry {
    ip: String,
    domain: String,
}

/// 写入 hosts。
/// 用标记块包起来 —— 既能重复应用（先删旧块再写新块），也能干净恢复。
#[tauri::command]
fn apply_hosts(entries: Vec<HostEntry>) -> Result<HostsStatus, String> {
    if entries.is_empty() {
        return Err("没有可应用的条目".into());
    }

    let path = hosts_path();
    let original = std::fs::read_to_string(&path).map_err(|e| format!("读取 hosts 失败：{e}"))?;

    // 第一次应用前备份原始文件（只在备份不存在时写，避免把「已改过的」当成原始）
    let bak = backup_path();
    if !bak.exists() {
        std::fs::write(&bak, &original).map_err(|e| format!("备份 hosts 失败：{e}"))?;
    }

    // 去掉旧块
    let cleaned = strip_block(&original);

    let mut block = String::new();
    block.push_str(MARK_BEGIN);
    block.push('\n');
    for e in &entries {
        // 只接受 IPv4 和简单域名，防止把奇怪的东西写进去
        if !is_safe_ip(&e.ip) || !is_safe_domain(&e.domain) {
            continue;
        }
        block.push_str(&format!("{}\t\t{}\n", e.ip, e.domain));
    }
    block.push_str(MARK_END);
    block.push('\n');

    let mut next = cleaned.trim_end().to_string();
    next.push('\n');
    next.push_str(&block);

    std::fs::write(&path, next).map_err(|e| {
        format!("写入 hosts 失败：{e}\n\n需要管理员权限——请右键应用选择「以管理员身份运行」")
    })?;

    flush_dns();
    Ok(hosts_status())
}

#[tauri::command]
fn restore_hosts() -> Result<HostsStatus, String> {
    let path = hosts_path();
    let bak = backup_path();

    if bak.exists() {
        let original = std::fs::read_to_string(&bak).map_err(|e| format!("读取备份失败：{e}"))?;
        std::fs::write(&path, original).map_err(|e| {
            format!("还原 hosts 失败：{e}\n\n需要管理员权限——请右键应用选择「以管理员身份运行」")
        })?;
        let _ = std::fs::remove_file(&bak);
    } else {
        // 没备份就只删标记块
        let content = std::fs::read_to_string(&path).map_err(|e| format!("读取 hosts 失败：{e}"))?;
        std::fs::write(&path, strip_block(&content)).map_err(|e| format!("还原 hosts 失败：{e}"))?;
    }

    flush_dns();
    Ok(hosts_status())
}

fn strip_block(content: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for line in content.lines() {
        if line.starts_with(MARK_BEGIN) {
            inside = true;
            continue;
        }
        if line.starts_with(MARK_END) {
            inside = false;
            continue;
        }
        if !inside {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

fn is_safe_ip(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok())
}

fn is_safe_domain(s: &str) -> bool {
    !s.is_empty()
        && s.len() < 128
        && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

fn flush_dns() {
    let _ = std::process::Command::new("ipconfig")
        .args(["/flushdns"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .and_then(|mut c| c.wait());
}

/// 打开 hosts 所在文件夹（方便用户自己看/改）
#[tauri::command]
fn open_hosts_dir() {
    let _ = std::process::Command::new("explorer")
        .arg("C:\\Windows\\System32\\drivers\\etc")
        .spawn();
}

/* ---------------- 年度整活契约 ---------------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CovenantView {
    launches: u32,
    answered: bool,
    accepted: bool,
    never_ask: bool,
    should_ask: bool,
    first_seen: String,
}

impl From<shadowmoon_covenant::Covenant> for CovenantView {
    fn from(c: shadowmoon_covenant::Covenant) -> Self {
        Self {
            launches: c.launches,
            answered: c.answered,
            accepted: c.accepted,
            never_ask: c.never_ask,
            should_ask: c.should_ask(),
            first_seen: c.first_seen,
        }
    }
}

#[tauri::command]
fn covenant_launch() -> CovenantView {
    shadowmoon_covenant::bump_launch().into()
}

#[tauri::command]
fn covenant_answer(accepted: bool, never: bool) -> CovenantView {
    shadowmoon_covenant::answer(accepted, never).into()
}

/* ---------------- 窗口 ---------------- */

#[tauri::command]
fn win_minimize(window: tauri::Window) {
    let _ = window.minimize();
}

#[tauri::command]
fn win_toggle_maximize(window: tauri::Window) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
fn win_close(window: tauri::Window) {
    let _ = window.close();
}

#[tauri::command]
fn win_start_drag(window: tauri::Window) {
    let _ = window.start_dragging();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = std::io::stdout().flush();

    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            boost_targets,
            probe_ips,
            hosts_status,
            apply_hosts,
            restore_hosts,
            open_hosts_dir,
            covenant_launch,
            covenant_answer,
            win_minimize,
            win_toggle_maximize,
            win_close,
            win_start_drag
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shadowmoon Boost");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_ipv4() {
        assert!(is_safe_ip("140.82.112.3"));
        assert!(!is_safe_ip("140.82.112"));
        assert!(!is_safe_ip("140.82.112.300"));
        assert!(!is_safe_ip("evil.com"));
        assert!(!is_safe_ip(""));
    }

    #[test]
    fn rejects_bad_domain() {
        assert!(is_safe_domain("github.com"));
        assert!(is_safe_domain("raw.githubusercontent.com"));
        assert!(!is_safe_domain("has space.com"));
        assert!(!is_safe_domain("bad;rm -rf"));
        assert!(!is_safe_domain(""));
    }

    #[test]
    fn strip_block_removes_our_section_only() {
        let content = "\
127.0.0.1 localhost

# >>> SHADOWMOON-BOOST BEGIN
140.82.112.3\t\tgithub.com
# <<< SHADOWMOON-BOOST END

# 用户自己的条目
1.2.3.4 example.com
";
        let out = strip_block(content);
        assert!(out.contains("127.0.0.1 localhost"));
        assert!(out.contains("1.2.3.4 example.com"));
        assert!(!out.contains("SHADOWMOON-BOOST"));
        assert!(!out.contains("140.82.112.3"));
    }

    #[test]
    fn strip_block_is_idempotent() {
        let once = strip_block("a\n# >>> SHADOWMOON-BOOST BEGIN\nx\n# <<< SHADOWMOON-BOOST END\nb\n");
        let twice = strip_block(&once);
        assert_eq!(once, twice);
    }
}
