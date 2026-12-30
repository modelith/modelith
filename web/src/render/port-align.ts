// つながったポートの位置をそろえ、間の線をまっすぐにする計算（F-VIEW-18）。
// 配置の座標を読んで「どれだけ動かすか」を返すだけで、画面の状態には触れない。

import type { ModelEdge, ModelNode } from "../core/types.ts";
import { boxesOf, edgeEnds, nearestBorder, pinPoint, pinsOf, placeView, type Box } from "./geometry.ts";
import type { Pos, ViewLayout } from "./layout.ts";
import type { ViewContent, ViewDef } from "./view-content.ts";

/** 動かしている要素・ポートが、相手のポートに吸い付く距離（図の座標）。要素を動かす格子（10）の半分より大きくし、格子では合わない高さにも合うようにする。 */
export const PORT_PULL = 8;
/** 自動の配置で、ポートをそろえるために動かしてよい量。段の間の空き（110）の半分より小さくし、上下の段に重ならないようにする。 */
const AUTO_SHIFT = 50;
/** 辺の角から、ポートを離す幅（nearestBorder と同じ）。 */
const CORNER = 8;

/** 線の片方の端にあるポート（接続点）と、図の上の位置。 */
export interface PortEnd {
  node: string;
  pin: string;
  at: Pos;
}

/** 向かい合う 2 つのポートをつなぐ線。axis は、そろえるとまっすぐになる座標（0：x・1：y）。 */
export interface PortLink {
  axis: 0 | 1;
  a: PortEnd;
  b: PortEnd;
}

/** 吸い付いたことを示す補助線（両端の座標）。 */
export type Guide = [Pos, Pos];

/** 図の要素と線（ViewContent のうち、ここで使うもの）。 */
type Drawn = Pick<ViewContent, "nodes" | "edges">;

/**
 * 向かい合うポートどうしの線を集める。右の縁のポートと、それより右にある要素の左の縁のポート（上下の縁も同じ）が向かい合う。
 * 利用者が曲がり角を足した線・ポートにつながっていない端のある線・入れ子の外と中をつなぐ線は除く。
 *
 * @param c 図の要素と線
 * @param L 図の配置
 * @param view ビューの ID（出すポートを決める。pinsOf と同じ）
 * @returns 向かい合うポートの組
 * @example
 * // A（0, 0, 224×44）の右のポート o と、B（300, 10, 224×44）の左のポート i がつながっている
 * portLinks({ nodes: [A, B], edges: [e] }, L, "ibd")
 * // → [{ axis: 1, a: { node: "A", pin: "port:o", at: [224, 22] }, b: { node: "B", pin: "port:i", at: [300, 32] } }]
 * // B が A の左にある（線が回り込む）
 * portLinks({ nodes: [A, B], edges: [e] }, L2, "ibd") // → []
 */
export function portLinks(c: Drawn, L: ViewLayout, view: string): PortLink[] {
  const boxes = boxesOf(c.nodes, L.pos);
  const byKey = new Map(c.nodes.map((n) => [n.key, n]));
  const end = (key: string, pin: string | null): (PortEnd & { nx: number; ny: number }) | null => {
    const n = byKey.get(key), b = boxes.get(key);
    const p = n && !n.junction && !n.note ? pinsOf(n, L, view).find((x) => x.id === pin) : undefined;
    if (!b || !p) return null;
    const q = pinPoint(b, p.side, p.t);
    return { node: key, pin: p.id, at: [q.x, q.y], nx: q.nx, ny: q.ny };
  };
  return c.edges.flatMap((e: ModelEdge): PortLink[] => {
    if (e.from === e.to || L.bends?.[e.id]) return [];
    if (ancestors(e.from, byKey).includes(e.to) || ancestors(e.to, byKey).includes(e.from)) return [];
    const ids = edgeEnds(e, L);
    const a = end(e.from, ids.f), b = end(e.to, ids.t);
    if (!a || !b) return [];
    const across = a.nx * (b.at[0] - a.at[0]) + a.ny * (b.at[1] - a.at[1]);
    if (a.nx !== -b.nx || a.ny !== -b.ny || across <= 0) return [];
    const strip = ({ node, pin, at }: PortEnd): PortEnd => ({ node, pin, at });
    return [{ axis: a.nx !== 0 ? 1 : 0, a: strip(a), b: strip(b) }];
  });
}

/**
 * 要素を中に描いている要素を、内側から順にたどる。
 *
 * @param key 要素のキー
 * @param byKey キーから要素への対応
 * @returns 外の要素のキー（内側から）。外の要素が無ければ空
 * @example
 * // C は B の中、B は A の中
 * ancestors("C", byKey) // → ["B", "A"]
 * ancestors("A", byKey) // → []
 */
function ancestors(key: string, byKey: ReadonlyMap<string, ModelNode>): string[] {
  const out: string[] = [];
  for (let k = byKey.get(key)?.container; k && !out.includes(k); k = byKey.get(k)?.container) out.push(k);
  return out;
}

