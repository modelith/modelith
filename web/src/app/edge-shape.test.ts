// 線の形の調整（F-VIEW-16）：曲がり角を通る経路と、付け替えた端。
import { describe, expect, it } from "vitest";
import { build, parse } from "../core/rust";
import { bendPoints, boxesOf, computeRoutes, longestLabel, segmentMids, type NodeBox } from "../render/geometry";
import { emptyView, layoutFromJson, layoutToJson } from "../render/layout";
import { serializeLayout } from "../render/layout-file";
import { dragCorner, dragSegment, grabOf, hasShape, moveEnd, nearestSegment, pruneShapes, renameEdgeKeys, resetShape, setAnchor, setShape, shiftBends, straightenCorner, type Grab } from "./edge-shape";

/** A を (0, 0)、B を (400, 0) に置いた一般の図の箱と線。 */
function twoBoxes() {
  const M = build(parse("package P { part def A { part b : B; } part def B; }"));
  const pos = { A: [0, 0] as [number, number], B: [400, 0] as [number, number] };
  const rects = boxesOf(M.nodes, pos);
  const box = new Map<string, NodeBox>(M.nodes.filter((n) => n.key in pos).map((n) => [n.key, { ...(rects.get(n.key) as NodeBox), n, pins: [] }]));
  const edges = M.edges.filter((e) => box.has(e.from) && box.has(e.to));
  return { box, edges, id: edges[0]?.id ?? "" };
}

describe("bendPoints（F-VIEW-16）", () => {
  it("始点の縁の向きに出て、曲がり角を通り、終点の縁の向きから入る", () => {
    // Act
    const pts = bendPoints({ P: [100, 50], N: [1, 0] }, [[200, 100]], { P: [300, 200], N: [0, -1] });
    // Assert
    expect(pts).toEqual([[100, 50], [200, 50], [200, 100], [300, 100], [300, 200]]);
  });

  it("続けて同じ点は 1 つにし、一直線に並んだ曲がり角は残す（境界値）", () => {
    // Act
    const pts = bendPoints({ P: [0, 0], N: [1, 0] }, [[100, 0], [100, 0]], { P: [200, 0], N: [-1, 0] });
    // Assert
    expect(pts).toEqual([[0, 0], [100, 0], [200, 0]]);
  });

  it("区間ごとの中央と向きを返し、短い区間は除く（境界値）", () => {
    // Act
    const mids = segmentMids([[0, 0], [24, 0], [24, 23], [100, 23]]);
    // Assert（長さ 24 は出し、23 は出さない）
    expect(mids).toEqual([{ k: 0, p: [12, 0], horiz: true }, { k: 2, p: [62, 23], horiz: true }]);
  });

  it("ラベルは最も長い区間に置く", () => {
    expect(longestLabel([[0, 0], [100, 0], [100, 40]])).toEqual({ x: 50, y: 13, a: "middle" });
    expect(longestLabel([[0, 0], [0, 80]])).toEqual({ x: 5, y: 44, a: "start" });
  });
});

describe("computeRoutes の曲がり角と付け替えた端（F-VIEW-16）", () => {
  it("曲がり角があれば、自動の経路の代わりにそこを通り、折れ点を via に返す", () => {
    // Arrange
    const { box, edges, id } = twoBoxes();
    const L = { ...emptyView(), bends: { [id]: [[300, 200]] as [number, number][] } };
    // Act
    const r = computeRoutes(box, edges, L, "ortho").get(id);
    // Assert（両端の下の縁から出入りし、曲がり角 (300, 200) を通る）
    expect(r?.via).toEqual([[112, 44], [112, 200], [512, 200], [512, 44]]);
    expect([r?.from.side, r?.to.side]).toEqual(["b", "b"]);
    expect(r?.via).toEqual(r?.pts);
  });

  it("付け替えた端は、指定した縁の位置から出る", () => {
    // Arrange
    const { box, edges, id } = twoBoxes();
    const L = { ...emptyView(), anchors: { [id]: [["b", 0.25], null] as [["b", number], null] } };
    // Act
    const r = computeRoutes(box, edges, L, "ortho").get(id);
    // Assert
    expect([r?.from.side, r?.from.t]).toEqual(["b", 0.25]);
  });

  it("曲がり角も付け替えも無ければ、つまみは両端だけ（境界値）", () => {
    // Arrange
    const { box, edges, id } = twoBoxes();
    // Act
    const r = computeRoutes(box, edges, undefined, "ortho").get(id);
    // Assert
    expect(r?.via).toHaveLength(2);
  });
});

