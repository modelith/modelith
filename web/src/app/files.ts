// ファイル操作の UI（ADR-0010）：エクスプローラー・ファイルメニュー・ショートカット・未保存の警告・外部での変更の読み直し。
// 判断はワークスペース（web/src/workspace）に任せ、ここは操作を受けて結果を画面に出すだけ。

import { readLayout, removeLayoutComment, type ProjectFileResult, type RewrittenFile } from "../core";
import { BrowserFileProvider, type PickedFile } from "../files/browser-file";
import { handleStoreTooNew, idbHandleStore } from "../files/idb-handle-store";
import { hasFsAccess, LocalFolderProvider, MAX_TREE_FILES, type FsApi } from "../files/local-folder";
import { childPath, movedPath, nameProblem, parentPath, pathFromFolder, renameSelectionEnd } from "../files/entry-names";
import { hasFolderEdits, hasFolderFiles, ProviderRegistry, type DirEntry, type FileProvider, type FileRef, type RecentFolder } from "../files/types";
import { AutoSaver, browserTimer } from "../workspace/autosave";
import { kvDraftStore } from "../workspace/drafts";
import { filesChange } from "../workspace/project-files";
import { afterRestore, findFile, keptDraftsNotice, kvSessionStore, lostDraftsNotice, planStart, sampleDraft, type Session } from "../workspace/session";
import { layoutNameFor, PROJECT_FILE, suggestName, Workspace, type Doc, type StartWith } from "../workspace/workspace";
import { t } from "../l10n";
import { fit } from "./canvas";
import { ask } from "./dialog";
import { $, closest, esc, isFormField, store } from "./dom";
import { composing, globalShortcut } from "./keyboard";
import { modalOpen } from "./modal";
import { flushEdit } from "./editor";
import { download } from "./export";
import { dropHistory, recordHistory, seedHistory, useHistory } from "./history";
import { layoutFromJson, type Layout } from "../render/layout";
import { isEmptyLayout, keepExtras, layoutNotSavedNote, parseLayoutFile, serializeLayout, writeLock } from "../render/layout-file";
import { clearSel, S } from "./state";
import { addPlugin, initPlugins, openPlugins, pluginExplorerHtml, reloadPlugins, type PickedPluginFolder } from "./plugin-panel";
import { pluginFolderPath } from "./plugins";
import { idbBrowserPlugins, idbPluginData } from "../plugins/browser-store";
import { importedDocName } from "../plugins/transfer";
import { projectNotice, projectTitle } from "./project";
import { coreClient, loadLayout, onAnalyzedProject, onLayoutChange, onTextChange, renderProblems, reparse, setText, settled, toast, toastFailure } from "./sync";
import { moveDocTabsMemory, openTabs, switchDocTabs } from "./panels";
import { closeCtx, openCtx, type CtxItem } from "./ctxmenu";
import { deleteFolderText, deleteText, FILE_MENU_LABEL, fileMenuItems, type FileMenuAction, type FileMenuTarget } from "./file-menu";
import { docTabsId } from "./doc-tabs";
import { fileProblems, fileStatus, folderStatus, statusBadge, statusClass, type FileStatus } from "./project-problems";
import { scrollEditorTo } from "./render";
import { editStartText, externalNotice } from "./external-change";
import { saveErrorText } from "./error-text";
import { opsIdle } from "./intent";
import { onOpenProjectFile, onRewriteProjectFiles } from "./other-file";
import { usage } from "./usage";

const AUTOSAVE_KEY = "modelith-autosave";
const SIDE_KEY = "modelith-side";

/** 仮に開いたファイルの案内（F-FILE-17）。 */
const PREVIEW_HINT = t("app-files-preview-hint");
/** 横のパネルの種類。 */
type Side = "files" | "model" | "views";
/** 設定「起動時にサンプルを開く」を有効にしたら "1" を置くキー（F-FILE-13）。 */
const START_SAMPLE_KEY = "modelith-start-sample";

let ws: Workspace;
let local: LocalFolderProvider | null = null;
let browser: BrowserFileProvider;
let auto: AutoSaver;
let autoSave = false;
/** プロジェクトの一覧（開いたフォルダ。最後に開いた順。F-PROJ-3）。フォルダを開いていないときのエクスプローラーに出す。 */
let recents: RecentFolder[] = [];
/**
 * テキスト欄に表示している文書。編集はこの文書に書き込む。
 * ワークスペースの「表示中」は開く操作の途中で先に切り替わるため、それに頼ると入力の反映待ちが別の文書に入る。
 */
let shownKey: string | null = null;
/** 開いているフォルダのツリーで、閉じているフォルダのパス。 */
const collapsed = new Set<string>();
/** 古い形式の配置を移すか、もう尋ねた文書（ファイルを開いたときに一度だけ尋ねる、C-6）。 */
const legacyAsked = new Set<string>();
/** 読み取りを頼んだプロジェクトの設定ファイル（フォルダの id と設定ファイルのテキスト）。無ければ null。 */
let projectKey: string | null = null;
/** 開いているフォルダのプロジェクトの設定を読み取った結果（ADR-0019）。まだ読み取っていない・設定ファイルが無ければ null。 */
let project: ProjectFileResult | null = null;
/** サンプルの文書（起動したときに開く）。 */
let sampleDoc: Sample;
/** 「サンプルを開く」の一覧に出すサンプル（F-FILE-20）。 */
let sampleList: SampleChoice[] = [];
/**
 * 「前回の続きを開く」を示して、利用者の操作を待っている前回の続き（F-FILE-13）。フォルダを開く許可が要るときだけ。
 * folder は前回のフォルダの名前、drafts は起動したときに下書きを戻した結果。待っていなければ null。
 */
let resumeAsk: { session: Session; folder: string; drafts: StartWith } | null = null;
/** 「前回の続きを開く」で前回の続きを戻し、その解析結果が届いた後に呼ぶ（図のタブを戻す）。 */
let onResumed: () => void = () => {};

/**
 * まだ使われていない無題の名前を作る（untitled-1.sysml から順に空いている番号）。
 *
 * @returns 無題のファイル名
 * @example
 * // 開いている文書が無い
 * untitledName() // → "untitled-1.sysml"
 * // untitled-1.sysml を開いている
 * untitledName() // → "untitled-2.sysml"
 */
function untitledName(): string {
  const used = new Set(ws.list().map((d) => d.name));
  let n = 1;
  while (used.has(`untitled-${n}.sysml`)) n++;
  return `untitled-${n}.sysml`;
}

/**
 * テキスト欄に表示している文書の名前を返す（新しい package の名前の候補に使う。F-EDIT-7）。
 *
 * @returns 文書の名前。表示している文書が無ければ "untitled.sysml"
 * @example
 * // vehicle.sysml を表示中
 * shownDocName() // → "vehicle.sysml"
 * // 表示している文書が無い
 * shownDocName() // → "untitled.sysml"
 */
export const shownDocName = (): string => (shownKey ? ws.get(shownKey)?.name : undefined) ?? "untitled.sysml";

/* ---- 文書の表示 ---- */

/**
 * 文書の配置を読む。配置ファイルが無ければ、古い形式（テキスト内の @layout コメント）から読む（ADR-0005 の移行）。
 * 古い形式から読んだ配置は、開いたときの状態として扱い、変更の印は付けない（ワークスペースの配置の初期値にする）。
 * 配置ファイルが読めない・この版の知らない機能を含むときは、この版では配置を保存しないことを、理由とともにトーストで知らせる（ADR-0023）。
 *
 * @param doc 文書
 * @returns 配置と、古い形式から読んだか（legacy）
 * @example
 * // 配置ファイルのある文書
 * layoutOf(doc) // → { layout: 配置ファイルの配置, legacy: false }
 * // 配置ファイルが無く、テキストに @layout コメントも無い
 * layoutOf(doc) // → { layout: 空の配置, legacy: false }
 */
function layoutOf(doc: Doc): { layout: Layout; legacy: boolean } {
  if (doc.layout) {
    const lock = writeLock(doc.savedLayout);
    if (lock) toast(t("app-files-layout-locked", { name: doc.name, reason: lock }));
    return { layout: parseLayoutFile(doc.layout).layout, legacy: false };
  }
  const layout = layoutFromJson(readLayout(doc.text, []));
  const legacy = !isEmptyLayout(layout);
  if (legacy) ws.initLayout(doc.key, serializeLayout(layout));
  return { layout, legacy };
}

/**
 * 文書を表示中にし、テキストと図をその内容にする（F-FILE-4）。反映待ちの入力は切り替える前の文書に書き込み、
 * 履歴を文書のものに切り替え、選択を解く。解析結果が届いたら図を画面に合わせ、
 * 古い形式の配置があれば配置ファイルに移すかを一度だけ尋ねる。key の文書が無ければ何もしない。
 *
 * @param key 文書のキー
 */
function showDoc(key: string): void {
  flushEdit(); // 反映待ちの入力は、切り替える前の文書（shownKey）に書き込む
  const doc = ws.get(key);
  if (!doc) return;
  endResumeAsk();
  shownKey = key;
  coreClient().focus(ws.folderPath(key));
  ws.activate(key);
  useHistory(key);
  clearSel();
  S.prevSig = new Map();
  const { layout, legacy } = layoutOf(doc);
  loadLayout(layout);
  setText(doc.text, { noHistory: true });
  // 図のタブは、ファイルごとに最後に開いていたものに戻す（F-VIEW-17）
  switchDocTabs(docTabsId(doc));
  recordHistory();
  // 図を画面に合わせるのは、その文書の解析結果が届いてから（ADR-0016）
  void settled().then(() => {
    if (shownKey === key) fit();
  });
  // 配置ファイルに移せるときだけ尋ねる（保存先の無い文書では移せない）
  if (legacy && doc.layoutHome === "sibling" && !legacyAsked.has(key)) void offerLegacyMove(key);
}

/**
 * 古い形式の配置（@layout コメント）を配置ファイルに移すかを尋ねる。黙って消さない（ADR-0005、C-6）。
 * 移すを選べば、テキストからコメントを消して配置ファイル側に移す（保存するまでファイルは変わらない）。
 *
 * @param key 文書のキー
 */
async function offerLegacyMove(key: string): Promise<void> {
  legacyAsked.add(key);
  const doc = ws.get(key);
  if (!doc) return;
  const r = await ask(t("app-files-legacy-layout-title"), t("app-files-legacy-layout-text", { name: doc.name, layout: layoutNameFor(doc.name) }), [
    { id: "keep", label: t("app-files-legacy-layout-keep") },
    { id: "move", label: t("app-files-legacy-layout-move"), kind: "primary" },
  ]);
  if (r?.id !== "move" || shownKey !== key) return;
  const text = removeLayoutComment(doc.text);
  ws.moveLegacyLayout(key, text);
  setText(text, { fromText: true });
  toast(t("app-files-legacy-layout-moved"));
}

/**
 * 開いている文書が無い状態にする（F-FILE-14）。新しい文書は作らず、テキストと図を空にし、
 * どの文書にも属さない空の履歴に切り替え、選択を解いて、開いているファイルが無いことの案内を出す。
 */
function showNoDoc(): void {
  shownKey = null;
  coreClient().focus(null);
  useHistory(null);
  clearSel();
  S.prevSig = new Map();
  loadLayout({});
  setText("", { noHistory: true });
  renderFiles();
}

/** 表示中の文書（無ければ最初の文書）を表示する。開いている文書が無ければ、その案内を出す（F-FILE-14）。 */
function showCurrent(): void {
  const doc = ws.active() ?? ws.list()[0];
  if (doc) showDoc(doc.key);
  else showNoDoc();
}

/* ---- コマンド ---- */

/**
 * ファイルを選ばせて開き、表示する（F-FILE-2・F-FILE-10）。開けなければ理由をトーストで知らせる。
 */
async function openFile(): Promise<void> {
  const picker = local ?? browser;
  try {
    const doc = await ws.openWith(picker);
    if (doc) showDoc(doc.key);
  } catch (e) {
    toastFailure(t("app-files-open-failed"), e);
  }
}

