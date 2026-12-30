// 見出しの「AI と使う」と、「ヘルプ」の「AI と使う…」で開くダイアログ（F-AI-5）。フォルダの場所を入れると、AI のアプリに登録するコマンドができ、コピーできる。
// AI との連携は、この画面ではなく AI のアプリの側から使うので、画面からは始め方だけを案内する。コマンドは manual.ts が作る。

import { t } from "../l10n";
import { $ } from "./dom";
import { aiCommand, folderPath, manualUrl, type AiApp } from "./manual";
import { closeMenus } from "./menubar";
import { openModal } from "./modal";

/** 開いているダイアログを閉じる操作（閉じていれば null）。 */
let closeDialog: (() => void) | null = null;

/** コマンドを示す欄と、コピーのボタン（AI のアプリごと）。 */
const ROWS: readonly { app: AiApp; command: string; copy: string }[] = [
  { app: "claude", command: "#aiClaude", copy: "#aiClaudeCopy" },
  { app: "codex", command: "#aiCodex", copy: "#aiCodexCopy" },
];

/** 「AI と使う」のダイアログを閉じ、開く前の要素へ入力を戻す（Q-8）。閉じていれば何もしない。 */
function hideAiGuide(): void {
  closeDialog?.();
  closeDialog = null;
}

/**
 * コピーの結果をダイアログの中に示す。トーストは裏の画面に出て、ダイアログに隠れて見えないため。
 *
 * @param text 示す文（"" なら消す）
 */
function showStatus(text: string): void {
  $("#aiStatus").textContent = text;
}

/** 「AI と使う」のダイアログを開く。 */
function showAiGuide(): void {
  closeMenus();
  showStatus("");
  closeDialog = openModal($("#aiDialog"));
  $("#aiFolder").focus();
}

/**
 * 入力欄のフォルダの場所で、アプリごとのコマンドを作り直して示す。何も入っていなければ、置き換える所が分かる仮の文字を入れる。
 */
function renderCommands(): void {
  const folder = folderPath($<HTMLInputElement>("#aiFolder").value) || t("app-ai-folder");
  for (const { app, command } of ROWS) $(command).textContent = aiCommand(app, __APP_VERSION__, folder);
}

/**
 * コマンドをクリップボードに入れて知らせる。フォルダの場所が入っていなければ、コピーせずに入力欄へ案内する。
 * ブラウザがコピーを許さなければ、選んでコピーするよう知らせる。
 *
 * @param app AI のアプリ
 */
async function copyCommand(app: AiApp): Promise<void> {
  const input = $<HTMLInputElement>("#aiFolder");
  const folder = folderPath(input.value);
  if (!folder) {
    showStatus(t("app-ai-folder-missing"));
    input.focus();
    return;
  }
  try {
    await navigator.clipboard.writeText(aiCommand(app, __APP_VERSION__, folder));
  } catch (e) {
    console.error(e);
    showStatus(t("app-ai-copy-failed"));
    return;
  }
  showStatus(t("app-ai-copied"));
}

/** 「AI と使う」のダイアログに、動いている版のコマンドとマニュアルへのリンクを入れ、操作（開く・入力・コピー・閉じる・Esc）をつなぐ。起動時に 1 回呼ぶ。 */
export function initAiGuide(): void {
  renderCommands();
  $("#aiFolder").addEventListener("input", renderCommands);
  for (const { app, copy } of ROWS) $(copy).onclick = () => void copyCommand(app);
  $<HTMLAnchorElement>("#aiManual").href = manualUrl(__APP_VERSION__, "guide/ai");
  $("#btnAi").onclick = showAiGuide;
  $("#btnAiGuide").onclick = showAiGuide;
  $("#aiClose").onclick = hideAiGuide;
  $("#aiDialog").addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") hideAiGuide();
  });
}