describe("曲がり角と端の位置の配置ファイル（F-VIEW-16、ADR-0005）", () => {
  it("@bends と @anchors を書いて読み戻し、線ごとに 1 行にする", () => {
    // Arrange
    const L = { v: { ...emptyView(), pos: { A: [0, 0] as [number, number] }, bends: { e1: [[10, 20], [30, 20]] as [number, number][] }, anchors: { e1: [null, ["l", 0.5]] as [null, ["l", number]] } } };
    // Act
    const json = layoutToJson(L);
    const text = serializeLayout(L);
    // Assert
    expect(layoutFromJson(json)).toEqual(L);
    expect(text).toContain('      "@bends": {\n        "e1": [[10,20],[30,20]]\n      }');
    expect(text).toContain('      "@anchors": {\n        "e1": [null,["l",0.5]]\n      }');
  });

  it("形の合わない曲がり角と端の位置は捨てる（異常系）", () => {
    // Act
    const L = layoutFromJson({ v: { "@bends": { e1: [[1]], e2: [] }, "@anchors": { e1: [["z", 0.5], null], e2: [null] } } });
    // Assert
    expect(L["v"]?.bends).toBeUndefined();
    expect(L["v"]?.anchors).toBeUndefined();
  });
});

describe("線の形の書き換え（F-VIEW-16）", () => {
  it("端を付け替えると、その端の接続点の指定を外し、両端とも無くなれば線の端の項目を消す", () => {
    // Arrange
    const L = { ...emptyView(), ends: { e1: ["a1", null] as [string, null] } };
    // Act
    setAnchor(L, "e1", "f", ["b", 0.3]);
    // Assert
    expect(L.anchors?.["e1"]).toEqual([["b", 0.3], null]);
    expect(L.ends["e1"]).toBeUndefined();
    expect(hasShape(L, "e1")).toBe(true);
  });

  it("元に戻すと、曲がり角と付け替えた端を消す", () => {
    // Arrange
    const L = { ...emptyView(), bends: { e1: [[1, 1]] as [number, number][] }, anchors: { e1: [null, ["l", 0.5]] as [null, ["l", number]] } };
    // Act
    resetShape(L, "e1");
    // Assert
    expect(hasShape(L, "e1")).toBe(false);
  });

  it("要素の名前を変えたら線の ID の鍵を付け替え、無くなった線の形は消す", () => {
    // Arrange
    const L = { ...emptyView(), bends: { "comp|A|B|#1": [[1, 1]] as [number, number][], "comp|C|D|#1": [[2, 2]] as [number, number][] } };
    // Act
    renameEdgeKeys(L.bends, "A", "X");
    pruneShapes(L, new Set(["comp|X|B|#1"]));
    // Assert
    expect(Object.keys(L.bends)).toEqual(["comp|X|B|#1"]);
  });
});

/** 上の B（(200, 0)）から下の A（(100, 300)）へ、上の縁から出て下の縁へ入る S 字の線。両端は辺に沿って動かせる。 */
function sLine(): Grab {
  return {
    pts: [[150, 300], [150, 200], [250, 200], [250, 50]],
    ends: [
      { N: [0, -1], at: ["t", 0.25], pin: false, slide: { o: 100, len: 200 } },
      { N: [0, 1], at: ["b", 0.25], pin: false, slide: { o: 200, len: 200 } },
    ],
  };
}