/**
 * フォルダを選ばせて開き、エクスプローラーを表示する（F-FILE-1）。開いたフォルダはプロジェクトの一覧の先頭に入る（F-PROJ-3）。
 * フォルダを扱えないブラウザでは何もしない。
 */
async function openFolder(): Promise<void> {
  if (!local) return;
  try {
    if (await ws.openFolder(local)) folderChanged();
  } catch (e) {
    toastFailure(t("app-files-open-folder-failed"), e);
  }
  await refreshRecents();
}

/**
 * プロジェクトの一覧のフォルダを開く（今のフォルダと切り替える。F-PROJ-3）。許可が得られなければトーストで知らせる。
 * 開けなかった（移動・削除された）ときは、そのことを示して、一覧から外すかを尋ねる。
 *
 * @param id 一覧の項目の名前
 */
async function openRecent(id: string): Promise<void> {
  if (!local) return;
  flushQuiet();
  const name = recents.find((r) => r.id === id)?.name ?? "";
  try {
    if (await ws.openRecentFolder(local, id)) folderChanged();
    else toast(t("app-files-folder-permission-denied"));
  } catch (e) {
    console.error(e);
    const r = await ask(t("app-files-recent-missing-title"), t("app-files-recent-missing-text", { name }), [
      { id: "keep", label: t("app-files-recent-missing-keep") },
      { id: "forget", label: t("app-files-recent-missing-forget"), kind: "primary" },
    ]);
    if (r?.id === "forget") await local.forgetRecent(id);
  }
  await refreshRecents();
}

/**
 * 開いているフォルダを閉じる（F-PROJ-3）。開いているファイルは開いたまま残す。
 */
async function closeFolder(): Promise<void> {
  flushQuiet();
  ws.closeFolder();
  folderChanged();
  await refreshRecents();
}

/**
 * プロジェクトの一覧からフォルダを外す（F-PROJ-3）。フォルダとその中身には触れない。
 *
 * @param id 一覧の項目の名前
 */
async function forgetRecent(id: string): Promise<void> {
  await local?.forgetRecent(id);
  await refreshRecents();
}

/**
 * 開いているフォルダが変わった（開いた・切り替えた・閉じた）後に、前のフォルダの表示の覚えを捨て、ファイルの一覧を出す。
 * 表示中のファイルが、新しいフォルダの中のファイルかどうかをコアに伝え直す。
 */
function folderChanged(): void {
  if (ws.folder()) usage().step("folderOpened");
  endResumeAsk();
  collapsed.clear();
  showSide("files");
  if (shownKey) {
    coreClient().focus(ws.folderPath(shownKey));
    reparse(false);
  }
}

/** プロジェクトの一覧を読み直し、エクスプローラーを描き直す（F-PROJ-3）。 */
async function refreshRecents(): Promise<void> {
  recents = (await local?.recentFolders()) ?? [];
  renderFiles();
}

/**
 * プロジェクトの一覧に出す名前。プロジェクト名がフォルダ名と違えば、フォルダ名を添える。
 *
 * @param r 一覧の項目
 * @returns 出す名前
 * @example
 * recentLabel({ id: "1", name: "water", project: "給水" })  // → "給水（フォルダ water）"
 * recentLabel({ id: "2", name: "water", project: null })    // → "water"
 * recentLabel({ id: "3", name: "water", project: "water" }) // → "water"
 */
const recentLabel = (r: RecentFolder): string => (r.project && r.project !== r.name ? t("app-files-recent-label", { project: r.project, folder: r.name }) : r.name);

/**
 * 開いているフォルダの見出し（名前 ▾）を押したときの、プロジェクトの一覧のメニューを、見出しのすぐ下に出す（F-PROJ-3）。
 * ほかのフォルダに切り替える・ほかのフォルダを開く・フォルダを閉じる。
 *
 * @param anchor 押した見出しの名前の要素
 */
async function openProjectMenu(anchor: Element): Promise<void> {
  const f = ws.folder();
  if (!local || !f) return;
  recents = await local.recentFolders();
  const current = local.recentIdOf(f.ref);
  const others = recents.filter((r) => r.id !== current);
  const items: CtxItem[] = [{ head: t("app-files-project-list") }];
  for (const r of others) items.push({ label: recentLabel(r), act: () => void openRecent(r.id) });
  if (others.length) items.push({ sep: true });
  items.push({ label: t("app-files-project-menu-open-other"), act: () => void openFolder() }, { label: t("app-files-project-menu-close"), act: () => void closeFolder() });
  // 取り返しがつかないので、ほかの項目から離して最後に置く（F-PROJ-4）
  if (hasFolderEdits(f.source)) items.push({ sep: true }, { label: t("app-files-project-menu-delete"), act: () => void deleteOpenFolder() });
  closeCtx();
  const r = anchor.getBoundingClientRect();
  openCtx(r.left, r.bottom + 2, items);
}

/**
 * 開いているフォルダを中身ごと削除する（F-PROJ-4）。取り返しがつかないので 2 回確かめる。
 * 1 回目は消えるものと元に戻せないことを示し、2 回目はフォルダの名前を入力してもらい、合っていたときだけ削除する。
 * 削除したら、そのフォルダのファイルを閉じてフォルダを閉じる。できなければ理由をトーストで知らせる。
 */
async function deleteOpenFolder(): Promise<void> {
  const f = ws.folder();
  if (!f) return;
  flushQuiet();
  const name = f.ref.name;
  const docs = ws.list().filter((d) => ws.folderPath(d.key) !== null);
  const unsaved = docs.filter((d) => ws.isDirty(d)).map((d) => d.name);
  const first = await ask(t("app-files-delete-folder-title"), deleteFolderText(name, unsaved), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "next", label: t("app-files-delete-folder-next"), kind: "danger" },
  ]);
  if (first?.id !== "next") return;
  const second = await ask(t("app-files-delete-folder-confirm-title"), t("app-files-delete-folder-confirm-text", { name }), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "delete", label: t("app-files-delete-folder-confirm-button"), kind: "danger" },
  ], { value: "", label: t("app-files-delete-folder-confirm-field") });
  if (second?.id !== "delete") return;
  if (second.value.trim() !== name) return toast(t("app-files-delete-folder-name-mismatch"));
  const wasShown = docs.some((d) => d.key === shownKey);
  try {
    await ws.deleteFolder();
  } catch (e) {
    toastFailure(t("app-files-delete-folder-failed"), e);
    return;
  }
  for (const d of docs) dropHistory(d.key);
  folderChanged();
  if (wasShown) showCurrent();
  toast(t("app-files-delete-folder-done", { name }));
  await refreshRecents();
}

/**
 * ファイルメニューの「最近開いたフォルダ」と「フォルダを閉じる」を、今の状態に合わせて描く（F-PROJ-3）。ファイルメニューを開くたびに呼ぶ。
 * 開いているフォルダは「最近開いたフォルダ」に出さない。フォルダを扱えないブラウザ・一覧が空なら、見出しごと出さない。
 */
async function renderRecentMenu(): Promise<void> {
  const f = ws.folder();
  $("#btnCloseFolder").hidden = !f;
  recents = (await local?.recentFolders()) ?? [];
  const current = f && local ? local.recentIdOf(f.ref) : null;
  const items = recents.filter((r) => r.id !== current);
  $("#recentMenu").innerHTML = items.length
    ? `<div class="phead">${esc(t("app-files-recent-menu-heading"))}</div>` +
      items.map((r) => `<button data-recent-menu="${esc(r.id)}" title="${esc(t("app-files-recent-open-hint", { name: r.name }))}">${esc(recentLabel(r))}</button>`).join("")
    : "";
}

/**
 * 空の無題の文書を作って表示する（F-FILE-3）。
 */
function newUntitled(): void {
  showDoc(ws.newUntitled(untitledName(), "").key);
}

/**
 * サンプルを、新しい無題の文書として開いて表示する（「サンプルを開く」）。
 *
 * @param sample サンプルの文書（名前・テキスト・配置ファイルの文字列）
 */
function openSample(sample: Sample): void {
  usage().step("sampleOpened");
  showDoc(ws.newUntitled(sample.name, sample.text, sample.layout).key);
}

/**
 * 起動したときのサンプル（電気ケトル）を表示する（操作の案内。F-GUIDE-1）。手を付けていないサンプルを開いていればそれを使い、無ければ新しく開く。
 */
export function openStartSample(): void {
  const key = sampleDraft(ws.list(), sampleDoc);
  if (key) showDoc(key);
  else openSample(sampleDoc);
}

/**
 * サンプルの一覧（分野ごとの名前と説明）を出し、選んだサンプルを、説明に書いた図のタブを並べて開く（「サンプルを開く」。F-FILE-20）。
 * 始めは一覧の最初のサンプルを選んでおく。やめたら何もしない。
 */
async function chooseSample(): Promise<void> {
  const first = sampleList[0];
  if (!first) return;
  const r = await ask(t("app-files-samples-title"), t("app-files-samples-text"), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "ok", label: t("app-files-samples-open"), kind: "primary" },
  ], undefined, undefined, { label: t("app-files-samples-pick-label"), value: first.id, options: sampleList.map((s) => ({ id: s.id, label: s.title, note: s.note })) });
  if (r?.id !== "ok") return;
  const picked = sampleList.find((s) => s.id === r.option);
  if (!picked) return;
  openSample(picked.doc);
  // 図の対象は解析結果から選ぶので、届いてから開く。待つ間に別のファイルへ移っていたら、そのファイルのタブは変えない
  const key = shownKey;
  await settled();
  if (shownKey === key) openTabs(picked.views);
}

/**
 * モデルのファイル名として使えるか（拡張子が .sysml か .kerml。大文字・小文字は問わない）。使えなければ理由をトーストで伝える。
 *
 * @param path ファイル名（フォルダからの相対パス）
 * @returns 使えるなら true
 * @example
 * isModelPath("models/a.sysml") // → true
 * isModelPath("a.KERML")        // → true
 * isModelPath("a.txt")          // → false（トーストで知らせる）
 */
function isModelPath(path: string): boolean {
  if (/\.(sysml|kerml)$/i.test(path)) return true;
  toast(t("app-files-model-extension-required"));
  return false;
}

/**
 * 開いているフォルダに新しいファイルを作る（F-FILE-3）。ファイル名を尋ね、作れたら表示する。作れなければ理由をトーストで知らせる。
 */
async function newFileInFolder(): Promise<void> {
  const r = await ask(t("app-files-new-file-title"), t("app-files-new-file-path-text"), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "ok", label: t("app-files-button-create"), kind: "primary" },
  ], { value: "untitled.sysml", label: t("app-files-field-file-name") });
  if (r?.id !== "ok") return;
  const path = r.value.trim();
  if (!isModelPath(path)) return;
  try {
    showDoc((await ws.createFile(path, "")).key);
  } catch (e) {
    toastFailure(t("app-files-create-failed"), e);
  }
}

/**
 * 保存する（as なら名前を付けて保存。F-FILE-2・F-FILE-3）。競合したら利用者に選ばせる（F-FILE-7）。
 * 配置の保存先が無いときは、保存先を選んでもらう（ADR-0005、F-VIEW-6）。保存の前に、図の操作と入力の反映を待つ。
 *
 * @param key 文書のキー
 * @param as 名前を付けて保存するなら true（既定 false）
 */
