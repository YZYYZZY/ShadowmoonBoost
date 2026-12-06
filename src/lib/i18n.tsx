import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  BACKEND_EN,
  COMMON_EN,
  getPrefs,
  localeTag,
  setLocale,
  setTheme,
  subscribe,
  translate,
  translateDynamic,
  type Dict,
  type ThemeMode,
  type Vars,
} from "../../../../packages/i18n/prefs";

/** Boost 专属文案 */
const BOOST_EN: Dict = {
  "网络加速": "Boost",
  "目标": "Targets",
  "测速": "Test",
  "测速中": "Testing",
  "应用": "Apply",
  "还原": "Restore",
  "已应用": "Applied",
  "未应用": "Not applied",
  "条规则": "rules",
  "延迟": "Latency",
  "不可达": "unreachable",
  "最优": "Best",
  "选择": "Select",
  "说明": "About",
  "需要管理员": "Needs admin",
  "打开 hosts 目录": "Open hosts folder",
  "恢复成功": "Restored",
  "应用成功": "Applied",
  "没有可用条目": "No usable entries",
  "取消": "Cancel",
  "确定": "OK",
  "这条解决什么": "What this solves",
  "只改 hosts，不装证书": "Only edits hosts, no certificates",
  "全部还原": "Restore all",
};

const EN: Dict = { ...COMMON_EN, ...BOOST_EN };



export function useI18n() {
  const prefs = useSyncExternalStore(subscribe, getPrefs, getPrefs);
  const t = useCallback((zh: string, vars?: Vars) => translate(zh, vars, prefs.locale, EN), [prefs.locale]);
  const td = useCallback((text: string) => translateDynamic(text, prefs.locale, BACKEND_EN), [prefs.locale]);
  return { ...prefs, t, td, tag: localeTag(prefs.locale) };
}

/* ---------------- 偏好控件 ---------------- */

const NEXT_THEME: Record<ThemeMode, ThemeMode> = {
  dark: "light",
  light: "system",
  system: "dark",
};

function MoonIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

function SystemIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="3" y="4" width="18" height="13" rx="1" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

export function PreferencePanel({ variant = "inline" }: { variant?: "inline" | "popover" }) {
  const { theme, locale, t } = useI18n();
  const themes: ThemeMode[] = ["dark", "light", "system"];
  return (
    <div className={variant === "popover" ? "pref-pop" : "pref-inline"}>
      <div className="pref-section">
        <span className="grow">{t("外观")}</span>
        <div className="pref-seg">
          {themes.map((m) => (
            <button key={m} className={theme === m ? "on" : ""} onClick={() => setTheme(m)}>
              {m === "dark" ? t("黑夜") : m === "light" ? t("白昼") : t("跟随系统")}
            </button>
          ))}
        </div>
      </div>
      <div className="pref-section">
        <span className="grow">{t("语言")}</span>
        <div className="pref-seg">
          <button className={locale === "zh" ? "on" : ""} onClick={() => setLocale("zh")}>中文</button>
          <button className={locale === "en" ? "on" : ""} onClick={() => setLocale("en")}>English</button>
        </div>
      </div>
    </div>
  );
}

export function PreferenceControls() {
  const { theme, locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const label = theme === "dark" ? t("外观：黑夜") : theme === "light" ? t("外观：白昼") : t("外观：跟随系统");

  return (
    <div className="pref-group" ref={ref}>
      <button className="pref-btn" title={label} aria-label={label} onClick={() => setTheme(NEXT_THEME[theme])}>
        {theme === "dark" ? <MoonIcon /> : theme === "light" ? <SunIcon /> : <SystemIcon />}
      </button>
      <button
        className="pref-btn mono"
        title={t("切换语言")}
        aria-label={t("切换语言")}
        onClick={() => setLocale(locale === "zh" ? "en" : "zh")}
      >
        {locale === "zh" ? "中" : "EN"}
      </button>
      <button className="pref-btn" title={t("外观")} aria-label={t("外观")} onClick={() => setOpen((v) => !v)}>
        <SlidersIcon />
      </button>
      {open && <PreferencePanel variant="popover" />}
    </div>
  );
}
