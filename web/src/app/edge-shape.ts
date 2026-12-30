// 線の形の調整（F-VIEW-16）：配置（ViewLayout）の曲がり角と付け替えた端を書き換える。判断だけの純粋関数。
// 画面の操作（つまみのドラッグ・ダブルクリック・インスペクタのボタン）は canvas.ts・inspector.ts が呼ぶ。

import { CORNER_CLEAR, gathersAtCenter, simplifyPath, type NodeBox, type Route, type RouteEnd } from "../render/geometry";
import type { Anchors, PinPos, Pos, Side, ViewLayout } from "../render/layout";

/** つかんだ線の端。 */
interface GrabEnd {
  /** 辺の外向きの向き。 */
  N: Pos;
  /** 端のある辺と、辺に沿った割合。 */
  at: PinPos;
  /** 接続点（ポートなど）に付いた端か（付け替えずに残す）。 */
  pin: boolean;
  /** 端を辺に沿って動かせるとき、辺の始まりの座標と長さ。動かせなければ null。 */
  slide: { o: number; len: number } | null;
}

/** つかんだときの線の形（直角の折れ点と両端）。ドラッグの間は変えず、動かした形をここから毎回作る。 */
export interface Grab {
  pts: Pos[];
  ends: [GrabEnd, GrabEnd];
}

/** 線の、利用者が調整した形（曲がり角と両端の縁の位置）。 */
export interface EdgeShape {
  bends: Pos[];
  anchors: Anchors;
}

/** 辺に沿って動かせない端から、線をまっすぐ出しておく長さ。 */
const STUB = 18;
/** 要素のそばの折れを、要素の縁から離しておく幅（線が縁に重なったり、要素の中へ入ったりしないように）。 */
const CLEAR = 10;
/** 区間を、隣の区間と一直線にそろえる距離（図の座標）。 */
const ALIGN = 6;

/**
 * 表示中の線の経路から、つかんだときの形を作る。
 *
 * @param rt 線の経路（直角の経路。computeRoutes の "ortho"）
 * @param from 始点の要素の矩形
 * @param to 終点の要素の矩形
 * @returns 折れ点と両端
 * @example
 * // A (0, 0, 100×50) の右の縁から B (300, 0, 100×50) の左の縁へのまっすぐな線
 * grabOf(rt, A, B).pts // → [[100, 25], [300, 25]]
 */
export function grabOf(rt: Route, from: NodeBox, to: NodeBox): Grab {
  const end = (e: RouteEnd, b: NodeBox): GrabEnd => {
    const across = e.side === "t" || e.side === "b";
    const slide = e.pin || gathersAtCenter(b.n) ? null : { o: across ? b.x : b.y, len: across ? b.w : b.h };
    return { N: e.N, at: [e.side, e.t], pin: !!e.pin, slide };
  };
  return { pts: simplifyPath(rt.pts), ends: [end(rt.from, from), end(rt.to, to)] };
}

/**
 * 区間 k が動く向きの座標の番号（横の区間は縦に動くので 1、縦の区間は横に動くので 0）。
 *
 * @param pts 折れ点
 * @param k 区間の番号（pts[k] と pts[k + 1] の間）
 * @returns 0（x）か 1（y）
 * @example
 * axisOf([[0, 0], [50, 0], [50, 80]], 0) // → 1
 * axisOf([[0, 0], [50, 0], [50, 80]], 1) // → 0
 */
const axisOf = (pts: readonly Pos[], k: number): 0 | 1 => (pts[k]?.[1] === pts[k + 1]?.[1] ? 1 : 0);

/**
 * 点に最も近い区間の番号を求める。
 *
 * @param pts 折れ点（2 点以上）
 * @param p 点（図の座標）
 * @returns 区間の番号（同じ近さなら先の区間）
 * @example
 * nearestSegment([[0, 0], [50, 0], [50, 80]], [48, 40]) // → 1
 * nearestSegment([[0, 0], [50, 0]], [99, 99])           // → 0
 */
export function nearestSegment(pts: readonly Pos[], p: Pos): number {
  let best = 0, bd = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k] as Pos, b = pts[k + 1] as Pos;
    const near = (i: 0 | 1): number => Math.max(Math.min(a[i], b[i]), Math.min(Math.max(a[i], b[i]), p[i]));
    const d = Math.hypot(p[0] - near(0), p[1] - near(1));
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best;
}