async function save(key: string, as = false): Promise<void> {
  // 直前の図の操作（コアの返事待ち）と、反映待ちの入力を、保存する内容に入れる
  await opsIdle();
  flushQuiet();
  const doc = ws.get(key);
  if (!doc) return;
  try {
    // フォルダを扱えるブラウザでは、新しいファイルはフォルダと名前を選んでもらい、配置ファイルも隣に作る
    if (local && (as || !doc.ref)) return await saveIntoFolder(key);
    const outcome = as ? await ws.saveAs(key, browser) : await ws.save(key, browser);
    if (outcome === "conflict") return await resolveConflict(key);
    if (outcome !== "saved") return;
    const note = layoutNotSavedNote(doc.savedLayout);
    toast((ws.canWriteInPlace(doc) ? t("app-files-saved", { name: doc.name }) : t("app-files-saved-by-download", { name: doc.name })) + note);
    usage().count(ws.canWriteInPlace(doc) ? "saves.folder" : "saves.download");
    usage().step("saved");
    if (ws.layoutUnsaved(doc)) await offerFolderForLayout(key);
  } catch (e) {
    // 他のアプリに消されたファイルは、「名前を付けて保存」で保存し直せることも伝える（F-FILE-2、#243）
    console.warn("save failed:", e);
    toast(t("app-files-save-failed", { reason: saveErrorText(e) }));
  }
}

/**
 * 保存先のフォルダ（開いていなければ選んでもらう）と名前を選んでもらい、モデルと配置ファイルを一緒に作る（F-VIEW-6）。
 *
 * @param key 文書のキー
 */
async function saveIntoFolder(key: string): Promise<void> {
  if (!local) return;
  if (!ws.folder()) {
    if (!(await ws.openFolder(local))) return;
    showSide("files");
  }
  const doc = ws.get(key);
  const f = ws.folder();
  if (!doc || !f) return;
  const r = await ask(t("app-files-save-as-title"), t("app-files-save-as-text", { folder: f.ref.name }), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "ok", label: t("app-files-save-as-button"), kind: "primary" },
  ], { value: doc.ref?.path ?? suggestName(doc.name), label: t("app-files-field-file-name") });
  if (r?.id !== "ok") return;
  const path = r.value.trim();
  if (!isModelPath(path)) return;
  await ws.saveToFolder(key, path);
  toast(t("app-files-saved", { name: doc.name }));
  usage().count("saves.folder");
  usage().step("saved");
}

/**
 * 1 つだけ開いたファイルの配置に保存先が無いとき、そのファイルのあるフォルダを開くよう尋ねる（F-VIEW-6）。
 * 開いたフォルダにそのファイルがあれば、配置も保存する。無ければその旨をトーストで知らせる。
 *
 * @param key 文書のキー
 */
async function offerFolderForLayout(key: string): Promise<void> {
  const doc = ws.get(key);
  if (!doc || !local) return;
  const r = await ask(t("app-files-layout-home-title"), t("app-files-layout-home-text", { name: doc.name }), [
    { id: "later", label: t("app-files-layout-home-later") },
    { id: "open", label: t("app-files-layout-home-open"), kind: "primary" },
  ]);
  if (r?.id !== "open") return;
  const outcome = await ws.attachToFolder(key, local);
  if (outcome === "notInFolder") return toast(t("app-files-layout-home-not-in-folder", { name: doc.name }));
  if (outcome !== "attached") return;
  showSide("files");
  if ((await ws.save(key, browser)) === "saved") toast(t("app-files-layout-saved-too"));
}

/**
 * 保存しようとしたファイル（か、その図の配置を保存する配置ファイル）が他のアプリで変わっていたとき、上書き・読み直し・やめるを選ばせる（F-FILE-7）。
 *
 * @param key 文書のキー
 */
async function resolveConflict(key: string): Promise<void> {
  const doc = ws.get(key);
  if (!doc) return;
  const text = doc.stale ? t("app-files-conflict-file-text", { name: doc.name }) : t("app-files-conflict-layout-text", { name: doc.name });
  const r = await ask(t("app-files-conflict-title"), text, [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "reload", label: t("app-files-conflict-reload") },
    { id: "overwrite", label: t("app-files-conflict-overwrite"), kind: "danger" },
  ]);
  if (r?.id === "overwrite") {
    if (doc.layoutStale && !(await keepNewerLayout(key))) return;
    await ws.save(key, browser, { force: true });
    toast(t("app-files-overwritten", { name: doc.name }));
  } else if (r?.id === "reload") {
    await ws.reload(key);
    if (shownKey === key) showDoc(key);
  }
}

/**
 * 他のアプリで変わった配置ファイルに上書きする前に、今のファイルを読み直し、新しい版の内容を守る（C-11、ADR-0023 §3。#226）。
 * この版では書けないファイル（読めない・知らない requires）なら、自分の配置を捨ててファイルの配置を表示し、理由を知らせる。
 * 書けるファイルなら、ファイルにある知らない項目を自分の配置に書き戻す。
 *
 * @param key 文書のキー
 * @returns 上書きを続けてよければ true。配置ファイルを守るため上書きをやめたら false
 * @example
 * await keepNewerLayout(key) // → true（他のアプリが "writer" を足しただけ。自分の配置に "writer" を書き戻して上書きする）
 * await keepNewerLayout(key) // → false（他のアプリが "requires": ["shared-layers"] を書いた。ファイルの配置を表示し、理由を知らせる）
 */
async function keepNewerLayout(key: string): Promise<boolean> {
  const doc = ws.get(key);
  const disk = await ws.reloadSavedLayout(key);
  if (!doc || disk === null) return true;
  const lock = writeLock(disk);
  if (lock) {
    ws.setLayout(key, disk);
    if (shownKey === key) showDoc(key);
    toast(t("app-files-layout-kept-newer", { reason: lock, name: doc.name }));
    if (doc.text !== doc.savedText) await ws.save(key, browser, { force: true });
    return false;
  }
  ws.setLayout(key, keepExtras(doc.layout, disk));
  return true;
}

/**
 * 文書を閉じる。反映待ちの入力を先に表示中の文書に書き込み、失われる変更（未保存の変更、保存先の無い文書の中身）があれば、保存するかを確かめる（F-FILE-5）。
 * 表示中の文書を閉じたら、残りの文書を表示する。残りが無ければ新しい文書は作らず、開いているファイルが無いことの案内を出す（F-FILE-14）。履歴も捨てる。
 *
 * @param key 文書のキー
 */
async function closeDoc(key: string): Promise<void> {
  flushQuiet();
  const doc = ws.get(key);
  if (!doc) return;
  if (ws.isDirty(doc) || (!doc.ref && doc.text.trim())) {
    const r = await ask(t("app-files-close-title"), doc.ref ? t("app-files-close-save-changes", { name: doc.name }) : t("app-files-close-no-home", { name: doc.name }), [
      { id: "cancel", label: t("app-files-button-cancel") },
      { id: "discard", label: t("app-files-close-discard"), kind: "danger" },
      { id: "save", label: t("app-files-close-save"), kind: "primary" },
    ]);
    if (!r || r.id === "cancel") return;
    if (r.id === "save") {
      await save(key);
      if (ws.isDirty(doc) || !doc.ref) return; // 保存をやめた・競合した
    }
  }
  const wasActive = shownKey === key;
  ws.close(key);
  dropHistory(key);
  if (wasActive) showCurrent();
}

/**
 * 開いているフォルダのファイルをパスで開いて表示する（ほかのファイルの要素の案内・問題一覧のほかのファイルの行から。ADR-0021 §5・§6）。
 * 位置を渡せば、開いた後にテキストのその位置へ移る。見つからない・開けないときは、トーストで知らせる。
 *
 * @param path フォルダからのパス
 * @param at 開いた後に移るテキストの位置（UTF-16。無ければ移らない）
 */
function openInFolder(path: string, at?: number): void {
  const f = ws.folder();
  const ref = f ? findFile(f.entries, path) : null;
  if (!ref) return toast(t("app-files-not-in-folder", { path }));
  flushEdit();
  void ws.openRef(ref, { preview: true }).then(
    (d) => {
      showDoc(d.key);
      if (at !== undefined) moveCaret(at);
    },
    (err: unknown) => toastFailure(t("app-files-open-failed"), err),
  );
}

/**
 * プロジェクトのほかのファイルを、書き換えた後のテキストにする（名前の変更で、ほかのファイルの参照を変えるとき。ADR-0021、F-EDIT-3）。
 * ファイルは開いて未保存の変更として持つ（ディスクには書かない）。書き換える前の版を履歴に残し、自動保存が有効なら保存を予約する。
 *
 * @param files ファイルのパスと、書き換えた後のテキスト
 * @returns 書き換えたファイルの名前。どれかを読めない・他のアプリで変わっていたら、どれも書き換えずに例外（Error）で拒否する
 * @example
 * await rewriteOthers([{ path: "app.sysml", text: "package App { part c : Shop::Basket; }" }]) // → ["app.sysml"]（app.sysml が開いて未保存になる）
 */
async function rewriteOthers(files: readonly RewrittenFile[]): Promise<string[]> {
  const done = await ws.rewriteInFolder(files);
  for (const { doc, before } of done) {
    seedHistory(doc.key, before, doc.layout);
    auto.notify(doc.key);
  }
  return done.map(({ doc }) => doc.name);
}

/**
 * テキストの位置へカーソルを移し、その行が見えるようにする（問題一覧の行を押したときと同じ）。
 *
 * @param at テキストの位置（UTF-16）
 */
function moveCaret(at: number): void {
  const ed = $<HTMLTextAreaElement>("#ed");
  ed.focus();
  ed.setSelectionRange(at, at);
  scrollEditorTo(at);
}

let problemsTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * フォルダのほかのファイルの問題を、少し待ってから数え直す（解析のたびに呼ぶ。続けて打っている間は数えない）。
 */
function scheduleProjectProblems(): void {
  clearTimeout(problemsTimer);
  problemsTimer = setTimeout(() => void countProjectProblems(), 500);
}

/**
 * フォルダのほかのファイルの問題をコアに数えてもらい、問題一覧とファイルの一覧を描き直す（ADR-0021 §6）。
 * フォルダを開いていなければ、前の結果を消す。数える間にテキストが変わったら、次の解析の後に数え直すので捨てる。
 */
async function countProjectProblems(): Promise<void> {
  const client = coreClient();
  if (!client.hasFiles) {
    if (!S.fileProblems.length) return;
    S.fileProblems = [];
  } else {
    const counted = await client.projectProblems();
    if (!counted) return;
    const texts = ws.projectTexts();
    S.fileProblems = counted.reports.map((r) => fileProblems(r, texts.get(r.path), S.pluginNames));
  }
  renderProblems();
  renderFiles();
}

/** コアに渡したプロジェクトのファイル（パス → テキスト。ADR-0021）と、そのフォルダの id（フォルダを開いていなければ null）。 */
let sentFiles = new Map<string, string>();
let filesFolder: string | null = null;

/**
 * 開いているフォルダのモデルのファイルを、1 つのモデルとしてコアに渡す（ADR-0021 §1・§3）。ワークスペースの変更のたびに呼び、
 * 変わったファイルだけを送る。表示中のファイルは、テキストの送り（didChange）で渡すので、ここでは送らない。
 * 別のフォルダを開いた・フォルダを閉じたときは、前のファイルをすべて忘れさせる。
 */
function syncProjectFiles(): void {
  const folder = ws.folder()?.ref.id ?? null;
  const next = ws.projectTexts();
  const shown = shownKey ? ws.folderPath(shownKey) : null;
  if (shown) next.delete(shown);
  const clear = folder !== filesFolder;
  const change = clear ? { set: [...next].map(([path, text]) => ({ path, text })), remove: [] } : filesChange(sentFiles, next);
  filesFolder = folder;
  sentFiles = next;
  if (!clear && !change.set.length && !change.remove.length) return;
  void coreClient().updateFiles({ clear, ...change });
}

/**
 * 開いているフォルダのプロジェクトの設定ファイル（modelith.json）が変わったら、コアに読み取ってもらう（ADR-0019、F-PROJ-1）。
 * ワークスペースの変更のたびに呼ぶ。読み取れたらエクスプローラーを描き直し、問題があればトーストで知らせる（黙って捨てない）。
 * 読み取った設定で、プロジェクトのプラグインを読み込み直す（ADR-0018）。プロジェクトでなくなったら、プラグインを外す。知らせの重さ（F-EDIT-11）もコアに渡す。
 * 同じフォルダの同じテキストなら、読み直さない。
 */
