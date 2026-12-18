// 「ヘルプ」の「不具合を報告（GitHub）」で開く、不具合の報告の下書きの URL を作る（F-TEL-2、ADR-0026 の 6）。
// 下書きに書き込むのは版と環境だけ。モデルの中身・ファイル名・要素の名前は書き込まない。
import { browserOf, osOf } from "../usage/classes";

/** 不具合の報告の書式（.github/ISSUE_TEMPLATE/bug.yml）を開く URL。 */
const BUG_FORM = "https://github.com/modelith/modelith/issues/new?template=bug.yml";

/** ブラウザの種類ごとの、名前と、主な版を読む名乗りの語。 */
const BROWSERS = {
  edge: { name: "Edge", token: /\bEdg(?:e|A|iOS)?\/(\d+)/ },
  firefox: { name: "Firefox", token: /\b(?:Firefox|FxiOS)\/(\d+)/ },
  chrome: { name: "Chrome", token: /\b(?:Chrome|Chromium|CriOS)\/(\d+)/ },
  safari: { name: "Safari", token: /\bVersion\/(\d+)/ },
} as const;

/** OS の種類ごとの名前。 */
const OSES = { windows: "Windows", macos: "macOS", linux: "Linux", android: "Android", ios: "iOS" } as const;

/**
 * ブラウザの名乗り（User-Agent）から、ブラウザの名前と主な版を書く。見分けられなければ空。
 *
 * @param ua User-Agent の文字列
 * @returns 「名前 主な版」。版が読めなければ名前だけ、ブラウザを見分けられなければ空文字
 * @example
 * browserLabel("Mozilla/5.0 … Chrome/140.0.0.0 Safari/537.36")              // → "Chrome 140"
 * browserLabel("Mozilla/5.0 … Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0") // → "Edge 140"
 * browserLabel("Mozilla/5.0 … Version/18.1 Safari/605.1.15")                // → "Safari 18"
 * browserLabel("")                                                          // → ""
 */
export function browserLabel(ua: string): string {
  const kind = browserOf(ua);
  if (kind === "other") return "";
  const { name, token } = BROWSERS[kind];
  const major = token.exec(ua)?.[1];
  return major ? `${name} ${major}` : name;
}

/**
 * ブラウザの名乗り（User-Agent）から、OS の名前を書く。版は書かない（名乗りの OS の版は当てにならないため）。
 *
 * @param ua User-Agent の文字列
 * @returns OS の名前。見分けられなければ空文字
 * @example
 * osLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) …") // → "Windows"
 * osLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) …") // → "macOS"
 * osLabel("")                                              // → ""
 */
export function osLabel(ua: string): string {
  const kind = osOf(ua);
  return kind === "other" ? "" : OSES[kind];
}

/**
 * 不具合の報告の下書きを開く URL を作る。書式の「バージョン」と「ブラウザと OS」の欄に書き込む。
 *
 * @param version アプリの版（`__APP_VERSION__`）
 * @param commit ビルドのコミット（`__APP_COMMIT__`。無ければ空）
 * @param ua User-Agent の文字列
 * @returns GitHub の不具合の報告の書式を開く URL。見分けられない欄は書き込まない
 * @example
 * bugReportUrl("0.3.0-alpha.4", "3bf29a7c0ffee", "… (Windows NT 10.0; Win64; x64) … Chrome/140.0 …")
 * // → "https://github.com/modelith/modelith/issues/new?template=bug.yml&version=0.3.0-alpha.4+%283bf29a7%29&env=Chrome+140+%2F+Windows"
 * bugReportUrl("0.2.1", "", "")
 * // → "https://github.com/modelith/modelith/issues/new?template=bug.yml&version=0.2.1"
 */
export function bugReportUrl(version: string, commit: string, ua: string): string {
  const url = new URL(BUG_FORM);
  const short = commit.slice(0, 7);
  if (version) url.searchParams.set("version", short ? `${version} (${short})` : version);
  const env = [browserLabel(ua), osLabel(ua)].filter(Boolean).join(" / ");
  if (env) url.searchParams.set("env", env);
  return url.toString();
}