describe("区間・曲がり角のドラッグ（F-VIEW-16）", () => {
  it("途中の区間は平行に動き、曲がり角を増やさない", () => {
    // Act
    const s = dragSegment(sLine(), 1, [33, 41]);
    // Assert（区間に沿った向きの 33 は使わず、10 単位にそろえる）
    expect(s).toEqual({ bends: [[150, 240], [250, 240]], anchors: [["t", 0.25], ["b", 0.25]] });
  });

  it.each([["始点の要素の縁から 10 手前で止まる（境界値）", 150, 290], ["終点の要素の縁から 10 手前で止まる（境界値）", -190, 60]])("途中の区間は、%s", (_name, dy, y) => {
    // Act
    const s = dragSegment(sLine(), 1, [0, dy]);
    // Assert
    expect(s.bends).toEqual([[150, y], [250, y]]);
  });

  it("要素につながる区間は、線の端を辺に沿って動かす", () => {
    // Act
    const s = dragSegment(sLine(), 2, [50, 0]);
    // Assert
    expect(s).toEqual({ bends: [[150, 200], [300, 200]], anchors: [["t", 0.25], ["b", 0.5]] });
  });

  it.each([
    ["角から 8 の位置までは端が動く（境界値）", 110, { bends: [[110, 200], [250, 200]], t: 0.05 }],
    ["辺の外では、端を残して要素のそばで折る", 60, { bends: [[150, 282], [60, 282], [60, 200], [250, 200]], t: 0.25 }],
  ])("%s", (_name, x, want) => {
    // Act
    const s = dragSegment(sLine(), 0, [x - 150, 0]);
    // Assert
    expect(s.bends).toEqual(want.bends);
    expect(s.anchors[0]).toEqual(["t", want.t]);
  });

  it("接続点に付いた端は動かさず、要素のそばで折る", () => {
    // Arrange
    const g = sLine();
    g.ends[1] = { ...g.ends[1], pin: true, slide: null };
    // Act
    const s = dragSegment(g, 2, [50, 0]);
    // Assert
    expect(s).toEqual({ bends: [[150, 200], [300, 200], [300, 68], [250, 68]], anchors: [["t", 0.25], null] });
  });

  it("隣の区間に近づけると一直線にそろい、まっすぐな線になる", () => {
    // Act
    const s = dragSegment(sLine(), 0, [95, 0]);
    // Assert（中央の 1 点だけを残す）
    expect(s).toEqual({ bends: [[250, 175]], anchors: [["t", 0.75], ["b", 0.25]] });
  });

  it("曲がり角は、両隣の区間ごと動く", () => {
    // Act
    const s = dragCorner(sLine(), 0, [20, 40]);
    // Assert
    expect(s).toEqual({ bends: [[170, 240], [250, 240]], anchors: [["t", 0.35], ["b", 0.25]] });
  });

  it("曲がり角を消すと折れが減り、減らせないときは null（異常系）", () => {
    // Arrange
    const corner: Grab = { ...sLine(), pts: [[150, 300], [150, 200], [250, 200]] };
    // Act
    const s = straightenCorner(sLine(), 0);
    const none = straightenCorner(corner, 0);
    // Assert
    expect(s?.bends).toHaveLength(1);
    expect(none).toBeNull();
  });

  it("点に最も近い区間を選ぶ", () => {
    // Arrange
    const { pts } = sLine();
    // Act
    const ks = [nearestSegment(pts, [152, 260]), nearestSegment(pts, [200, 190]), nearestSegment(pts, [251, 60])];
    // Assert
    expect(ks).toEqual([0, 1, 2]);
  });

  it("描いた線をつかんで動かすと、その形のまま描かれ、同じ辺のほかの線は動かない", () => {
    // Arrange（A から B・C へ、どちらも A の同じ辺から出る）
    const M = build(parse("package P { part def A { part b : B; part c : C; } part def B; part def C; }"));
    const pos = { A: [200, 0] as [number, number], B: [0, 400] as [number, number], C: [400, 400] as [number, number] };
    const rects = boxesOf(M.nodes, pos);
    const box = new Map<string, NodeBox>(M.nodes.filter((n) => n.key in pos).map((n) => [n.key, { ...(rects.get(n.key) as NodeBox), n, pins: [] }]));
    const edges = M.edges.filter((e) => box.has(e.from) && box.has(e.to));
    const [e, other] = [edges.find((x) => x.to === "B")?.id ?? "", edges.find((x) => x.to === "C")?.id ?? ""];
    const before = computeRoutes(box, edges, undefined, "ortho");
    const rt = before.get(e);
    if (!rt) throw new Error("線がありません");
    const L = emptyView();
    // Act
    const s = dragSegment(grabOf(rt, box.get("A") as NodeBox, box.get("B") as NodeBox), 1, [0, 60]);
    setShape(L, e, s);
    const after = computeRoutes(box, edges, L, "ortho");
    // Assert
    expect(after.get(e)?.pts.slice(1, -1)).toEqual(s.bends);
    expect(after.get(e)?.pts).toHaveLength(rt.pts.length);
    expect(after.get(other)?.d).toBe(before.get(other)?.d);
  });
});