function syncProject(): void {
  const f = ws.folder();
  const text = f?.projectText ?? null;
  const key = f && text !== null ? `${f.ref.id}\n${text}` : null;
  if (key === projectKey) return;
  projectKey = key;
  project = null;
  if (key === null || text === null) {
    // プロジェクトでなくなった（設定ファイルを消した）ら、プロジェクトの一覧の名前もフォルダ名に戻す（F-PROJ-3）
    if (f && f.source === local) void local.setRecentProject(f.ref, null);
    // プロジェクトでなければ、知らせは既定の重さ（F-EDIT-11）
    void coreClient().setLevels({});
    void reloadPlugins();
    return;
  }
  void coreClient()
    .parseProjectFile(text)
    .then((result) => {
      // 読み取る間に、別のフォルダを開いた・設定ファイルが変わった
      if (projectKey !== key) return;
      project = result;
      // プロジェクトの一覧に、プロジェクト名を出せるように覚える（F-PROJ-3）
      if (f && f.source === local) void local.setRecentProject(f.ref, result.project ? projectTitle(f.ref.name, result.project) : null);
      // プロジェクトで選んだ知らせの重さで解析し直す（F-EDIT-11）
      void coreClient().setLevels(result.project?.levels ?? {});
      const notice = projectNotice(result.problems);
      if (notice) toast(notice);
      renderFiles();
      void reloadPlugins();
    });
}

/**
 * 開いているフォルダの一覧と設定ファイルを読み直し、プロジェクトのプラグインも読み込み直す（「一覧を更新」・プラグインの追加や削除の後）。
 * 設定ファイルが変われば、その読み取りの後に読み込み直されるので、ここでは変わらなかったときだけ読み込み直す。
 */
async function refreshFolder(): Promise<void> {
  const before = ws.folder()?.projectText ?? null;
  await ws.refreshFolder();
  if ((ws.folder()?.projectText ?? null) === before) await reloadPlugins();
}

/**
 * 開いているフォルダをプロジェクトにする（ADR-0019、F-PROJ-1）。プロジェクトの名前を尋ね（既定はフォルダ名）、
 * コアで設定ファイルを作って、フォルダの一番上に書く。利用者が選んだときだけ書く（C-6）。できなければ理由をトーストで知らせる。
 */
async function makeProject(): Promise<void> {
  const f = ws.folder();
  if (!f) return;
  const r = await ask(t("app-files-make-project-title"), t("app-files-make-project-text", { folder: f.ref.name, file: PROJECT_FILE }), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "ok", label: t("app-files-button-create"), kind: "primary" },
  ], { value: f.ref.name, label: t("app-files-make-project-field") });
  if (r?.id !== "ok") return;
  const name = r.value.trim() || f.ref.name;
  const made = await coreClient().createProjectFile(name);
  if ("refused" in made) return toast(made.refused);
  try {
    await ws.makeProject(made.text);
    toast(t("app-files-make-project-done", { folder: f.ref.name, name }));
  } catch (e) {
    toastFailure(t("app-files-make-project-failed"), e);
  }
}

/* ---- 描画 ---- */

/** 下書きを置けないことを、もう知らせたか（置けるようになったら戻し、次に置けなくなったときにまた知らせる）。 */
let lostDraftsWarned = false;

/**
 * 下書きを置けなくなったとき（ブラウザの保存領域がいっぱい・一覧が新しい版の形）に、1 回だけ知らせる（F-FILE-11）。
 * 置けている間は何もしない。ワークスペースの変更の通知で呼ぶ。
 */
function warnLostDrafts(): void {
  const lost = ws.hasLostDrafts();
  if (lost && !lostDraftsWarned) toast(lostDraftsNotice(ws.draftsKept.locked));
  lostDraftsWarned = lost;
}

/**
 * 未保存の変更がある文書の印（●）の HTML を作る（F-FILE-5）。
 *
 * @param d 文書
 * @returns 印の HTML。変更が無ければ ""
 * @example
 * // テキストを編集して保存していない
 * dirtyMark(d) // → '<span class="dot" title="未保存の変更があります">●</span>'
 * // 保存済み
 * dirtyMark(d) // → ""
 */
const dirtyMark = (d: Doc): string => (ws.isDirty(d) ? `<span class="dot" title="${esc(t("app-files-dirty-hint"))}">●</span>` : "");
/**
 * 配置を変えたが保存先が無い文書の印（「配置は未保存」）の HTML を作る（F-VIEW-6）。保存先の無い（無題の）文書には付けない。
 *
 * @param d 文書
 * @returns 印の HTML。当たらなければ ""
 * @example
 * // ファイルを 1 つだけ開き、要素を動かした
 * layoutMark(d) // → '<span class="lu" title="…">配置は未保存</span>'
 * // 無題の文書
 * layoutMark(d) // → ""
 */
const layoutMark = (d: Doc): string =>
  d.ref && ws.layoutUnsaved(d) ? `<span class="lu" title="${esc(t("app-files-layout-unsaved-hint"))}">${esc(t("app-files-layout-unsaved-mark"))}</span>` : "";
/**
 * 他のアプリで変更された文書の印（⚠）の HTML を作る（F-FILE-8）。
 *
 * @param d 文書
 * @returns 印の HTML。変更されていなければ ""
 * @example
 * // d.stale か d.layoutStale が true
 * staleMark(d) // → '<span class="st" title="他のアプリで変更されています">⚠</span>'
 * // どちらも false
 * staleMark(d) // → ""
 */
const staleMark = (d: Doc): string => (d.stale || d.layoutStale ? `<span class="st" title="${esc(t("app-files-stale-hint"))}">⚠</span>` : "");

/**
 * エクスプローラー（開いているファイルと、開いているフォルダの中身）を描き直す（F-FILE-1・F-FILE-4）。
 * 表示中の文書の名前と印をテキスト欄の見出しに、未保存の印をページの題名に出す。
 */
function renderFiles(): void {
  // 名前を書き換えている間は描き直さない（入力を消さないため）。書き換え終えたときに描き直す
  if (renaming !== null) return;
  const focused = focusedListPath();
  const active = ws.active();
  const docs = ws.list()
    .map((d) => {
      const base = d.ref ? (ws.canWriteInPlace(d) ? d.ref.path : t("app-files-doc-where-download", { name: d.ref.name })) : t("app-files-doc-where-draft");
      // 仮に開いたファイルは名前を斜体にし、開いたままにする方法を添える（F-FILE-17）
      const where = d.preview ? `${base}\n${PREVIEW_HINT}` : base;
      return `<div class="fi${d.key === active?.key ? " sel" : ""}${d.preview ? " pv" : ""}" data-doc="${esc(d.key)}" title="${esc(where)}" style="--d:0" tabindex="0"${d.key === active?.key ? ' aria-current="true"' : ""}><span class="ic">${d.ref ? "▤" : "✎"}</span><span class="nm">${esc(d.name)}</span>${staleMark(d)}${dirtyMark(d)}${layoutMark(d)}<button class="x" data-close="${esc(d.key)}" aria-label="${esc(t("app-files-doc-close-label"))}">×</button></div>`;
    })
    .join("");
  let h = `<div class="sec"><span class="grow">${esc(t("app-files-open-docs-heading"))}</span><button data-cmd="new" title="${esc(t("app-files-new-file-hint"))}">${esc(t("app-files-add-mark"))}</button></div>${docs || `<div class="msg">${esc(t("app-files-open-docs-empty"))}</div>`}`;
  const f = ws.folder();
  if (f) {
    h += folderHeader();
    h += f.entries.length ? folderRows(f.entries, 0, fileStatuses()) : `<div class="msg">${esc(t("app-files-folder-empty"))}</div>`;
  } else if (local) {
    h += `<div class="sec"><span class="grow">${esc(t("app-files-folder-heading"))}</span></div><div class="msg">${esc(t("app-files-folder-intro"))}<br><button data-cmd="openFolder" class="primary">${esc(t("app-files-folder-open-button"))}</button>`;
    h += `</div>`;
    if (recents.length) {
      h += `<div class="sec"><span class="grow">${esc(t("app-files-project-list"))}</span></div>`;
      h += recents
        .map((r) => `<div class="fi" data-recent="${esc(r.id)}" title="${esc(t("app-files-recent-open-hint", { name: r.name }))}" style="--d:0"><span class="ic">▣</span><span class="nm">${esc(recentLabel(r))}</span><button class="x" data-forget="${esc(r.id)}" aria-label="${esc(t("app-files-recent-forget-label"))}" title="${esc(t("app-files-recent-forget-hint"))}">×</button></div>`)
        .join("");
    }
  } else {
    h += `<div class="sec"><span class="grow">${esc(t("app-files-folder-heading"))}</span></div><div class="msg">${esc(t("app-files-folder-unsupported"))}</div>`;
  }
  $("#explorer").innerHTML = h;
  if (focused !== null) listRow(focused)?.focus();
  // テキスト欄の見出しとタブの題名、問題をコピーするときのファイル名（F-EDIT-13）
  S.shownPath = active ? ws.folderPath(active.key) : null;
  S.docPath = S.shownPath ?? active?.name ?? "";
  if (active) {
    $("#docName").innerHTML = esc(active.name) + staleMark(active) + (ws.isDirty(active) ? " ●" : "") + layoutMark(active);
    $("#docName").classList.toggle("pv", !!active.preview);
    $("#docName").title = active.preview ? PREVIEW_HINT : "";
    document.title = `${ws.isDirty(active) ? "● " : ""}${active.name} — Modelith`;
  } else {
    $("#docName").textContent = "";
    document.title = "Modelith";
  }
  renderNoDoc();
}

/** 開いている文書が無いときに押せなくする、メニューの項目（ファイル・編集・表示・図のメニュー）。 */
const NEEDS_DOC = ["#btnSave", "#btnSaveAs", "#menuSelectAll", "#menuZoomIn", "#menuZoomOut", "#menuFit", "#menuMini", "#menuSaveView", "#menuEdgeOrtho", "#menuEdgeCurve", "#menuLayout", "#btnExport"];

/**
 * 開いている文書が無いときの案内（図とテキストの場所を覆う）を出し入れする（F-FILE-14）。
 * 案内を出している間は、図とテキストを操作できなくし、文書が要るメニューの項目（保存・名前を付けて保存・図の操作・エクスポート）を押せなくする。
 */
function renderNoDoc(): void {
  const none = shownKey === null;
  $("#noDoc").hidden = !none;
  renderResumeAsk();
  $("#main").toggleAttribute("data-nodoc", none);
  for (const pane of document.querySelectorAll<HTMLElement>(".diagrampane, .textpane")) pane.inert = none;
  for (const id of NEEDS_DOC) $<HTMLButtonElement>(id).disabled = none;
}

/**
 * 開いている文書が無いときの案内を、「前回の続きを開く」を待っているかに合わせる（F-FILE-13）。
 * 待っている間は、見出しと説明を前回の続きのものにし、「前回の続きを開く」を主なボタンとして先頭に出す。
 */
function renderResumeAsk(): void {
  const ask = resumeAsk;
  $("#noDocTitle").textContent = ask ? t("app-files-resume-title") : t("app-files-no-doc-title");
  $("#noDocText").hidden = !!ask;
  const text = $("#noDocResume");
  text.hidden = !ask;
  text.textContent = ask ? t("app-files-resume-text", { folder: ask.folder }) : "";
  $('#noDoc [data-nodoc="resume"]').hidden = !ask;
  $('#noDoc [data-nodoc="new"]').classList.toggle("primary", !ask);
}

/**
 * 「前回の続きを開く」を待つのをやめる（文書を表示した・フォルダを開いた）。以後は、今の状態を前回の続きとして書く（F-FILE-13）。
 * 待っていなければ何もしない。
 */
function endResumeAsk(): void {
  if (!resumeAsk) return;
  resumeAsk = null;
  ws.holdSession(false);
}