/**
 * 区間を動かす先を決める。隣の区間に近ければ一直線にそろえ（折れをなくせるように）、そうでなければ 10 単位の格子に合わせる。
 * 要素から出てすぐ折れる区間は、要素の縁より手前で止める。
 *
 * @param g つかんだときの形
 * @param k 区間の番号
 * @param v 動かす先の座標（横の区間なら y、縦の区間なら x）
 * @returns そろえた座標
 * @example
 * // 折れ点が [[26, 90], [26, 40], [52, 40], [52, 0]]（始点は要素の上の縁）
 * snapSegment(g, 0, 48) // → 52（隣の縦の区間にそろえる）
 * snapSegment(g, 0, 13) // → 10
 * snapSegment(g, 1, 95) // → 80（始点の縁の y = 90 から 10 離す）
 */
function snapSegment(g: Grab, k: number, v: number): number {
  const { pts } = g;
  const ax = axisOf(pts, k);
  const near = [pts[k - 1], pts[k + 2]].flatMap((p) => (p && Math.abs(p[ax] - v) <= ALIGN ? [p[ax]] : []));
  let to = near[0] ?? Math.round(v / 10) * 10;
  const last = pts.length - 1;
  for (const [on, p, N] of [[k === 1, pts[0], g.ends[0].N], [k === last - 2, pts[last], g.ends[1].N]] as const) {
    if (!on || !p || N[ax] === 0) continue;
    const edge = p[ax] + N[ax] * CLEAR;
    to = N[ax] > 0 ? Math.max(to, edge) : Math.min(to, edge);
  }
  return to;
}

/**
 * 区間を、向きを変えずに平行に動かす。隣の区間は伸び縮みしてつながったままにする。要素につながる区間なら、線の端を辺に沿って動かす。
 * 端を動かせないとき（接続点に付いた端・辺の外）は、端は残し、要素から少し出たところで折る。
 *
 * @param g つかんだときの形
 * @param k 区間の番号
 * @param v 動かす先の座標（横の区間なら y、縦の区間なら x）
 * @returns 動かした形（折れ点は、一直線の点を残したまま。k より前に点を足すことがある）
 * @example
 * // [[50, 200], [50, 100], [150, 100], [150, 0]] の横の区間を y = 60 へ
 * shiftSegment(g, 1, 60).pts // → [[50, 200], [50, 60], [150, 60], [150, 0]]
 */
function shiftSegment(g: Grab, k: number, v: number): Grab {
  const ax = axisOf(g.pts, k);
  const moved = (p: Pos): Pos => (ax === 0 ? [v, p[1]] : [p[0], v]);
  const ends: [GrabEnd, GrabEnd] = [g.ends[0], g.ends[1]];
  const place = (i: 0 | 1, p: Pos): Pos[] => {
    const e = ends[i], s = e.slide;
    if (s && e.N[ax] === 0 && v >= s.o + CORNER_CLEAR && v <= s.o + s.len - CORNER_CLEAR) {
      ends[i] = { ...e, at: [e.at[0], +((v - s.o) / s.len).toFixed(5)] };
      return [moved(p)];
    }
    const stub: Pos = [p[0] + e.N[0] * STUB, p[1] + e.N[1] * STUB];
    return [p, stub, moved(stub)];
  };
  const a = g.pts[k] as Pos, b = g.pts[k + 1] as Pos;
  const head = k === 0 ? place(0, a) : [...g.pts.slice(0, k), moved(a)];
  const tail = k + 2 === g.pts.length ? place(1, b).reverse() : [moved(b), ...g.pts.slice(k + 2)];
  return { pts: [...head, ...tail], ends };
}

/**
 * 動かした形を、配置に書く形（曲がり角と両端の縁の位置）にする。曲がり角が無くなったら、まっすぐな線のまま残るよう中央に 1 点を置く。
 *
 * @param g 動かした形
 * @returns 曲がり角と両端の縁の位置（接続点に付いた端は null）
 * @example
 * // まっすぐな線 [[100, 25], [300, 25]]
 * shapeOf(g) // → { bends: [[200, 25]], anchors: [["r", 0.5], ["l", 0.5]] }
 */
function shapeOf(g: Grab): EdgeShape {
  const pts = simplifyPath(g.pts);
  const a = pts[0] ?? [0, 0], z = pts[pts.length - 1] ?? a;
  const corners = pts.slice(1, -1);
  return {
    bends: corners.length ? corners : [[(a[0] + z[0]) / 2, (a[1] + z[1]) / 2]],
    anchors: [g.ends[0].pin ? null : g.ends[0].at, g.ends[1].pin ? null : g.ends[1].at],
  };
}