/**
 * 動かしている要素のポートを、動かしていない相手のポートに合わせるために足す量を求める。
 * 縦・横それぞれで、差が PORT_PULL 以内のうち最も近い相手に合わせる。
 *
 * @param links 向かい合うポートの組（動かした後の座標で求めたもの）
 * @param moving 動かしている要素のキー
 * @returns [横, 縦] に足す量。合わせる相手が近くに無い向きは null
 * @example
 * // 動かしている B のポートが、A のポートより 6 下にある
 * pullToPorts(links, new Set(["B"]))      // → [null, -6]
 * pullToPorts(links, new Set(["A", "B"])) // → [null, null]（両方とも動かしている）
 */
export function pullToPorts(links: readonly PortLink[], moving: ReadonlySet<string>): [number | null, number | null] {
  const by: [number | null, number | null] = [null, null];
  for (const { axis, a, b } of links) {
    if (moving.has(a.node) === moving.has(b.node)) continue;
    const [mine, other] = moving.has(a.node) ? [a, b] : [b, a];
    const d = other.at[axis] - mine.at[axis];
    const best = by[axis];
    if (Math.abs(d) <= PORT_PULL && (best === null || Math.abs(d) < Math.abs(best))) by[axis] = d;
  }
  return by;
}

/**
 * 動かしている要素・ポートについて、位置がそろった組の補助線を求める。
 *
 * @param links 向かい合うポートの組（吸い付いた後の座標で求めたもの）
 * @param moving 動かしている要素のキー
 * @returns そろった組ごとの、ポートからポートへの線
 * @example
 * // B を動かして、A の (224, 22) と B の (300, 22) がそろった
 * alignedGuides(links, new Set(["B"])) // → [[[224, 22], [300, 22]]]
 * // 高さが違う
 * alignedGuides(links2, new Set(["B"])) // → []
 */
export function alignedGuides(links: readonly PortLink[], moving: ReadonlySet<string>): Guide[] {
  return links
    .filter(({ axis, a, b }) => moving.has(a.node) !== moving.has(b.node) && Math.abs(a.at[axis] - b.at[axis]) < 0.05)
    .map(({ a, b }): Guide => [a.at, b.at]);
}

/**
 * 縁に沿って動かしているポートの位置を決める。ふだんは nearestBorder の位置（10 単位）で、
 * 線の相手のポートと向かい合い、差が PORT_PULL 以内なら、相手にぴったり合わせる。
 *
 * @param c 図の要素と線
 * @param L 図の配置（pin の今の位置は使わない。書き換えない）
 * @param view ビューの ID
 * @param node ポートのある要素のキー
 * @param pin 動かしているポートの ID
 * @param at ポインタの位置（図の座標）
 * @returns 縁と、縁に沿った割合（配置に書く形）。要素が図に無ければ null
 * @example
 * // B（300, 10, 224×44）の左のポート i を、相手（224, 22）に近い (300, 25) へ動かす
 * dragPort(c, L, "ibd", "B", "port:i", [300, 25]) // → ["l", 0.27273]（y = 22）
 * dragPort(c, L, "ibd", "Gone", "port:i", [0, 0]) // → null
 */
export function dragPort(c: Drawn, L: ViewLayout, view: string, node: string, pin: string, at: Pos): [ReturnType<typeof nearestBorder>["side"], number] | null {
  const b = c.nodes.some((n) => n.key === node) ? boxesOf(c.nodes, L.pos).get(node) : undefined;
  if (!b) return null;
  const { side, t } = nearestBorder(b, at[0], at[1]);
  const moved: ViewLayout = { ...L, pins: { ...L.pins, [node]: { ...L.pins[node], [pin]: [side, t] } } };
  const axis = side === "l" || side === "r" ? 1 : 0;
  const start = axis === 1 ? b.y : b.x, len = axis === 1 ? b.h : b.w;
  // このポートの線だけを見る（同じ要素のほかのポートの線には合わせない）
  const mine = portLinks(c, moved, view).filter((l) => [l.a, l.b].some((e) => e.node === node && e.pin === pin));
  const by = pullToPorts(mine, new Set([node]))[axis];
  if (by === null) return [side, t];
  const along = t * len + by;
  return along < CORNER || along > len - CORNER ? [side, t] : [side, +(along / len).toFixed(5)];
}

/**
 * 選んだ要素を上下・左右に動かして、つながったポートの位置をそろえる量を求める。最も左の要素を基準に、線をたどって順に合わせる。
 * 動かすとほかの要素に重なるとき・動かす量が limit を超えるときは、その線では合わせない。
 *
 * @param c 図の要素と線
 * @param L 図の配置（書き換えない）
 * @param view ビューの ID
 * @param keys そろえる要素のキー（中の要素は、外の要素も選んでいれば、外の要素に付いて動く）
 * @param limit 1 つの要素を動かしてよい量の上限（既定は上限なし）
 * @returns 動かす要素（中の要素を含む）のキーから、新しい座標への対応。動かすものが無ければ空
 * @example
 * // A の右のポート（224, 22）と、B（300, 10）の左のポート（300, 32）がつながっている
 * alignPorts(c, L, "ibd", ["A", "B"]) // → Map { "B" → [300, 0] }
 * alignPorts(c, L, "ibd", ["A"])      // → Map {}（相手を選んでいない）
 */