/**
 * 前回の続きを戻し、表示する（F-FILE-13）。フォルダを開いていたなら開き直し（ask なら許可を求める）、
 * 前回の順番で文書を戻して、表示していた文書を表示する。見つからなかったファイル・開けなかったフォルダは、トーストで知らせる。
 * 戻せる文書が無ければ、フォルダを開いたか、すべて閉じて終えたなら何も開かず、そうでなければサンプルを開く。
 *
 * @param session 前回の続き
 * @param drafts 起動したときに下書きを戻した結果
 * @param folder フォルダを開き直すか（"no"：開かない・"quiet"：許可を求めない・"ask"：許可を求める）
 * @returns 戻したら true。ask で許可が得られなかったら、何も変えずに false
 * @example
 * await resumeFrom(session, "drafts", "quiet") // → true（フォルダを開き直して続きを表示した）
 * await resumeFrom(session, "drafts", "ask")   // → false（許可が得られなかった）
 */
async function resumeFrom(session: Session, drafts: StartWith, folder: "no" | "quiet" | "ask"): Promise<boolean> {
  let opened = false;
  let gone = false;
  if (folder !== "no" && local) {
    try {
      opened = await ws.reopenFolder(local, { ask: folder === "ask" });
    } catch {
      gone = true;
      toast(t("app-files-resume-folder-missing", { name: (await local.recentFolder()) ?? "" }));
    }
  }
  // 許可が得られなければ、もう一度押せるように待ち続ける（フォルダが無くなっていたら、待たずに下書きだけを戻す）
  if (folder === "ask" && !opened && !gone) {
    toast(t("app-files-folder-permission-denied"));
    return false;
  }
  const missing = await ws.resumeSession(session);
  if (missing.length === 1) toast(t("app-files-resume-file-missing", { name: missing[0] ?? "" }));
  else if (missing.length > 1) toast(t("app-files-resume-files-missing", { count: String(missing.length) }));
  if (afterRestore(ws.list().length, opened, drafts) === "sample") ws.newUntitled(sampleDoc.name, sampleDoc.text, sampleDoc.layout);
  showCurrent();
  return true;
}

/**
 * 「前回の続きを開く」を押したときに、フォルダを開く許可を求めて前回の続きを戻す（F-FILE-13）。
 * 許可が得られなければ、トーストで知らせて待ち続ける。戻したら、その解析結果が届いてから図のタブを戻す。
 */
async function resumeAsked(): Promise<void> {
  const ask = resumeAsk;
  if (!ask || !(await resumeFrom(ask.session, ask.drafts, "ask"))) return;
  endResumeAsk();
  renderFiles();
  await settled();
  onResumed();
}

/**
 * 起動したときに、何から始めるかを決めて表示する（F-FILE-11・F-FILE-13・F-FILE-14）。
 * 前回の続きが無ければ今までどおり（下書き、無ければサンプル。すべて閉じて終えたなら何も開かない）。
 * 設定「起動時にサンプルを開く」が有効なら、下書きを戻したうえでサンプルを表示する（手を付けていないサンプルがあればそれを使う）。
 * フォルダを開く許可が残っていれば、フォルダを開き直して続きを表示する。許可が要るなら「前回の続きを開く」を示して待つ。
 * 戻し終えたら、今の状態を前回の続きとして書き始める（待つ間は書かない）。
 * 前回の下書きに、この版の知らない形の記録があれば、消さずに残すことを知らせる（C-11）。
 */
async function start(): Promise<void> {
  const session = kvSessionStore(store).load();
  const sampleAtStart = store.get(START_SAMPLE_KEY) === "1";
  const access = local && session?.folder && !sampleAtStart ? await local.recentAccess() : "none";
  const plan = planStart(session, sampleAtStart, access);
  const drafts = ws.restoreDrafts([sampleDoc.text]);
  const kept = keptDraftsNotice(ws.draftsKept);
  if (kept) toast(kept);
  if (plan === "ask" && session && local) {
    resumeAsk = { session, folder: (await local.recentFolder()) ?? "", drafts };
    showNoDoc();
    return;
  }
  if (plan === "default") {
    if (drafts === "sample") ws.newUntitled(sampleDoc.name, sampleDoc.text, sampleDoc.layout);
    showCurrent();
  } else if (plan === "sample") {
    showDoc(sampleDraft(ws.list(), sampleDoc) ?? ws.newUntitled(sampleDoc.name, sampleDoc.text, sampleDoc.layout).key);
  } else if (session) {
    await resumeFrom(session, drafts, plan === "resume" ? "quiet" : "no");
  }
  ws.holdSession(false);
}

/**
 * エクスプローラーの、開いているフォルダの見出しの HTML を作る（F-FILE-1・F-PROJ-1）。
 * プロジェクトならプロジェクト名、そうでなければフォルダ名を出す。設定ファイルの無いフォルダには、見出しの下に「プロジェクトにする」を出す。
 * プロジェクトには、見出しの下に「プラグイン」と、足りないプラグインの案内を出す（F-PLUG-9）。
 *
 * @returns 見出し（と「プロジェクトにする」の行）の HTML。フォルダを開いていなければ ""
 * @example
 * // フォルダ water に { "name": "給水" } の modelith.json がある
 * folderHeader() // → '<div class="sec"><span class="grow" data-folder title="プロジェクト「給水」（フォルダ「water」）">給水</span><button data-cmd="newInFolder" …>＋</button>…</div>'
 * // modelith.json の無いフォルダ water
 * folderHeader() // → '<div class="sec"><span class="grow" data-folder title="water">WATER</span>…</div><div class="mkproj"><button data-cmd="makeProject" …>プロジェクトにする</button></div>'
 */
function folderHeader(): string {
  const f = ws.folder();
  if (!f) return "";
  const named = project?.project ? projectTitle(f.ref.name, project.project) : null;
  const title = named ? t("app-files-folder-title-project", { project: named, folder: f.ref.name }) : f.ref.name;
  // 見出しに並べるとフォルダ名が隠れるので、見出しのすぐ下の行に出す
  const make = f.projectText === null && hasFolderFiles(f.source)
    ? `<div class="mkproj"><button data-cmd="makeProject" title="${esc(t("app-files-make-project-hint", { file: PROJECT_FILE }))}">${esc(t("app-files-make-project-button"))}</button></div>`
    : "";
  return `<div class="sec"><span class="grow"><span class="fold" data-folder role="button" tabindex="0" aria-haspopup="menu" title="${esc(`${title}\n${t("app-files-folder-menu-hint")}`)}"><span class="fn">${esc((named ?? f.ref.name).toUpperCase())}</span></span></span><button data-cmd="newInFolder" title="${esc(t("app-files-new-in-folder-hint"))}">${esc(t("app-files-add-mark"))}</button><button data-cmd="refresh" title="${esc(t("app-files-refresh-hint"))}">↻</button></div>${make}${pluginExplorerHtml()}`;
}

/**
 * フォルダの中身をツリーの行の HTML にする。閉じたフォルダの中は出さない。開いているファイルには印を付ける。
 * エラーのあるファイルの名前は赤く、警告だけのファイルの名前は黄色くして件数を添え、エラーのあるファイルを中に持つフォルダの名前も赤くする（ADR-0021 §6）。
 *
 * @param entries フォルダの中身
 * @param depth 入れ子の深さ（0 が最上位）
 * @param statuses ファイルのパス → エラーと警告の件数
 * @returns 行の HTML。中身が無ければ ""
 * @example
 * // models フォルダ（開いている）の中に a.sysml がある
 * folderRows(entries, 0, new Map())
 * // → '<div class="fi" data-dir="models" … tabindex="0" style="--d:0">…models…</div><div class="fi" data-file="…" … tabindex="0" style="--d:1" …>…a.sysml…</div>'
 * folderRows(entries, 0, new Map([["models/a.sysml", { errors: 1, warnings: 0 }]]))
 * // → '<div class="fi err" data-dir="models" …>…</div><div class="fi err" data-file="…" …>…a.sysml…<span class="cnt err" …>1</span></div>'
 * folderRows([], 0, new Map()) // → ""
 */
function folderRows(entries: DirEntry[], depth: number, statuses: ReadonlyMap<string, FileStatus>): string {
  const active = ws.active();
  return entries
    .map((e) => {
      if (e.kind === "dir") {
        const open = !collapsed.has(e.path);
        const mark = folderStatus(statuses, e.path).errors ? " err" : "";
        return `<div class="fi${mark}" data-dir="${esc(e.path)}" data-path="${esc(e.path)}" tabindex="0" style="--d:${depth}"><span class="ic">${open ? "▾" : "▸"}</span><span class="nm">${esc(e.name)}</span></div>` + (open ? folderRows(e.children, depth + 1, statuses) : "");
      }
      const doc = ws.list().find((d) => d.ref?.provider === e.ref.provider && d.ref.id === e.ref.id);
      const sel = !!doc && doc.key === active?.key;
      const st = statuses.get(e.ref.path);
      return `<div class="fi${sel ? " sel" : ""}${statusClass(st)}" data-file="${esc(e.ref.id)}" data-path="${esc(e.ref.path)}" tabindex="0" style="--d:${depth}" title="${esc(e.ref.path)}"><span class="ic">▤</span><span class="nm">${esc(e.ref.name)}</span>${st ? statusBadge(st) : ""}${doc ? staleMark(doc) + dirtyMark(doc) : ""}</div>`;
    })
    .join("");
}

/**
 * ファイルの一覧に出す、フォルダのファイルごとのエラーと警告の件数。ほかのファイルはコアが数えたもの、表示中のファイルは今の解析結果のもの。
 *
 * @returns ファイルのパス → 件数
 * @example
 * fileStatuses() // → Map { "parts.sysml" → { errors: 1, warnings: 0 }, "app.sysml" → { errors: 0, warnings: 2 } }
 */
function fileStatuses(): Map<string, FileStatus> {
  const statuses = new Map(S.fileProblems.map((f) => [f.path, f.status]));
  const shown = shownKey ? ws.folderPath(shownKey) : null;
  if (shown) statuses.set(shown, fileStatus(S.M.problems, S.findings));
  return statuses;
}

/**
 * フォルダの中身から、ID の合うファイルを入れ子まで探す。
 *
 * @param entries フォルダの中身
 * @param id ファイルの ID（FileRef の id）
 * @returns 見つかったファイルの項目。無ければ undefined
 * @example
 * // フォルダ models の中に、ID が "f1" のファイル a.sysml がある
 * findEntry(entries, "f1")?.kind // → "file"（入れ子の中も探す）
 * findEntry(entries, "nope")     // → undefined
 */
function findEntry(entries: DirEntry[], id: string): DirEntry | undefined {
  for (const e of entries) {
    if (e.kind === "file" && e.ref.id === id) return e;
    if (e.kind === "dir") {
      const hit = findEntry(e.children, id);
      if (hit) return hit;
    }
  }
  return undefined;
}

/* ---- ファイルの一覧のメニューと名前の変更（F-FILE-19） ---- */

/** 右クリック・キーで操作する、ファイルの一覧の行（ファイル・フォルダ・開いたフォルダそのもの）。 */
type ListTarget = { kind: FileMenuTarget; path: string };

/** 一覧の中で名前を書き換えている行のパス。書き換えていなければ null。その間は一覧を描き直さない（入力を消さないため）。 */
let renaming: string | null = null;
/** 選んでいるファイルをもう一度クリックしてから、名前の書き換えを始めるまでの待ち。 */
let renameTimer: ReturnType<typeof setTimeout> | undefined;
/** もう一度クリックしてから書き換えを始めるまで（ミリ秒）。この間にもう一度押せばダブルクリックとみなす。 */
const RENAME_DELAY = 500;

/**
 * パスの最後の名前を返す。
 *
 * @param path フォルダからの相対パス
 * @returns 最後の名前
 * @example
 * baseName("models/a.sysml") // → "a.sysml"
 * baseName("a.sysml")        // → "a.sysml"
 */