describe("要素を動かしたときと、端を別の辺へ移したときの線（F-VIEW-16）", () => {
  it("曲がり角へ行って戻るだけの出っ張りは描かない", () => {
    // Arrange（下の縁から出て (500, 200) まで行き過ぎ、(450, 200) へ戻る形）
    const { box, edges, id } = twoBoxes();
    const L = { ...emptyView(), bends: { [id]: [[100, 200], [700, 200], [450, 200]] as [number, number][] } };
    // Act
    const pts = computeRoutes(box, edges, L, "ortho").get(id)?.pts ?? [];
    // Assert
    expect(pts.some((p) => p[0] === 700)).toBe(false);
    expect(pts).toHaveLength(4);
  });

  it("線が自分の要素を突き抜ける位置へ要素を動かしたら自動の経路で描き、曲がり角は残す", () => {
    // Arrange（A の下の縁から出る線の曲がり角が、A の上に来た）
    const { box, edges, id } = twoBoxes();
    const L = { ...emptyView(), bends: { [id]: [[112, -200], [450, -200]] as [number, number][] }, anchors: { [id]: [["b", 0.5], null] as [["b", number], null] } };
    // Act
    const r = computeRoutes(box, edges, L, "ortho").get(id);
    // Assert
    expect(r?.via).toHaveLength(2);
    expect(r?.pts.some((p) => p[1] === -200)).toBe(false);
    expect(L.bends[id]).toHaveLength(2);
  });

  it("端を別の辺へ移すと曲がり角を捨て、元の辺に戻すと曲がり角も戻す", () => {
    // Arrange
    const bends: [number, number][] = [[10, 20]];
    const L = { ...emptyView(), bends: { e1: bends } };
    // Act・Assert
    moveEnd(L, "e1", "f", ["t", 0.5], { side: "l", bends });
    expect([L.bends["e1"], hasShape(L, "e1")]).toEqual([undefined, true]);
    moveEnd(L, "e1", "f", ["l", 0.7], { side: "l", bends });
    expect(L.bends["e1"]).toEqual([[10, 20]]);
  });

  it("両端をまとめて動かした線の曲がり角は、同じだけ動く", () => {
    // Act
    const moved = shiftBends({ e1: [[10, 20], [30, 20]] }, [30, -10]);
    // Assert
    expect(moved).toEqual({ e1: [[40, 10], [60, 10]] });
  });

  it("両端とも接続点に付いた線の形を書くと、縁の位置は残さない", () => {
    // Arrange
    const L = { ...emptyView(), anchors: { e1: [null, ["l", 0.5]] as [null, ["l", number]] } };
    // Act
    setShape(L, "e1", { bends: [[1, 2]], anchors: [null, null] });
    // Assert
    expect([L.anchors["e1"], hasShape(L, "e1")]).toEqual([undefined, true]);
  });
});
