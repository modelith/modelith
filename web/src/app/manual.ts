// 動いている版に合ったマニュアルの場所と、AI のアプリに登録するコマンドを決める（Q-9・F-AI-5）。判断だけの純粋関数。
// 「ヘルプ」のリンクをつなぐのは main.ts、「AI と使う」のダイアログに出すのは ai-guide.ts。

/** 利用者向けのマニュアルのサイト。安定版のマニュアルは直下、プレリリースのマニュアルは /next/ にある。 */
const MANUAL_SITE = "https://modelith.github.io";

/** コマンドを案内する AI のアプリ（登録のコマンドの名前）。 */
export type AiApp = "claude" | "codex";

/**
 * 版の名前がプレリリース（alpha・beta・rc など、番号の後ろに `-` が付く版）かを返す。
 *
 * @param version 版の名前（SemVer）
 * @returns プレリリースなら true
 * @example
 * isPrerelease("0.3.0-rc.1") // → true
 * isPrerelease("0.3.0")      // → false
 */
function isPrerelease(version: string): boolean {
  return /^\d+\.\d+\.\d+-/.test(version);
}

/**
 * 動いている版のマニュアルのページの URL を作る。
 *
 * @param version アプリの版（`__APP_VERSION__`）
 * @param page ページ（サイトの版のフォルダからのパス）
 * @returns 正式版なら安定版のマニュアル、プレリリースならプレビュー版のマニュアルの URL
 * @example
 * manualUrl("0.3.0", "guide/ai")      // → "https://modelith.github.io/guide/ai"
 * manualUrl("0.3.0-rc.1", "guide/ai") // → "https://modelith.github.io/next/guide/ai"
 */
export function manualUrl(version: string, page: string): string {
  return `${MANUAL_SITE}/${isPrerelease(version) ? "next/" : ""}${page}`;
}

/**
 * 入力されたフォルダの場所を、コマンドに入れられる形にする。前後の空白、コピーしたときに付く引用符（Windows の「パスのコピー」）、
 * 末尾の区切りを取る。
 *
 * @param input 入力欄の文字
 * @returns フォルダの場所。何も入っていなければ ""
 * @example
 * folderPath(' "C:\\models\\kettle\\" ') // → "C:\\models\\kettle"
 * folderPath("/Users/you/my model/")   // → "/Users/you/my model"
 * folderPath("  ")                     // → ""
 */
export function folderPath(input: string): string {
  const path = input.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  const isRoot = /^([A-Za-z]:)?[\\/]$/.test(path);
  return isRoot ? path : path.replace(/[\\/]+$/, "");
}

/**
 * フォルダの場所を、ターミナルに貼り付けられるように引用符で囲む。macOS と Linux の場所（`/`・`~` で始まる）では、
 * 引用符の中でも特別な意味を持つ文字を打ち消し、先頭の `~` をホームのフォルダに直す（引用符の中では展開されないため）。
 *
 * @param path フォルダの場所
 * @returns 引用符で囲んだ場所
 * @example
 * quoted("/Users/you/my model") // → '"/Users/you/my model"'
 * quoted("~/models")            // → '"$HOME/models"'
 * quoted("C:\\models")          // → '"C:\\models"'
 */
function quoted(path: string): string {
  if (!/^[/~]/.test(path)) return `"${path}"`;
  const escaped = path.replace(/[\\"$`]/g, "\\$&");
  return `"${escaped.replace(/^~(?=\/|$)/, "$$HOME")}"`;
}

/**
 * AI のアプリに Modelith を登録するコマンドを作る。npm では、プレリリースは `next`、正式版は `latest`（印を省いたとき）で配っている（F-AI-4）。
 * Claude Code は、既定では登録したときのフォルダでしか使えないので、どこで開いても使える登録（`--scope user`）にする。Codex はいつもそうなる。
 *
 * @param app AI のアプリ
 * @param version アプリの版（`__APP_VERSION__`）
 * @param folder モデルのフォルダの場所
 * @returns ターミナルに貼り付けるコマンド
 * @example
 * aiCommand("claude", "0.3.0", "/Users/you/my model")
 * // → 'claude mcp add --scope user modelith -- npx -y modelith-cli mcp "/Users/you/my model"'
 * aiCommand("codex", "0.3.0-rc.1", "C:\\models")
 * // → 'codex mcp add modelith -- npx -y modelith-cli@next mcp "C:\\models"'
 */
export function aiCommand(app: AiApp, version: string, folder: string): string {
  const add = app === "claude" ? "claude mcp add --scope user" : "codex mcp add";
  return `${add} modelith -- npx -y modelith-cli${isPrerelease(version) ? "@next" : ""} mcp ${quoted(folder)}`;
}