const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * 開いているフォルダの、あるフォルダの直下に並んでいるファイルとフォルダの名前（同じ名前を付けないために確かめる）。
 *
 * @param dir フォルダのパス（一番上なら ""）
 * @returns 名前の一覧。フォルダが開かれていない・見つからなければ空
 * @example
 * // 一番上に a.sysml と models がある
 * namesIn("") // → ["a.sysml", "models"]
 */
function namesIn(dir: string): string[] {
  let list = ws.folder()?.entries ?? [];
  for (const part of dir ? dir.split("/") : []) {
    const d = list.find((e) => e.kind === "dir" && e.name === part);
    list = d?.kind === "dir" ? d.children : [];
  }
  return list.map((e) => (e.kind === "dir" ? e.name : e.ref.name));
}

/**
 * フォルダの中の 1 つのフォルダにある、すべてのファイルとフォルダの名前（一覧に出ない readme.md・配置ファイルも含む。F-FILE-19、#243）。
 * フォルダから読めなければ、一覧にある名前だけを返す。
 *
 * @param dir フォルダのパス（一番上なら ""）
 * @returns 名前の一覧
 * @example
 * // 一番上に a.sysml・a.layout.json・readme.md と models がある
 * await allNamesIn("") // → ["a.sysml", "models", "a.layout.json", "readme.md"]
 */
async function allNamesIn(dir: string): Promise<string[]> {
  const f = ws.folder();
  const listed = namesIn(dir);
  if (!f || !hasFolderEdits(f.source)) return listed;
  try {
    return [...new Set([...listed, ...(await f.source.namesInFolder(f.ref, dir))])];
  } catch (e) {
    console.warn("could not read the names in the folder:", e);
    return listed;
  }
}

/**
 * 画面の要素から、ファイルの一覧の行を読み取る。
 *
 * @param el 押した・右クリックした要素
 * @returns 行の種類とパス（開いたフォルダそのものはパス ""）。一覧の行でなければ null
 * @example
 * listTarget(models/a.sysml の行の名前) // → { kind: "file", path: "models/a.sysml" }
 * listTarget(フォルダの見出しの名前)     // → { kind: "root", path: "" }
 */
function listTarget(el: EventTarget | null): ListTarget | null {
  if (!(el instanceof Element)) return null;
  const row = el.closest<HTMLElement>("[data-path]");
  const path = row?.dataset["path"];
  if (row && path !== undefined) return { kind: row.dataset["dir"] !== undefined ? "dir" : "file", path };
  return el.closest("[data-folder]") ? { kind: "root", path: "" } : null;
}

/**
 * ファイルの一覧の行を探す。
 *
 * @param path フォルダからの相対パス
 * @returns 行の要素。描かれていなければ null
 * @example
 * listRow("models/a.sysml") // → models/a.sysml の行（data-path="models/a.sysml"）
 * listRow("none.sysml")     // → null
 */
function listRow(path: string): HTMLElement | null {
  return $("#explorer").querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
}

/**
 * ファイルの一覧で、キーで操作していた行を描き直した後も選んだままにするために、今フォーカスのある行のパスを返す。
 *
 * @returns 行のパス。一覧の行にフォーカスが無ければ null
 * @example
 * // models/a.sysml の行を押した後
 * focusedListPath() // → "models/a.sysml"
 * // テキスト欄にフォーカスがある
 * focusedListPath() // → null
 */
function focusedListPath(): string | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && el.closest("#explorer") ? (el.closest<HTMLElement>("[data-path]")?.dataset["path"] ?? null) : null;
}

/**
 * 閉じているフォルダの覚えを、名前を変えた・消したフォルダに合わせる。
 *
 * @param from 名前を変えた・消したもののパス
 * @param to 新しいパス。消したなら null
 */
function moveCollapsed(from: string, to: string | null): void {
  for (const p of [...collapsed]) {
    const moved = movedPath(p, from, to ?? from);
    if (moved === null) continue;
    collapsed.delete(p);
    if (to !== null) collapsed.add(moved);
  }
}

/**
 * フォルダのファイルを開いて表示する。開けなければ理由をトーストで知らせる。
 *
 * @param ref ファイルの参照
 * @param preview 仮に開くなら true（F-FILE-17）
 */
function openListFile(ref: FileRef, preview: boolean): void {
  // 反映待ちの入力を先に書き込み、編集中の仮のファイルを置き換えないようにする
  flushEdit();
  void ws.openRef(ref, { preview }).then(
    (d) => showDoc(d.key),
    (err: unknown) => toastFailure(t("app-files-open-failed"), err),
  );
}

/**
 * ファイルの一覧の右クリックのメニューを出す（F-FILE-19）。フォルダの中を書き換えられないときは出さない。
 *
 * @param ev 右クリックのイベント
 */
function openListMenu(ev: MouseEvent): void {
  const f = ws.folder();
  const target = listTarget(ev.target);
  if (!f || !target || !hasFolderEdits(f.source) || renaming !== null) return;
  ev.preventDefault();
  closeCtx();
  const items: CtxItem[] = [{ head: target.path ? baseName(target.path) : f.ref.name }];
  for (const a of fileMenuItems(target.kind)) items.push(a === null ? { sep: true } : { label: FILE_MENU_LABEL[a], act: () => void runListAction(a, target) });
  openCtx(ev.clientX, ev.clientY, items);
}

/**
 * ファイルの一覧のメニューの項目を行う（F-FILE-19）。
 *
 * @param a 項目の操作
 * @param target 右クリックした行
 */
async function runListAction(a: FileMenuAction, target: ListTarget): Promise<void> {
  const f = ws.folder();
  if (!f) return;
  if (a === "open") {
    const ref = findFile(f.entries, target.path);
    if (ref) openListFile(ref, false);
  } else if (a === "newFile") await newFileIn(target.path);
  else if (a === "newFolder") await newFolderIn(target.path);
  else if (a === "rename") startRename(target);
  else if (a === "delete") await deleteListEntry(target);
  else await copyPath(a === "copyPath" ? pathFromFolder(f.ref.name, target.path) : target.path);
}

/**
 * フォルダの中に新しいファイルを作って表示する（F-FILE-19）。名前を尋ね、使えない名前なら理由をトーストで知らせる。
 *
 * @param dir 作る場所のフォルダのパス（一番上なら ""）
 */
async function newFileIn(dir: string): Promise<void> {
  const r = await ask(t("app-files-new-file-title"), dir ? t("app-files-new-file-in-text", { dir }) : t("app-files-new-file-top-text"), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "ok", label: t("app-files-button-create"), kind: "primary" },
  ], { value: "untitled.sysml", label: t("app-files-field-file-name") });
  if (r?.id !== "ok") return;
  const problem = nameProblem(r.value, await allNamesIn(dir), { model: true });
  if (problem) return toast(problem);
  try {
    collapsed.delete(dir);
    showDoc((await ws.createFile(childPath(dir, r.value.trim()), "")).key);
  } catch (e) {
    toastFailure(t("app-files-create-failed"), e);
  }
}

/**
 * フォルダの中に新しいフォルダを作る（F-FILE-19）。名前を尋ね、使えない名前なら理由をトーストで知らせる。
 *
 * @param dir 作る場所のフォルダのパス（一番上なら ""）
 */
async function newFolderIn(dir: string): Promise<void> {
  const r = await ask(t("app-files-new-folder-title"), dir ? t("app-files-new-folder-in-text", { dir }) : t("app-files-new-folder-top-text"), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "ok", label: t("app-files-button-create"), kind: "primary" },
  ], { value: "", label: t("app-files-field-folder-name") });
  if (r?.id !== "ok") return;
  const problem = nameProblem(r.value, await allNamesIn(dir), { folder: true });
  if (problem) return toast(problem);
  try {
    collapsed.delete(dir);
    await ws.createFolder(childPath(dir, r.value.trim()));
  } catch (e) {
    toastFailure(t("app-files-create-failed"), e);
  }
}

/**
 * 一覧の行の名前を、その場で書き換え始める（F-FILE-19）。Enter で決め、Esc でやめる。ほかを押して離れたら、使える名前なら決める。
 * 使えない名前は、理由を行の下に示して決めさせない。
 *
 * @param target 名前を変える行（開いたフォルダそのものは変えない）
 */
function startRename(target: ListTarget): void {
  clearTimeout(renameTimer);
  const row = target.kind === "root" ? null : listRow(target.path);
  const nm = row?.querySelector(".nm");
  if (!row || !nm || renaming !== null) return;
  const old = baseName(target.path);
  const siblings = namesIn(parentPath(target.path)).filter((n) => n !== old);
  const input = document.createElement("input");
  input.className = "rn";
  input.value = old;
  input.spellcheck = false;
  input.setAttribute("aria-label", t("app-files-rename-label"));
  const problem = (): string | null =>
    input.value.trim() === old ? null : nameProblem(input.value, siblings, { model: target.kind === "file", folder: target.kind === "dir" });
  const msg = document.createElement("div");
  msg.className = "rnmsg";
  msg.setAttribute("role", "alert");
  msg.hidden = true;
  renaming = target.path;
  nm.replaceWith(input);
  row.after(msg);
  const show = (): string | null => {
    const p = problem();
    input.classList.toggle("bad", !!p);
    msg.hidden = !p;
    msg.textContent = p ?? "";
    return p;
  };
  let done = false;
  // 一覧に出ないファイル（readme.md・配置ファイル）の名前も、読めたら比べる（#243）
  void allNamesIn(parentPath(target.path)).then((all) => {
    siblings.splice(0, siblings.length, ...all.filter((n) => n !== old));
    if (!done && input.value.trim() !== old) show();
  });
  const finish = (commit: boolean): void => {
    if (done) return;
    done = true;
    renaming = null;
    const name = input.value.trim();
    renderFiles();
    if (commit && name !== old && !problem()) void renameListEntry(target.path, childPath(parentPath(target.path), name));
    else listRow(target.path)?.focus();
  };
  input.oninput = show;
  input.onkeydown = (ev) => {
    ev.stopPropagation();
    if (composing(ev)) return;
    if (ev.key === "Enter") {
      ev.preventDefault();
      if (!show()) finish(true);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      finish(false);
    }
  };
  input.onblur = () => finish(!problem());
  input.onclick = (ev) => ev.stopPropagation();
  input.focus();
  input.setSelectionRange(0, renameSelectionEnd(old, target.kind === "file"));
}

/**
 * ファイルかフォルダの名前を変える（F-FILE-19）。開いているファイル・配置ファイル・図のタブの記憶・閉じているフォルダの覚えも合わせて移す。
 * 表示中のファイルが動いたら、コアに新しいパスを伝える。できなければ理由をトーストで知らせる。
 *
 * @param from 今のパス
 * @param to 新しいパス
 */
async function renameListEntry(from: string, to: string): Promise<void> {
  const f = ws.folder();
  if (!f) return;
  flushQuiet();
  try {
    await ws.renameEntry(from, to);
  } catch (e) {
    toastFailure(t("app-files-rename-failed"), e);
    return;
  }
  moveCollapsed(from, to);
  moveDocTabsMemory(f.ref.provider, from, to);
  if (shownKey && ws.docsIn(to).some((d) => d.key === shownKey)) {
    // 表示中のファイルのパスが変わった（コアは、このパスのファイルをほかのファイルとしてつながない。ADR-0021）
    coreClient().focus(ws.folderPath(shownKey));
    reparse(false);
  }
  renderFiles();
  listRow(to)?.focus();
}

/**
 * 消すモデルのファイルの隣にある配置ファイルの名前（削除を確かめる文に出す）。
 *
 * @param path モデルのファイルのパス
 * @returns 配置ファイルの名前。無い・読めなければ null
 * @example
 * // a.sysml の隣に a.layout.json がある
 * await layoutBeside("a.sysml") // → "a.layout.json"
 * // b.sysml の隣に配置ファイルが無い
 * await layoutBeside("b.sysml") // → null
 */
async function layoutBeside(path: string): Promise<string | null> {
  const f = ws.folder();
  if (!f || !hasFolderFiles(f.source)) return null;
  const name = layoutNameFor(baseName(path));
  return (await f.source.readInFolder(f.ref, childPath(parentPath(path), name))) !== null ? name : null;
}