export function alignPorts(c: Drawn, L: ViewLayout, view: string, keys: readonly string[], limit = Infinity): Map<string, Pos> {
  const byKey = new Map(c.nodes.map((n) => [n.key, n]));
  const chosen = new Set(keys);
  const tops = keys.filter((k) => L.pos[k] && !ancestors(k, byKey).some((o) => chosen.has(o)));
  const boxes = new Map([...boxesOf(c.nodes, L.pos)].map(([k, b]) => [k, { ...b }]));
  const links = portLinks(c, L, view);
  const family = (k: string): string[] => c.nodes.filter((n) => n.key === k || ancestors(n.key, byKey).includes(k)).map((n) => n.key);
  const shifts = new Map<string, Pos>(tops.map((k) => [k, [0, 0]]));
  const at = (e: PortEnd, axis: 0 | 1): number => e.at[axis] + (shifts.get(e.node)?.[axis] ?? 0);
  // 動かした先で、ほかの要素（中・外の要素を除く）に重なるか
  const blocked = (k: string, b: Box): boolean => {
    const own = new Set([...family(k), ...ancestors(k, byKey)]);
    return [...boxes].some(([o, r]) => !own.has(o) && b.x < r.x + r.w && r.x < b.x + b.w && b.y < r.y + r.h && r.y < b.y + b.h);
  };
  const settled = new Set<string>();
  const left = (k: string): number => boxes.get(k)?.x ?? 0;
  for (const start of [...tops].sort((p, q) => left(p) - left(q))) {
    const queue = settled.has(start) ? [] : [start];
    settled.add(start);
    for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
      for (const { axis, a, b } of links) {
        const from: PortEnd = a.node === k ? a : b, to: PortEnd = from === a ? b : a;
        if (from.node !== k || !shifts.has(to.node) || settled.has(to.node)) continue;
        const box = boxes.get(to.node);
        const d = at(from, axis) - at(to, axis);
        if (!box || Math.abs(d) > limit) continue;
        const next = { ...box, x: box.x + (axis === 0 ? d : 0), y: box.y + (axis === 1 ? d : 0) };
        if (d !== 0 && blocked(to.node, next)) continue;
        for (const f of family(to.node)) {
          const r = boxes.get(f);
          if (r) boxes.set(f, { ...r, x: r.x + (axis === 0 ? d : 0), y: r.y + (axis === 1 ? d : 0) });
        }
        shifts.set(to.node, axis === 0 ? [d, 0] : [0, d]);
        settled.add(to.node);
        queue.push(to.node);
      }
    }
  }
  const out = new Map<string, Pos>();
  for (const [k, [dx, dy]] of shifts) {
    if (Math.hypot(dx, dy) < 0.05) continue;
    for (const f of family(k)) {
      const p = L.pos[f];
      if (p) out.set(f, [tidy(p[0] + dx), tidy(p[1] + dy)]);
    }
  }
  return out;
}

/**
 * 座標を小数 3 桁に丸める（配置ファイルに長い小数を残さないため）。
 *
 * @param v 座標
 * @returns 丸めた座標
 * @example
 * tidy(7.333333333) // → 7.333
 * tidy(10)          // → 10
 */
export const tidy = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * 座標の無い要素を自動で並べ（placeView）、並べたばかりの要素を、つながったポートの位置がそろうように動かす（F-VIEW-3・F-VIEW-18）。
 * 既に置かれている要素は動かさない。画面と、画面の外の図の書き出しが共用する。
 *
 * @param c 図に出す要素と関係
 * @param v ビューの定義
 * @param pos この図の配置の座標（要素のキー → 左上）。書き換える
 * @param firstPhase モデルの最初の工程（無ければ null）
 * @example
 * // 高さの違う A・B のポートがつながっていて、どちらにも座標が無い
 * placeAligned(c, viewDef("ibd"), pos, null) // → A と B は、ポートの高さが同じになる位置に置かれる
 * // すべての要素に座標がある
 * placeAligned(c, viewDef("ibd"), pos, null) // → pos は変わらない
 */
export function placeAligned(c: ViewContent, v: ViewDef, pos: Record<string, Pos>, firstPhase: string | null): void {
  const fresh = c.nodes.filter((n) => !pos[n.key]);
  placeView(c, v, pos, firstPhase);
  const blocks = fresh.filter((n) => !n.junction && !n.note && !n.container).map((n) => n.key);
  const moved = alignPorts(c, { pos, pins: {}, ends: {} }, v.id, blocks, AUTO_SHIFT);
  if (!moved.size) return;
  for (const [k, p] of moved) pos[k] = p;
  // n 項の接続の点とメモは、動かした後の要素に合わせて置き直す
  for (const n of fresh) if (n.junction || n.note) delete pos[n.key];
  placeView(c, v, pos, firstPhase);
}
