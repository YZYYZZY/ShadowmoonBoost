import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n, PreferenceControls } from "./lib/i18n";
import { isShell } from "./lib/format";

interface Target {
  id: string;
  name: string;
  domain: string;
  candidates: string[];
  note: string;
}

interface Probe {
  ip: string;
  ms: number;
  ok: boolean;
}

interface HostsStatus {
  writable: boolean;
  applied: boolean;
  entries: number;
  backupExists: boolean;
  path: string;
}

const isTauri = isShell();

/** 预览用假数据 */
const DEMO_TARGETS: Target[] = [
  { id: "github", name: "GitHub", domain: "github.com", candidates: ["140.82.112.3", "140.82.113.3", "140.82.114.3", "140.82.121.4"], note: "仓库页面、Release 下载" },
  { id: "github-raw", name: "GitHub Raw", domain: "raw.githubusercontent.com", candidates: ["185.199.108.133", "185.199.109.133", "185.199.110.133"], note: "README 图片、脚本直链" },
  { id: "github-api", name: "GitHub API", domain: "api.github.com", candidates: ["140.82.112.6", "140.82.113.6"], note: "Release 查询（Store 用得到）" },
  { id: "steam-community", name: "Steam 社区", domain: "steamcommunity.com", candidates: ["104.74.126.194", "23.45.72.0"], note: "创意工坊、个人资料" },
];

const DEMO_STATUS: HostsStatus = {
  writable: false,
  applied: false,
  entries: 0,
  backupExists: false,
  path: "C:\\Windows\\System32\\drivers\\etc\\hosts",
};