/**
 * ファイルかフォルダを、確かめてから消す（F-FILE-19）。隣の配置ファイルも消し、開いていたファイルを閉じる。できなければ理由をトーストで知らせる。
 *
 * @param target 消す行（開いたフォルダそのものは消さない）
 */
async function deleteListEntry(target: ListTarget): Promise<void> {
  const f = ws.folder();
  if (!f || target.kind === "root") return;
  flushQuiet();
  const docs = ws.docsIn(target.path);
  const unsaved = docs.filter((d) => ws.isDirty(d)).map((d) => d.name);
  const layout = target.kind === "file" ? await layoutBeside(target.path) : null;
  const r = await ask(t("app-files-delete-title"), deleteText(baseName(target.path), target.kind === "dir", unsaved, layout), [
    { id: "cancel", label: t("app-files-button-cancel") },
    { id: "delete", label: t("app-files-delete-button"), kind: "danger" },
  ]);
  if (r?.id !== "delete") return;
  const wasShown = docs.some((d) => d.key === shownKey);
  try {
    await ws.removeEntry(target.path);
  } catch (e) {
    toastFailure(t("app-files-delete-failed"), e);
    return;
  }
  for (const d of docs) dropHistory(d.key);
  moveCollapsed(target.path, null);
  moveDocTabsMemory(f.ref.provider, target.path, null);
  if (wasShown) showCurrent();
}

/**
 * パスをクリップボードに入れて知らせる（F-FILE-19）。ブラウザが許さなければ、そのことを知らせる。
 *
 * @param text 入れるパス
 */
async function copyPath(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    console.error(e);
    toast(t("app-files-copy-path-failed"));
    return;
  }
  toast(t("app-files-copy-path-done", { path: text }));
}

/**
 * 横のパネルを、ファイル（エクスプローラー）・モデル（ツリー）・図（作成した図の一覧、F-VIEW-11）のどれかに切り替え、選んだ方を保存する。
 *
 * @param which "files"：ファイル・"model"：モデル・"views"：図
 */
function showSide(which: Side): void {
  for (const [side, pane, tab] of [["files", "#filesSide", "#sideFiles"], ["model", "#modelSide", "#sideModel"], ["views", "#viewsSide", "#sideViews"]] as const) {
    $(pane).hidden = which !== side;
    $(tab).setAttribute("aria-selected", String(which === side));
  }
  store.set(SIDE_KEY, which);
}

/* ---- 登録 ---- */

/**
 * ファイルを選ばせる。モデルと配置ファイルを一緒に選べる（ADR-0005、F-FILE-10）。
 *
 * @returns 選んだファイルを返す Promise。選ばずに閉じたら空の配列
 * @example
 * // model.sysml と model.layout.json を選んだ
 * await chooseFiles() // → [File(model.sysml), File(model.layout.json)]
 * // 選ばずに閉じた
 * await chooseFiles() // → []
 */
