// 図の要素の名前を、その場で書き換える入力欄（F-EDIT-3）。要素の名前の上に重ね、図の移動・拡大に付いて動く。

import { isPseudoState } from "../render/state-machine";
import type { ModelNode } from "../core";
import { $ } from "./dom";
import { composing } from "./keyboard";
import { t } from "../l10n";

/** 入力欄の幅の最小（px）。 */
const MIN_WIDTH = 140;
/** 入力欄の幅に、今の名前の幅へ足す余白（px）。 */
const ROOM = 40;
/** 図の枠の端と入力欄の間に残すすき間（px）。 */
const EDGE = 4;

/** 開いている入力欄。 */
interface NameEdit {
  readonly key: string;
  readonly input: HTMLInputElement;
}
let editing: NameEdit | null = null;

/**
 * 図の要素の名前を、その場で書き換えられるか。ほかのファイルの要素・メモ・接続の点・開始と終了の記号・名前の無い要素は書き換えない。
 *
 * @param n 図の要素
 * @returns 書き換えられるなら true
 * @example
 * canEditName(part def Kettle)   // → true
 * canEditName(開始の記号)         // → false
 * canEditName(名前の無い状態)     // → false
 */
export function canEditName(n: ModelNode): boolean {
  const implicit = !!n.flow && (n.kind === "start" || n.kind === "done");
  return !!n.name && !n.file && !n.note && !n.junction && !implicit && !isPseudoState(n);
}

/** 入力欄を閉じる（名前は変えない）。開いていなければ何もしない。 */
function closeNameEdit(): void {
  const e = editing;
  // 取り除くと blur が届くので、先に閉じたことにする
  editing = null;
  e?.input.remove();
  $("#wrap").classList.remove("naming");
}

/**
 * 開いている入力欄を、要素の名前の上に置き直す（図を描き直した・動かした・拡大したとき）。要素が図から無くなっていたら閉じる。
 */
export function placeNameEdit(): void {
  if (!editing) return;
  const { key, input } = editing;
  // 名前は、要素の中で最初に書く太字の文字。記号だけの要素（分岐など）では、横に書いた名前
  const g = document.querySelector(`#gNodes [data-key="${CSS.escape(key)}"]`);
  const label = g?.querySelector('text[font-weight="700"]') ?? g?.querySelector("text");
  if (!label) {
    closeNameEdit();
    return;
  }
  const wrap = $("#wrap").getBoundingClientRect(), r = label.getBoundingClientRect();
  const width = Math.min(Math.max(MIN_WIDTH, r.width + ROOM), wrap.width - EDGE * 2);
  const height = input.offsetHeight;
  // 枠の外にはみ出すと、入力したときにブラウザが枠の中をスクロールして図がずれるので、枠の中に収める
  const within = (v: number, size: number, room: number): number => Math.max(EDGE, Math.min(v, room - size - EDGE));
  input.style.width = `${width}px`;
  input.style.left = `${within(r.left + r.width / 2 - wrap.left - width / 2, width, wrap.width)}px`;
  input.style.top = `${within(r.top + r.height / 2 - wrap.top - height / 2, height, wrap.height)}px`;
}

/**
 * 要素の名前を、その場で書き換え始める。今の名前を選んだ状態で入力欄を出し、Enter で決め、Esc でやめる。
 * ほかを押して離れたら、変えた名前で決める（空なら変えない）。Enter で断られたら、入れた名前のまま直せるように開いておく。
 *
 * @param n 名前を変える図の要素
 * @param rename 名前を変える処理。変えたら true、断られたら（理由は知らせ済み）false を返す
 */
export function startNameEdit(n: ModelNode, rename: (name: string) => Promise<boolean>): void {
  closeNameEdit();
  const input = document.createElement("input");
  input.className = "nameedit";
  input.value = n.name;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", t("app-inspect-rename-label"));
  const mine: NameEdit = { key: n.key, input };
  let busy = false;
  const commit = (keepOpen: boolean): void => {
    if (busy) return;
    busy = true;
    const done = rename(input.value.trim());
    if (!keepOpen) closeNameEdit();
    void done.then((ok) => {
      busy = false;
      if (ok && editing === mine) closeNameEdit();
    });
  };
  input.onkeydown = (ev) => {
    if (composing(ev) || (ev.key !== "Enter" && ev.key !== "Escape")) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.key === "Enter") commit(true);
    else closeNameEdit();
  };
  input.onblur = () => {
    if (editing !== mine || busy) return;
    const name = input.value.trim();
    if (name && name !== n.name) commit(false);
    else closeNameEdit();
  };
  // 入力欄の上では、図のメニューでなくブラウザのメニュー（貼り付けなど）を出す
  input.oncontextmenu = (ev) => ev.stopPropagation();
  editing = mine;
  // 書き換える間はインスペクタを隠す（図の下のほうの要素に重なるため）
  $("#wrap").classList.add("naming");
  $("#wrap").append(input);
  placeNameEdit();
  input.focus({ preventScroll: true });
  input.select();
}