/**
 * つかんだ区間を、ドラッグした分だけ平行に動かした形を作る（F-VIEW-16）。
 *
 * @param g つかんだときの形
 * @param k 区間の番号
 * @param d ドラッグした量（図の座標。区間に沿った向きの分は使わない）
 * @returns 動かした形
 * @example
 * // [[50, 200], [50, 100], [150, 100], [150, 0]] の横の区間を、下へ 40
 * dragSegment(g, 1, [30, 40]).bends // → [[50, 140], [150, 140]]
 */
export function dragSegment(g: Grab, k: number, d: Pos): EdgeShape {
  const ax = axisOf(g.pts, k);
  return shapeOf(shiftSegment(g, k, snapSegment(g, k, (g.pts[k]?.[ax] ?? 0) + d[ax])));
}

/**
 * つかんだ曲がり角を、両隣の区間ごと動かした形を作る（F-VIEW-16）。
 *
 * @param g つかんだときの形
 * @param i 曲がり角の番号（0 から。折れ点の i + 1 番目）
 * @param d ドラッグした量（図の座標）
 * @returns 動かした形
 * @example
 * // [[50, 200], [50, 100], [150, 100], [150, 0]] の 1 つ目の曲がり角を (20, 40) だけ
 * dragCorner(g, 0, [20, 40]).bends // → [[70, 140], [150, 140]]
 */
export function dragCorner(g: Grab, i: number, d: Pos): EdgeShape {
  const to = (k: number): number => snapSegment(g, k, (g.pts[i + 1]?.[axisOf(g.pts, k)] ?? 0) + d[axisOf(g.pts, k)]);
  // 後ろの区間を先に動かす（前の区間を動かすと、始点の側に点が増えて番号がずれることがあるため）
  return shapeOf(shiftSegment(shiftSegment(g, i + 1, to(i + 1)), i, to(i)));
}

/**
 * 曲がり角を消し、折れを減らした形を作る（F-VIEW-16）。曲がり角の隣の短い区間をなくし、その両側の区間を一直線にそろえる。
 *
 * @param g つかんだときの形
 * @param i 曲がり角の番号（0 から）
 * @returns 折れの減った形。減らせなければ null（曲がり角が 1 つだけのときなど）
 * @example
 * // [[50, 200], [50, 100], [150, 100], [150, 0]]。両端の要素の幅が足りれば、まっすぐな線になる
 * straightenCorner(g, 0)?.bends // → [[150, 100]]
 */
export function straightenCorner(g: Grab, i: number): EdgeShape | null {
  const { pts } = g;
  const len = (k: number): number => Math.hypot((pts[k + 1]?.[0] ?? 0) - (pts[k]?.[0] ?? 0), (pts[k + 1]?.[1] ?? 0) - (pts[k]?.[1] ?? 0));
  const inner = [i, i + 1].filter((k) => k > 0 && k + 2 < pts.length).sort((a, b) => len(a) - len(b));
  for (const k of inner) {
    const ax = axisOf(pts, k + 1);
    for (const next of [shiftSegment(g, k + 1, pts[k]?.[ax] ?? 0), shiftSegment(g, k - 1, pts[k + 1]?.[ax] ?? 0)])
      if (simplifyPath(next.pts).length < pts.length) return shapeOf(next);
  }
  return null;
}

/**
 * 線の、利用者が調整した形を配置に書く。
 *
 * @param L ビューの配置（書き換える）
 * @param id 線の ID
 * @param s 書く形
 * @example
 * setShape(L, "e1", { bends: [[10, 20]], anchors: [null, null] }) // → L.bends.e1 が [[10, 20]] になり、L.anchors.e1 は無くなる
 */
export function setShape(L: ViewLayout, id: string, s: EdgeShape): void {
  (L.bends ||= {})[id] = s.bends;
  if (s.anchors[0] || s.anchors[1]) (L.anchors ||= {})[id] = s.anchors;
  else delete L.anchors?.[id];
}

/**
 * 線の端を縁に沿って動かすか、別の辺へ付け替える。別の辺へ移したら、前の辺に合わせた曲がり角は捨てて経路を引き直す（F-VIEW-16）。
 *
 * @param L ビューの配置（書き換える）
 * @param id 線の ID
 * @param end 始点（"f"）か終点（"t"）か
 * @param at 縁の位置
 * @param was つかんだときの辺と曲がり角（同じ辺に戻したら、曲がり角も戻す）
 * @example
 * // 左の辺から出ていた線の始点を、上の辺へ
 * moveEnd(L, "e1", "f", ["t", 0.5], { side: "l", bends: [[10, 20]] }) // → L.anchors.e1 が [["t", 0.5], null]、L.bends.e1 は無くなる
 */