function chooseFiles(): Promise<PickedFile[]> {
  const input = $<HTMLInputElement>("#fileInput");
  return new Promise((resolve) => {
    input.value = "";
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/**
 * プラグインのフォルダを選ばせ、中のファイルをテキストで読む（プラグインの追加、ADR-0018 §1）。
 * フォルダを開けるブラウザではフォルダのピッカーを、開けないブラウザ（Firefox・Safari）ではフォルダを選ぶ入力欄（webkitdirectory）を使う。
 * 隠しファイル・隠しフォルダ・node_modules は読まない。
 *
 * @returns フォルダの名前とファイル（フォルダからの相対パス → テキスト）。選ばなければ null。
 *   ファイルが多すぎる（MAX_TREE_FILES 件を超える）・読めないときは例外（Error）を投げる
 * @example
 * await pickPluginFolder() // → { name: "trace-rules", files: { "modelith-plugin.json": "{…}", "rules.yaml": "…" } }
 * await pickPluginFolder() // → null（キャンセル）
 */
async function pickPluginFolder(): Promise<PickedPluginFolder | null> {
  if (local) {
    const picked = await local.pickOtherFolder();
    if (!picked) return null;
    return { name: picked.name, files: (await local.readTree(picked, "")) ?? {} };
  }
  const chosen = await chooseFolderFiles();
  const files: Record<string, string> = {};
  for (const file of chosen) {
    const path = pluginFolderPath(file.webkitRelativePath);
    if (path === null) continue;
    if (Object.keys(files).length >= MAX_TREE_FILES) throw new Error(t("files-too-many", { max: String(MAX_TREE_FILES) }));
    files[path] = await file.text();
  }
  const first = chosen[0]?.webkitRelativePath.split("/")[0];
  return first === undefined ? null : { name: first, files };
}

/**
 * フォルダを選ぶ入力欄（webkitdirectory）でフォルダを選ばせる。
 *
 * @returns 選んだフォルダの中のファイル（下のフォルダのものも含む）。選ばずに閉じたら空
 * @example
 * await chooseFolderFiles() // → [File(trace-rules/modelith-plugin.json), File(trace-rules/rules.yaml)]
 */
function chooseFolderFiles(): Promise<File[]> {
  const input = $<HTMLInputElement>("#pluginDirInput");
  return new Promise((resolve) => {
    input.value = "";
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/**
 * プラグインが読み込んだテキストを、新しい無題の文書として開いて表示する（既存のファイルは書き換えない。ADR-0018 §4、C-6）。
 *
 * @param fileName プラグインが示したファイル名（拡張子を .sysml にし、開いている文書と重ならない名前にする）
 * @param text 読み込んだテキスト
 * @returns 付けた文書の名前
 * @example
 * openImported("要求一覧.reqif", "package 要求一覧;") // → "要求一覧.sysml"
 */
function openImported(fileName: string, text: string): string {
  const name = importedDocName(fileName, new Set(ws.list().map((d) => d.name)));
  // 読み込んだテキストはどこにも保存していないので、初めから未保存として扱う（読み込み直した後と同じ印にする。#326）
  showDoc(ws.newUntitled(name, text, "", "").key);
  return name;
}

/**
 * 開いているメニュー（details.menu）をすべて閉じる。
 */
function closeMenus(): void {
  document.querySelectorAll<HTMLDetailsElement>("details.menu[open]").forEach((d) => (d.open = false));
}

/**
 * ファイルメニュー・自動保存の切り替え（F-FILE-6）・起動時にサンプルを開く設定（F-FILE-13）・ショートカット（Ctrl+S で保存、Ctrl+Shift+S で名前を付けて保存、Ctrl+O で開く）に操作をつなぐ。
 * 開いている文書が無いときの Ctrl+S は、そのことをトーストで知らせる（F-FILE-14）。
 */
function initMenu(): void {
  const cmd = (id: string, fn: () => void): void => {
    $(id).onclick = () => {
      closeMenus();
      fn();
    };
  };
  cmd("#btnNew", newUntitled);
  cmd("#btnOpen", () => void openFile());
  cmd("#btnOpenFolder", () => void openFolder());
  cmd("#btnCloseFolder", () => void closeFolder());
  // 最近開いたフォルダ（F-PROJ-3）は、ファイルメニューを開くたびに描き直す
  $("#fileMenu").addEventListener("toggle", () => {
    if ($<HTMLDetailsElement>("#fileMenu").open) void renderRecentMenu();
  });
  $("#recentMenu").addEventListener("click", (ev) => {
    const id = closest(ev, "[data-recent-menu]")?.dataset["recentMenu"];
    if (id === undefined) return;
    closeMenus();
    void openRecent(id);
  });
  cmd("#btnSave", () => void save(shownKey ?? ""));
  cmd("#btnSaveAs", () => void save(shownKey ?? "", true));
  $<HTMLButtonElement>("#btnOpenFolder").disabled = !local;
  $("#fileNote").textContent = local ? t("app-files-note-drafts") : t("app-files-note-download");
  const startSample = $<HTMLInputElement>("#startSample");
  startSample.checked = store.get(START_SAMPLE_KEY) === "1";
  startSample.onchange = () => store.set(START_SAMPLE_KEY, startSample.checked ? "1" : "0");
  const auto = $<HTMLInputElement>("#autoSave");
  auto.checked = autoSave;
  auto.onchange = () => {
    autoSave = auto.checked;
    store.set(AUTOSAVE_KEY, autoSave ? "1" : "0");
    if (autoSave && shownKey) onEdited(shownKey);
  };
  document.addEventListener("keydown", (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const k = ev.key.toLowerCase();
    // ダイアログを開いている間は、裏で保存や「開く」のダイアログを出さない（Q-8。#234）
    if ((k === "s" || k === "o") && !globalShortcut(k, isFormField(ev.target), modalOpen())) {
      ev.preventDefault();
      return;
    }
    if (k === "s") {
      ev.preventDefault();
      if (shownKey) void save(shownKey, ev.shiftKey);
      else toast(t("app-files-save-no-doc"));
    } else if (k === "o") {
      ev.preventDefault();
      void openFile();
    }
  });
}

/**
 * エクスプローラーに操作をつなぐ。文書を押して表示・閉じる、フォルダの開閉、フォルダのファイルを開く、
 * 新しいファイル・一覧の更新・プロジェクトにする・プラグイン・プラグインの追加・フォルダを開くのボタン。前回選んだ横のパネルを戻す。
 */
function initExplorer(): void {
  $("#sideFiles").onclick = () => showSide("files");
  $("#sideModel").onclick = () => showSide("model");
  $("#sideViews").onclick = () => showSide("views");
  const side = store.get(SIDE_KEY);
  showSide(side === "model" || side === "views" ? side : "files");
  // ファイル・フォルダ・開いている文書の行は、Enter と Space でも押せる（Q-8。#266）
  $("#explorer").addEventListener("keydown", (ev) => {
    const row = ev.target instanceof HTMLElement && ev.target.classList.contains("fi") ? ev.target : null;
    if (!row || (ev.key !== "Enter" && ev.key !== " ")) return;
    ev.preventDefault();
    row.click();
  });
  $("#explorer").addEventListener("click", (ev) => {
    const close = closest(ev, "[data-close]");
    if (close) {
      ev.stopPropagation();
      void closeDoc(close.dataset["close"] ?? "");
      return;
    }
    const c = closest(ev, "[data-cmd]")?.dataset["cmd"];
    if (c === "new") return newUntitled();
    if (c === "newInFolder") return void newFileInFolder();
    if (c === "refresh") return void refreshFolder();
    if (c === "makeProject") return void makeProject();
    if (c === "plugins") return openPlugins();
    if (c === "addPlugin") return void addPlugin();
    if (c === "openFolder") return void openFolder();
    // プロジェクトの一覧（F-PROJ-3）：行を押せば開き、「×」で一覧から外す。開いているフォルダの見出しを押せば、切り替えのメニュー
    const forget = closest(ev, "[data-forget]")?.dataset["forget"];
    if (forget !== undefined) return void forgetRecent(forget);
    const recent = closest(ev, "[data-recent]")?.dataset["recent"];
    if (recent !== undefined) return void openRecent(recent);
    const fold = closest(ev, "[data-folder]");
    if (fold) return void openProjectMenu(fold);
    // ダブルクリック（2 回目のクリック）は、仮に開いたファイルを開いたままにする（F-FILE-17）。
    // 1 回目のクリックで一覧を描き直すため dblclick は届かないことがあり、クリックの回数で見分ける
    const twice = ev.detail >= 2;
    const doc = closest(ev, "[data-doc]")?.dataset["doc"];
    if (doc) {
      if (twice) ws.pin(doc);
      return showDoc(doc);
    }
    const dir = closest(ev, "[data-dir]")?.dataset["dir"];
    if (dir !== undefined) {
      if (collapsed.has(dir)) collapsed.delete(dir);
      else collapsed.add(dir);
      return renderFiles();
    }
    const row = closest(ev, "[data-file]");
    const id = row?.dataset["file"];
    const f = ws.folder();
    const e = id && f ? findEntry(f.entries, id) : undefined;
    if (e?.kind !== "file") return;
    // 表示中のファイルの名前をもう一度クリックしたら、少し待ってから名前を書き換え始める（F-FILE-19）。待つ間にもう一度押せばダブルクリック
    if (!twice && row?.classList.contains("sel") && f && hasFolderEdits(f.source)) {
      renameTimer = setTimeout(() => startRename({ kind: "file", path: e.ref.path }), RENAME_DELAY);
      return;
    }
    // 1 回クリックは仮に開く（F-FILE-17）
    openListFile(e.ref, !twice);
  });
  // ほかを押したら、もう一度クリックしたことによる名前の書き換えを始めない
  document.addEventListener("pointerdown", () => clearTimeout(renameTimer), true);
  $("#explorer").addEventListener("contextmenu", openListMenu);
  // 行を選んで F2 で名前の変更、Delete で削除（F-FILE-19）
  $("#explorer").addEventListener("keydown", (ev) => {
    // 見出しの名前 ▾ は、Enter・Space でもプロジェクトの一覧を出す（F-PROJ-3）
    if (ev.target instanceof HTMLElement && ev.target.dataset["folder"] !== undefined && (ev.key === "Enter" || ev.key === " ")) {
      ev.preventDefault();
      return void openProjectMenu(ev.target);
    }
    const target = listTarget(ev.target);
    const f = ws.folder();
    if (!target || target.kind === "root" || !f || !hasFolderEdits(f.source) || renaming !== null || !(ev.target instanceof HTMLElement) || ev.target.dataset["path"] === undefined) return;
    if (ev.key === "F2") startRename(target);
    else if (ev.key === "Delete") void deleteListEntry(target);
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  });
}

/**
 * 文書が編集されたことを自動保存に知らせる（有効なら、編集が止まってから保存する。F-FILE-6）。
 *
 * @param key 文書のキー
 */
function onEdited(key: string): void {
  auto.notify(key);
}

/**
 * 画面に戻ったとき、他のアプリでの変更を確かめ、表示中のファイルに限らず、変わった・消されたファイルをまとめて知らせる（F-FILE-8）。
 * 足された・消されたファイルは、フォルダの一覧にも反映される（Workspace が変更を知らせ、一覧を描き直す）。
 */
async function checkExternal(): Promise<void> {
  // 反映待ちの入力を先に書き込み、未保存の変更として数える（入力したばかりの文書を読み直して入力を失わないため）
  flushQuiet();
  const { reloaded, stale, removed } = await ws.checkExternal();
  const active = shownKey ? ws.get(shownKey) : undefined;
  if (active && reloaded.includes(active.key)) setText(active.text, { fromText: true });
  const names = (keys: string[]) => keys.map((k) => ws.get(k)?.name ?? "").filter((n) => n);
  const notice = externalNotice(names(reloaded), names(stale), names(removed));
  if (notice) toast(notice);
}

/** 反映待ちの入力を、編集し始めたときの確かめ（F-FILE-18）をせずに書き込んでいる間 true。 */
let quietFlush = false;

/**
 * 反映待ちの入力を、編集し始めたときの確かめ（F-FILE-18）をせずに書き込む。
 * 保存・閉じる・画面に戻ったときの確かめは、他のアプリでの変更をそれぞれで扱う（F-FILE-7・F-FILE-8）ので、確かめのダイアログを重ねない。
 */
function flushQuiet(): void {
  quietFlush = true;
  try {
    flushEdit();
  } finally {
    quietFlush = false;
  }
}

/** 他のアプリで変わっていたことを、編集し始めたときに尋ねている文書のキー（その間の自動保存の競合は知らせない）。 */
const askingFresh = new Set<string>();

/**
 * 未保存の変更が無い状態から編集し始めた文書のファイルが、他のアプリで変わっていないかを確かめる。
 * 変わっていれば、ファイル名を示して、読み込むか・このまま編集するかを尋ねる（F-FILE-18）。
 *
 * @param key 文書のキー
 */
async function checkOnEditStart(key: string): Promise<void> {
  if (!(await ws.changedElsewhere(key))) return;
  const doc = ws.get(key);
  if (!doc) return;
  askingFresh.add(key);
  try {
    const r = await ask(t("app-files-edit-start-title"), editStartText(doc.name), [
      { id: "keep", label: t("app-files-edit-start-keep") },
      { id: "reload", label: t("app-files-edit-start-reload"), kind: "primary" },
    ]);
    if (r?.id !== "reload") return;
    flushEdit();
    await ws.reload(key);
    if (shownKey === key) showDoc(key);
  } catch (e) {
    toastFailure(t("app-files-reload-failed"), e);
  } finally {
    askingFresh.delete(key);
  }
}

/**
 * 表示中の文書を編集で書き換え、未保存の変更が無い状態からの編集なら、他のアプリでの変更を確かめる（F-FILE-18）。
 *
 * @param change 文書を書き換える操作（テキストか配置）
 */
function editShown(change: (key: string) => void): void {
  if (!shownKey) return;
  const key = shownKey;
  const before = ws.get(key);
  const fresh = !quietFlush && !!before?.ref && !before.stale && !ws.isDirty(before);
  change(key);
  onEdited(key);
  const after = ws.get(key);
  if (fresh && after && ws.isDirty(after)) void checkOnEditStart(key);
}

/** サンプルの文書（名前・テキスト・配置ファイルの文字列）。 */
interface Sample {
  name: string;
  text: string;
  layout: string;
}

/** 「サンプルを開く」の一覧の 1 件（一覧の中で変わらない名前・一覧に出す名前・説明・開いたときに並べる図・サンプルの文書）。 */
interface SampleChoice {
  id: string;
  title: string;
  note: string;
  views: string[];
  doc: Sample;
}

/**
 * 開いているファイルが無いときの案内のボタン（前回の続きを開く・新しいファイル・ファイルを開く・フォルダを開く・サンプルを開く）に操作をつなぐ（F-FILE-13・F-FILE-14）。
 * フォルダを開けないブラウザでは、フォルダを開くボタンを出さない。
 *
 */
function initNoDoc(): void {
  $('#noDoc [data-nodoc="openFolder"]').hidden = !local;
  $("#noDoc").addEventListener("click", (ev) => {
    const c = closest(ev, "[data-nodoc]")?.dataset["nodoc"];
    if (c === "resume") void resumeAsked();
    else if (c === "new") newUntitled();
    else if (c === "open") void openFile();
    else if (c === "openFolder") void openFolder();
    else if (c === "sample") void chooseSample();
  });
}

/**
 * ファイル操作を初期化し、前回の続き（開いていたフォルダとファイル・下書き・表示していたファイル）から始める（F-FILE-11・F-FILE-13）。
 * 前回の続きが無ければサンプルを表示し、前回すべてのファイルを閉じて終えたなら、開いているファイルが無いことの案内を出す（F-FILE-14）。
 * フォルダを開く許可が要るときは、「前回の続きを開く」を示す。起動時に 1 回呼ぶ。
 * テキストと配置の変更をワークスペースに反映し、未保存のままページを離れるときに警告し（F-FILE-5）、
 * 画面に戻ったときに他のアプリでの変更を確かめる（F-FILE-8）。
 *
 * @param sample 起動したときに開くサンプルの文書（名前・テキスト・配置ファイルの文字列）
 * @param opts samples は「サンプルを開く」の一覧に出すサンプル（F-FILE-20）。onResumed は、「前回の続きを開く」で戻した文書の解析結果が届いた後に呼ぶ関数（図のタブを戻す）
 * @returns 始め方を決めて表示し終えたら解決する Promise（「前回の続きを開く」を示したときは、押されるのを待たずに解決する）
 * @example
 * await initFiles(START_SAMPLE, { samples: sampleChoices(), onResumed: resumeTabs }) // → 前回の続き（無ければサンプル）を表示している
 */
export async function initFiles(sample: Sample, opts: { samples?: SampleChoice[]; onResumed?: () => void } = {}): Promise<void> {
  sampleDoc = sample;
  sampleList = opts.samples ?? [];
  if (opts.onResumed) onResumed = opts.onResumed;
  const w = window as unknown as FsApi;
  local = hasFsAccess(window) ? new LocalFolderProvider(w, idbHandleStore) : null;
  browser = new BrowserFileProvider({ choose: chooseFiles, download: (name, text) => download(name, text, "text/plain;charset=utf-8") });
  const providers: FileProvider[] = local ? [local, browser] : [browser];
  ws = new Workspace(new ProviderRegistry(providers), kvDraftStore(store), kvSessionStore(store));
  autoSave = store.get(AUTOSAVE_KEY) === "1";
  auto = new AutoSaver(ws, browserTimer, () => autoSave, (key, outcome) => {
    if (outcome === "conflict" && askingFresh.has(key)) return; // 編集し始めたときのダイアログで尋ねている（F-FILE-18）
    if (outcome === "conflict") toast(t("app-files-autosave-conflict", { name: ws.get(key)?.name ?? "" }));
    // 失敗しても文書は未保存のまま（●）なので、知らせるだけにして、保存（Ctrl+S）で試し直してもらう（F-FILE-6）
    else if (typeof outcome === "object") {
      // 手動の保存と同じく、他のアプリに消されたファイルは「名前を付けて保存」で保存し直せることも伝える（F-FILE-2・F-FILE-6。#266）
      console.warn("autosave failed:", outcome.failed);
      toast(t("app-files-autosave-failed", { name: ws.get(key)?.name ?? "", reason: saveErrorText(outcome.failed) }));
    }
  });
  onTextChange((text) => editShown((key) => ws.setText(key, text)));
  onLayoutChange((layout) => {
    const doc = shownKey ? ws.get(shownKey) : undefined;
    // 読めなかった・この版の知らない機能を含む配置ファイルは、ほかの版の内容を壊さないよう保存しない（開いたときに知らせてある。ADR-0023）
    if (!doc || writeLock(doc.savedLayout)) return;
    // 読んだときのファイルにあった、この版の知らない項目（新しい版の項目など）は消さずに書き戻す
    editShown((key) => ws.setLayout(key, keepExtras(layout, doc.savedLayout)));
  });
  // 設定ファイルの読み取りの状態を先に変えてから描く
  onOpenProjectFile((path) => openInFolder(path));
  onRewriteProjectFiles(rewriteOthers);
  onAnalyzedProject(scheduleProjectProblems);
  $("#problems").addEventListener("click", (ev) => {
    // ほかのファイルの行は、そのファイルを開いてその行へ移る（ADR-0021 §6）
    const b = closest(ev, "button[data-path]");
    const path = b?.dataset["path"];
    if (path !== undefined) openInFolder(path, Number(b?.dataset["at"] ?? 0));
  });
  ws.subscribe(syncProject);
  ws.subscribe(syncProjectFiles);
  ws.subscribe(renderFiles);
  ws.subscribe(warnLostDrafts);
  initMenu();
  initExplorer();
  initPlugins({
    canOpenFolders: !!local,
    folder: () => ws.folder(),
    project: () => project,
    refreshFolder,
    rerender: renderFiles,
    pickPluginFolder,
    openImported,
    hasOpenDoc: () => shownKey !== null,
    browser: idbBrowserPlugins,
    data: idbPluginData,
  });
  initNoDoc();
  $("#btnSample").onclick = () => {
    closeMenus();
    void chooseSample();
  };
  window.addEventListener("beforeunload", (ev) => {
    flushEdit();
    if (ws.hasUnsavedFiles()) ev.preventDefault();
  });
  window.addEventListener("focus", () => void checkExternal());
  await start();
  renderFiles();
  void refreshRecents().then(() => {
    // 前回のフォルダの記録が新しい版の形なら、使えないことを知らせる（記録は消さない。C-11、ADR-0023 §4。#241）
    if (handleStoreTooNew()) toast(TOO_NEW_HANDLES);
  });
}

/** 前回のフォルダの記録（IndexedDB）が新しい版の形で使えないときの知らせ（#241）。 */
const TOO_NEW_HANDLES = t("app-files-recent-record-too-new");
