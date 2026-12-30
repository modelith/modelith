// 初めて使う人への操作の案内（F-GUIDE-1）を画面に出す。サイドバーの下（狭い画面では図の上）のカードで、サンプルを使って 3 つの操作を試してもらう。
// 進み具合の判断は guide-steps.ts。ほかの画面の部品は、操作が済んだら guideStep() で知らせる。

import { t } from "../l10n";
import { $, closest, esc, store } from "./dom";
import { GUIDE_STEPS, markStep, nextStep, serializeGuide, startGuide, type GuideState, type GuideStep } from "./guide-steps";

/** 案内の状態を置く localStorage のキー。 */
const GUIDE_KEY = "modelith-guide";

/** 手順の見出しと説明。 */
const TEXT: Record<GuideStep, { title: string; note: string }> = {
  select: { title: t("app-guide-select"), note: t("app-guide-select-note") },
  rename: { title: t("app-guide-rename"), note: t("app-guide-rename-note") },
  gap: { title: t("app-guide-gap"), note: t("app-guide-gap-note") },
};

let state: GuideState = { open: false, done: [] };

/**
 * 案内の中身の HTML を作る。すべて済ませたら、手順の代わりに次にすることを出す。
 *
 * @param s 案内の状態
 * @returns カードの中身の HTML
 * @example
 * guideHtml({ open: true, done: ["select"] })                  // → '<div class="ghead">…</div><p>…</p><ol><li class="done">…</li><li class="now">…</li><li>…</li></ol>'
 * guideHtml({ open: true, done: ["select", "rename", "gap"] }) // → '<div class="ghead">…</div><p>…</p><div class="acts">…</div>'
 */
function guideHtml(s: GuideState): string {
  const head = `<div class="ghead"><b id="guideTitle">${esc(t("app-guide-title"))}</b><button data-guide="close" aria-label="${esc(t("app-guide-close"))}" title="${esc(t("app-guide-close"))}">×</button></div>`;
  const next = nextStep(s);
  if (!next)
    return `${head}<p>${esc(t("app-guide-done"))}</p><div class="acts"><button class="primary" data-guide="new">${esc(t("app-guide-new"))}</button><button data-guide="samples">${esc(t("app-guide-samples"))}</button></div>`;
  const item = (id: GuideStep): string => {
    const done = s.done.includes(id);
    const mark = done ? `<span class="gmark" role="img" aria-label="${esc(t("app-guide-step-done"))}">✓</span>` : `<span class="gmark" aria-hidden="true">${GUIDE_STEPS.indexOf(id) + 1}</span>`;
    return `<li class="${done ? "done" : id === next ? "now" : ""}"${id === next ? ' aria-current="step"' : ""}>${mark}<span>${esc(TEXT[id].title)}${id === next ? `<small>${esc(TEXT[id].note)}</small>` : ""}</span></li>`;
  };
  return `${head}<p class="gintro">${esc(t("app-guide-intro"))}</p><ol>${GUIDE_STEPS.map(item).join("")}</ol>`;
}

/** 案内を、今の状態に合わせて描き直す。 */
function renderGuide(): void {
  const el = $("#guide");
  el.hidden = !state.open;
  el.innerHTML = state.open ? guideHtml(state) : "";
}

/**
 * 案内の状態を変えて、覚え、描き直す。
 *
 * @param next 新しい状態
 */
function setGuide(next: GuideState): void {
  state = next;
  store.set(GUIDE_KEY, serializeGuide(state));
  renderGuide();
}

/**
 * 案内の手順の操作が済んだことを知らせる。案内を出していない・もう済ませた手順なら何もしない。
 *
 * @param step 済んだ手順
 */
export function guideStep(step: GuideStep): void {
  const next = markStep(state, step);
  if (next !== state) setGuide(next);
}

/** 案内を最初の手順から出す（「ヘルプ」の「操作の案内」）。 */
export function restartGuide(): void {
  setGuide({ open: true, done: [] });
}

/**
 * 案内のカードを置く場所を、画面の幅に合わせる。広い画面ではサイドバーの下、狭い画面ではサイドバーが別のタブになるので図の上に置く。
 *
 * @param narrow 狭い画面か
 */
function placeGuide(narrow: boolean): void {
  if (narrow) $("#wrap").before($("#guide"));
  else $(".treepane").append($("#guide"));
}

/**
 * 案内を用意する。初めて使うときだけ自動で出し、途中で閉じたページを開き直したら続きから出す。起動時に 1 回呼ぶ。
 *
 * @param opts firstVisit：このブラウザで初めて使うか・narrow：狭い画面かを知らせるメディアクエリ・onNew／onSamples：最後まで試した後の「新しいファイル」「ほかのサンプル」を押したときに呼ぶ関数・onClose：閉じたときに呼ぶ関数
 */
export function initGuide(opts: { firstVisit: boolean; narrow: MediaQueryList; onNew: () => void; onSamples: () => void; onClose: () => void }): void {
  state = startGuide(store.get(GUIDE_KEY), opts.firstVisit);
  placeGuide(opts.narrow.matches);
  opts.narrow.addEventListener("change", (ev) => placeGuide(ev.matches));
  $("#guide").addEventListener("click", (ev) => {
    const a = closest(ev, "[data-guide]")?.dataset["guide"];
    if (!a) return;
    setGuide({ open: false, done: [] });
    if (a === "new") opts.onNew();
    else if (a === "samples") opts.onSamples();
    else opts.onClose();
  });
  renderGuide();
}