export default function App() {
  const { t, td } = useI18n();
  const [targets, setTargets] = useState<Target[]>([]);
  const [probes, setProbes] = useState<Record<string, Probe[]>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<HostsStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string>("");
  const [toast, setToast] = useState<{ msg: string; bad?: boolean } | null>(null);

  const notify = useCallback((msg: string, bad = false) => {
    setToast({ msg, bad });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const loadStatus = useCallback(async () => {
    if (!isTauri) {
      setStatus(DEMO_STATUS);
      return;
    }
    try {
      setStatus(await invoke<HostsStatus>("hosts_status"));
    } catch (e) {
      notify(String(e), true);
    }
  }, [notify]);

  useEffect(() => {
    (async () => {
      if (!isTauri) {
        setTargets(DEMO_TARGETS);
        await loadStatus();
        return;
      }
      try {
        const list = await invoke<Target[]>("boost_targets");
        setTargets(list);
        await loadStatus();
      } catch (e) {
        notify(String(e), true);
      }
    })();
  }, [loadStatus, notify]);

  const test = useCallback(async () => {
    setTesting(true);
    try {
      if (!isTauri) {
        // 预览：造一组看起来合理的延迟
        const fake: Record<string, Probe[]> = {};
        for (const tg of DEMO_TARGETS) {
          fake[tg.id] = tg.candidates.map((ip, i) => ({
            ip,
            ms: [62, 88, 141, 320][i % 4],
            ok: true,
          }));
        }
        setProbes(fake);
        const first: Record<string, string> = {};
        for (const tg of DEMO_TARGETS) first[tg.id] = tg.candidates[0];
        setChosen(first);
        return;
      }

      const next: Record<string, Probe[]> = {};
      const pick: Record<string, string> = {};

      // 逐个目标测（每个目标内部并行，目标之间串行，避免一次开太多连接）
      for (const tg of targets) {
        const res = await invoke<Probe[]>("probe_ips", { ips: tg.candidates });
        next[tg.id] = res;
        const best = res.filter((r) => r.ok).sort((a, b) => a.ms - b.ms)[0];
        if (best) pick[tg.id] = best.ip;
      }

      setProbes(next);
      setChosen(pick);
    } catch (e) {
      notify(String(e), true);
    } finally {
      setTesting(false);
    }
  }, [targets, notify]);

  const apply = useCallback(async () => {
    const entries = targets
      .filter((tg) => chosen[tg.id])
      .map((tg) => ({ ip: chosen[tg.id], domain: tg.domain }));

    if (!entries.length) {
      notify(t("没有可用条目"), true);
      return;
    }
    if (!isTauri) {
      notify(t("预览模式：这里会写入 {n} 条规则", { n: entries.length }));
      return;
    }

    setBusy(true);
    try {
      const st = await invoke<HostsStatus>("apply_hosts", { entries });
      setStatus(st);
      notify(t("应用成功"));
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy(false);
    }
  }, [targets, chosen, notify, t]);

  const restore = useCallback(async () => {
    if (!isTauri) {
      notify(t("预览模式：这里会还原 hosts"));
      return;
    }
    setBusy(true);
    try {
      const st = await invoke<HostsStatus>("restore_hosts");
      setStatus(st);
      notify(t("恢复成功"));
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy(false);
    }
  }, [notify, t]);

  const bestMs = (id: string): number => {
    const list = probes[id];
    if (!list) return 0;
    const ok = list.filter((p) => p.ok);
    return ok.length ? Math.min(...ok.map((p) => p.ms)) : 0;
  };

  return (
    <div className="app">
      <header className="topbar" data-tauri-drag-region>
        <span className="brand">Shadowmoon <b>Boost</b></span>
        <span className="spacer" data-tauri-drag-region />
        <button className="btn" onClick={() => void test()} disabled={testing || !targets.length}>
          {testing ? t("测速中") : t("测速")}
        </button>
        <button className="btn primary" onClick={() => void apply()} disabled={busy || !Object.keys(chosen).length}>
          {t("应用")}
        </button>
        <button className="btn ghost" onClick={() => void restore()} disabled={busy || !status?.applied}>
          {t("还原")}
        </button>
        <PreferenceControls />
        <div className="win-controls">
          <button className="wc" aria-label={t("最小化")} onClick={() => isTauri && void invoke("win_minimize")}>
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5h6" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
          <button className="wc" aria-label={t("最大化")} onClick={() => isTauri && void invoke("win_toggle_maximize")}>
            <svg width="10" height="10" viewBox="0 0 10 10"><rect x="2" y="2" width="6" height="6" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
          <button className="wc close" aria-label={t("关闭")} onClick={() => isTauri && void invoke("win_close")}>
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="m2 2 6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
        </div>
      </header>

      {status && !status.writable && (
        <div className="warn">
          <b>{t("需要管理员")}</b>
          <span>右键应用 → 以管理员身份运行，才能写入 hosts</span>
        </div>
      )}

      <div className="body">
        <div className="list-head">
          <span>{t("目标")}</span>
          <span className="spacer" />
          {status?.applied && (
            <span className="badge on">
              {t("已应用")} · {status.entries} {t("条规则")}
            </span>
          )}
          {status && !status.applied && <span className="badge">{t("未应用")}</span>}
        </div>

        <div className="list">
          {targets.map((tg) => {
            const list = probes[tg.id] ?? [];
            const picked = chosen[tg.id];
            const ms = bestMs(tg.id);
            const expanded = open === tg.id;

            return (
              <div key={tg.id} className={`row${expanded ? " open" : ""}`}>
                <button className="row-main" onClick={() => setOpen(expanded ? "" : tg.id)}>
                  <span className="dot" data-on={Boolean(picked)} />
                  <span className="names">
                    <span className="nm">{tg.name}</span>
                    <span className="dm mono">{tg.domain}</span>
                  </span>
                  <span className="note">{tg.note}</span>
                  <span className={`ms mono${ms && ms < 200 ? " good" : ms ? " slow" : ""}`}>
                    {list.length === 0 ? "—" : ms ? `${ms} ms` : t("不可达")}
                  </span>
                  <span className="chev">{expanded ? "▴" : "▾"}</span>
                </button>

                {expanded && (
                  <div className="cands">
                    {tg.candidates.map((ip) => {
                      const p = list.find((x) => x.ip === ip);
                      return (
                        <button
                          key={ip}
                          className={`cand${picked === ip ? " on" : ""}`}
                          onClick={() => setChosen((prev) => ({ ...prev, [tg.id]: ip }))}
                        >
                          <span className="ip mono">{ip}</span>
                          <span className={`ms mono${p?.ok && p.ms < 200 ? " good" : p?.ok ? " slow" : ""}`}>
                            {p ? (p.ok ? `${p.ms} ms` : t("不可达")) : "—"}
                          </span>
                          {picked === ip && <span className="tag">{t("最优")}</span>}
                        </button>
                      );
                    })}
                    {!list.length && <div className="cand-hint">点上方「{t("测速")}」测一遍</div>}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="foot">
          <span className="foot-note">
            {t("只改 hosts，不装证书")} —— 还原按钮会把原文件放回去（{status?.path ?? ""}）
          </span>
          <span className="spacer" />
          {isTauri && (
            <button className="btn ghost" onClick={() => void invoke("open_hosts_dir")}>
              {t("打开 hosts 目录")}
            </button>
          )}
        </div>
      </div>

      {toast && <div className={`toast${toast.bad ? " bad" : ""}`}>{td(toast.msg)}</div>}
    </div>
  );
}
