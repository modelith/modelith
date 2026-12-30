// 初めて使う人への操作の案内（F-GUIDE-1）の進み具合。何を済ませたか・出すか・どう覚えるかを決める。画面には触れない。

/** 案内の手順（試す順）。select：図の要素を選ぶ・rename：名前を変える・gap：トレースの抜けを見る。 */
export const GUIDE_STEPS = ["select", "rename", "gap"] as const;
/** 案内の手順の 1 つ。 */
export type GuideStep = (typeof GUIDE_STEPS)[number];

/** 案内の状態（出しているかと、済ませた手順）。 */
export interface GuideState {
  readonly open: boolean;
  readonly done: readonly GuideStep[];
}

const CLOSED = "closed";
const OPEN = "open:";

/**
 * 起動したときの案内の状態を決める。覚えた状態があればそれに従い、無ければ、初めて使うときだけ出す。
 *
 * @param saved 覚えた状態（serializeGuide の文字列）。無ければ null
 * @param firstVisit このブラウザで初めて使うか
 * @returns 案内の状態。知らない手順の名前は捨てる
 * @example
 * startGuide(null, true)                // → { open: true, done: [] }
 * startGuide(null, false)               // → { open: false, done: [] }（前から使っている人には出さない）
 * startGuide("open:select,gone", false) // → { open: true, done: ["select"] }
 * startGuide("closed", true)            // → { open: false, done: [] }
 */
export function startGuide(saved: string | null, firstVisit: boolean): GuideState {
  if (saved === null) return { open: firstVisit, done: [] };
  if (!saved.startsWith(OPEN)) return { open: false, done: [] };
  const names = saved.slice(OPEN.length).split(",");
  return { open: true, done: GUIDE_STEPS.filter((s) => names.includes(s)) };
}

/**
 * 案内の状態を、覚えておく文字列にする。
 *
 * @param state 案内の状態
 * @returns 出していれば "open:" と済ませた手順、出していなければ "closed"
 * @example
 * serializeGuide({ open: true, done: ["select", "gap"] }) // → "open:select,gap"
 * serializeGuide({ open: false, done: ["select"] })       // → "closed"
 */
export function serializeGuide(state: GuideState): string {
  return state.open ? OPEN + state.done.join(",") : CLOSED;
}

/**
 * 手順を 1 つ済ませる。
 *
 * @param state 案内の状態
 * @param step 済ませた手順
 * @returns 済ませた後の状態。案内を出していない・もう済ませた手順なら、渡した state をそのまま返す
 * @example
 * markStep({ open: true, done: [] }, "select")  // → { open: true, done: ["select"] }
 * markStep({ open: false, done: [] }, "select") // → 渡した状態のまま
 */
export function markStep(state: GuideState, step: GuideStep): GuideState {
  return !state.open || state.done.includes(step) ? state : { open: true, done: [...state.done, step] };
}

/**
 * 次に試す手順（まだ済ませていない最初の手順）。
 *
 * @param state 案内の状態
 * @returns 次の手順。すべて済ませたなら null
 * @example
 * nextStep({ open: true, done: ["select"] })                  // → "rename"
 * nextStep({ open: true, done: ["select", "rename", "gap"] }) // → null
 */
export function nextStep(state: GuideState): GuideStep | null {
  return GUIDE_STEPS.find((s) => !state.done.includes(s)) ?? null;
}