export function moveEnd(L: ViewLayout, id: string, end: "f" | "t", at: PinPos, was: { side: Side; bends: Pos[] | undefined }): void {
  setAnchor(L, id, end, at);
  if (at[0] === was.side && was.bends) (L.bends ||= {})[id] = was.bends;
  else delete L.bends?.[id];
}

/**
 * 両端の要素をまとめて動かす線の曲がり角を、同じだけ動かした表を作る（F-VIEW-16）。
 *
 * @param bends 動かす前の曲がり角（線の ID → 位置）
 * @param d 動かした量（図の座標）
 * @returns 動かした後の曲がり角
 * @example
 * shiftBends({ e1: [[10, 20]] }, [30, 0]) // → { e1: [[40, 20]] }
 * shiftBends({}, [30, 0])                 // → {}
 */
export const shiftBends = (bends: Readonly<Record<string, Pos[]>>, d: Pos): Record<string, Pos[]> =>
  Object.fromEntries(Object.entries(bends).map(([id, ps]) => [id, ps.map((p): Pos => [p[0] + d[0], p[1] + d[1]])]));

/**
 * 線の端を、要素の縁の位置に付け替える。その端に接続点を指定していれば外す（付け替えた位置を使う）。
 *
 * @param L ビューの配置（書き換える）
 * @param id 線の ID
 * @param end 始点（"f"）か終点（"t"）か
 * @param at 縁の位置（`[向き, 縁に沿った割合]`）
 * @example
 * setAnchor(L, "e1", "t", ["l", 0.5]) // → L.anchors.e1 が [null, ["l", 0.5]] になる
 */
export function setAnchor(L: ViewLayout, id: string, end: "f" | "t", at: PinPos): void {
  const i = end === "f" ? 0 : 1;
  const a: Anchors = ((L.anchors ||= {})[id] ||= [null, null]);
  a[i] = at;
  const e = L.ends[id];
  if (e) {
    e[i] = null;
    if (!e[0] && !e[1]) delete L.ends[id];
  }
}

/**
 * 線に、利用者が調整した形（曲がり角・付け替えた端）があるか。
 *
 * @param L ビューの配置
 * @param id 線の ID
 * @returns 曲がり角か付け替えた端があれば true
 * @example
 * hasShape(L, "e1") // → true（曲がり角がある）
 * hasShape(emptyView(), "e1") // → false
 */
export const hasShape = (L: ViewLayout, id: string): boolean => !!L.bends?.[id]?.length || !!L.anchors?.[id];

/**
 * 線の形を元に戻す（曲がり角と付け替えた端を消し、自動の経路に戻す）。
 *
 * @param L ビューの配置（書き換える）
 * @param id 線の ID
 * @example
 * resetShape(L, "e1") // → L.bends.e1・L.anchors.e1 が無くなる
 */
export function resetShape(L: ViewLayout, id: string): void {
  delete L.bends?.[id];
  delete L.anchors?.[id];
}

/**
 * 要素のキーを変えたとき、線の ID（`種類|元のキー|先のキー|…`）を鍵にした表の鍵を付け替える（線の端・曲がり角・付け替えた端）。
 *
 * @param table 線の ID → 値の表（書き換える。無ければ何もしない）
 * @param oldKey 元の要素のキー
 * @param newKey 新しい要素のキー
 * @example
 * renameEdgeKeys({ "flow|A|B|#1": 1 }, "A", "X") // → 表が { "flow|X|B|#1": 1 } になる
 */
export function renameEdgeKeys<T>(table: Record<string, T> | undefined, oldKey: string, newKey: string): void {
  if (!table) return;
  for (const [k, val] of Object.entries(table)) {
    const parts = k.split("|");
    if (parts[1] !== oldKey && parts[2] !== oldKey) continue;
    table[parts.map((s, i) => ((i === 1 || i === 2) && s === oldKey ? newKey : s)).join("|")] = val;
    delete table[k];
  }
}

/**
 * 無くなった線の、曲がり角と付け替えた端を消す。
 *
 * @param L ビューの配置（書き換える）
 * @param ids 今ある線の ID
 * @example
 * pruneShapes(L, new Set(["e2"])) // → L.bends・L.anchors から e2 以外を消す
 */
export function pruneShapes(L: ViewLayout, ids: ReadonlySet<string>): void {
  for (const k of Object.keys(L.bends ?? {})) if (!ids.has(k)) delete L.bends?.[k];
  for (const k of Object.keys(L.anchors ?? {})) if (!ids.has(k)) delete L.anchors?.[k];
}
