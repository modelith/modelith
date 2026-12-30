// つながったポートの位置をそろえる計算（F-VIEW-18）。
import { describe, expect, it } from "vitest";
import type { ModelEdge, ModelNode, Port } from "../core";
import { build, parse } from "../core/rust";
import { computeRoutes, boxesOf, pinsOf, type NodeBox } from "./geometry";
import type { ViewLayout } from "./layout";
import { alignedGuides, alignPorts, dragPort, placeAligned, portLinks, PORT_PULL, pullToPorts, type PortLink } from "./port-align";
import { contentOf, viewDef } from "./view-content";

/** ポートだけを持つ部品（高さ 44）。ポートは「向き:名前」で書く。 */
const node = (key: string, ports: string[], container?: string): ModelNode => ({
  key, name: key, short: "", kind: "part def", isDef: true, fam: "part", trans: [], phase: null, phaseOwn: false,
  ports: ports.map((p) => ({ dir: p.split(":")[0], name: p.split(":")[1], type: "" })) as unknown as Port[],
  ...(container ? { container } : {}),
  entry: { kind: "part def", isDef: true, short: "", name: key, type: "", owner: null, pe: null, start: 0, headEnd: 0, end: 0, head: "", exprs: [], children: [], idx: 0 },
});
const flow = (from: string, fp: string, to: string, tp: string): ModelEdge =>
  ({ id: `${from}.${fp}|${to}.${tp}`, kind: "flow", from, to, label: "", fromPort: `port:${fp}`, toPort: `port:${tp}` }) as unknown as ModelEdge;
const layout = (pos: ViewLayout["pos"], more: Partial<ViewLayout> = {}): ViewLayout => ({ pos, pins: {}, ends: {}, ...more });

const A = node("A", ["out:o"]), B = node("B", ["in:i", "out:o"]), C = node("C", ["in:i"]);
const AB = flow("A", "o", "B", "i"), BC = flow("B", "o", "C", "i");
const link = (gap: number, axis: 0 | 1 = 1): PortLink => ({
  axis, a: { node: "A", pin: "o", at: [0, 0] }, b: { node: "B", pin: "i", at: axis === 1 ? [100, gap] : [gap, 100] },
});

describe("portLinks（向かい合うポートの組）", () => {
  it("右の縁のポートと、その右にある要素の左の縁のポートを、高さをそろえる組にする", () => {
    // Act
    const links = portLinks({ nodes: [A, B], edges: [AB] }, layout({ A: [0, 0], B: [300, 10] }), "ibd");
    // Assert
    expect(links).toEqual([{ axis: 1, a: { node: "A", pin: "port:o", at: [224, 22] }, b: { node: "B", pin: "port:i", at: [300, 32] } }]);
  });

  it("上下の縁で向かい合うポートは、横の位置をそろえる組にする", () => {
    // Arrange
    const L = layout({ A: [0, 0], B: [20, 200] }, { pins: { A: { "port:o": ["b", 0.5] }, B: { "port:i": ["t", 0.5] } } });
    // Act
    const links = portLinks({ nodes: [A, B], edges: [AB] }, L, "ibd");
    // Assert
    expect(links.map((l) => l.axis)).toEqual([0]);
  });

  it.each([
    ["相手が後ろにある", layout({ A: [600, 0], B: [0, 0] })],
    ["向かい合わない縁にある", layout({ A: [0, 0], B: [300, 0] }, { pins: { B: { "port:i": ["t", 0.5] } } })],
    ["曲がり角を足した線", layout({ A: [0, 0], B: [300, 0] }, { bends: { [AB.id]: [[260, 80]] } })],
    ["ポートにつながない端に変えた線", layout({ A: [0, 0], B: [300, 0] }, { ends: { [AB.id]: [null, "port:i"] } })],
  ])("%s ときは組にしない", (_, L) => {
    // Act
    const links = portLinks({ nodes: [A, B], edges: [AB] }, L, "ibd");
    // Assert
    expect(links).toEqual([]);
  });

  it("外の部品とその中の部品をつなぐ線は、組にしない", () => {
    // Arrange
    const inner = node("B", ["in:i"], "A");
    const L = layout({ A: [0, 0], B: [20, 60] }, { pins: { A: { "port:o": ["l", 0.5] }, B: { "port:i": ["r", 0.5] } } });
    // Act
    const links = portLinks({ nodes: [A, inner], edges: [AB] }, L, "ibd");
    // Assert
    expect(links).toEqual([]);
  });
});

describe("pullToPorts・alignedGuides（動かしている要素を相手のポートに合わせる）", () => {
  it.each([
    [PORT_PULL, -PORT_PULL],
    [-PORT_PULL, PORT_PULL],
    [PORT_PULL + 0.1, null],
    [0, 0],
  ])("高さの差が %d なら、足す量は %d（境界値）", (gap, want) => {
    // Act
    const [x, y] = pullToPorts([link(gap)], new Set(["B"]));
    // Assert
    expect(x).toBeNull();
    expect(y === null ? null : y + 0).toBe(want);
  });

  it("近い相手が 2 つあれば、差の小さい方に合わせる。横は横の組だけで決める", () => {
    // Act
    const by = pullToPorts([link(7), link(-3), link(5, 0)], new Set(["B"]));
    // Assert
    expect(by).toEqual([-5, 3]);
  });

  it("両方とも動かしている・どちらも動かしていない組には合わせない", () => {
    // Act
    const both = pullToPorts([link(3)], new Set(["A", "B"]));
    const none = pullToPorts([link(3)], new Set(["C"]));
    // Assert
    expect([both, none]).toEqual([[null, null], [null, null]]);
  });

  it("補助線は、そろった組だけに出す", () => {
    // Act
    const guides = alignedGuides([link(0), link(3)], new Set(["B"]));
    // Assert
    expect(guides).toEqual([[[0, 0], [100, 0]]]);
  });
});

describe("dragPort（ポートを縁に沿って動かす）", () => {
  const c = { nodes: [A, node("B", ["in:i"])], edges: [AB] };

  it("相手のポートに近ければ、ぴったり同じ高さにする", () => {
    // Arrange（相手の高さは 22。B の上端は 3 なので、格子では合わない）
    const L = layout({ A: [0, 0], B: [300, 3] });
    // Act
    const at = dragPort(c, L, "ibd", "B", "port:i", [300, 26]);
    // Assert
    expect(at?.[0]).toBe("l");
    expect(3 + (at?.[1] ?? 0) * 44).toBeCloseTo(22, 2);
  });

  it("相手の高さが角に近すぎるときは、合わせない", () => {
    // Arrange（相手の高さは、B の上端から 4）
    const L = layout({ A: [0, 0], B: [300, 18] });
    // Act
    const at = dragPort(c, L, "ibd", "B", "port:i", [300, 26]);
    // Assert（角から 10 の位置のまま）
    expect(at).toEqual(["l", 0.227]);
  });

  it("要素が図に無ければ null（異常系）", () => {
    // Act
    const at = dragPort(c, layout({}), "ibd", "Gone", "port:i", [0, 0]);
    // Assert
    expect(at).toBeNull();
  });
});

describe("alignPorts（まとめてそろえる）", () => {
  const c = { nodes: [A, B, C], edges: [AB, BC] };

  it("最も左の要素を基準に、線をたどって順にそろえる", () => {
    // Act
    const moved = alignPorts(c, layout({ A: [0, 0], B: [300, 10], C: [600, -20] }), "ibd", ["C", "B", "A"]);
    // Assert
    expect([...moved]).toEqual([["B", [300, 0]], ["C", [600, 0]]].reverse());
  });

  it("選んでいない要素は動かさない", () => {
    // Act
    const moved = alignPorts(c, layout({ A: [0, 0], B: [300, 10], C: [600, -20] }), "ibd", ["A", "B"]);
    // Assert
    expect([...moved.keys()]).toEqual(["B"]);
  });

  it("動かすとほかの要素に重なるときは、動かさない", () => {
    // Arrange（B の行き先に D がある）
    const D = node("D", []);
    const L = layout({ A: [0, 0], B: [300, 100], D: [300, 0] });
    // Act
    const moved = alignPorts({ nodes: [A, B, D], edges: [AB] }, L, "ibd", ["A", "B"]);
    // Assert
    expect(moved.size).toBe(0);
  });

  it.each([[50, 1], [49, 0]])("動かす量が 50 のとき、上限 %d なら動かす要素は %d 個（境界値）", (limit, count) => {
    // Act
    const moved = alignPorts(c, layout({ A: [0, 0], B: [300, 50], C: [900, 900] }), "ibd", ["A", "B"], limit);
    // Assert
    expect(moved.size).toBe(count);
  });

  it("外の部品を動かすときは、中の部品も同じ量だけ動かす", () => {
    // Arrange
    const inner = node("I", [], "B");
    const L = layout({ A: [0, 100], B: [300, 0], I: [320, 60] });
    // Act
    const moved = alignPorts({ nodes: [A, B, inner], edges: [AB] }, L, "ibd", ["A", "B", "I"]);
    // Assert
    const dy = (moved.get("B")?.[1] ?? 0) - 0;
    expect(dy).not.toBe(0);
    expect(moved.get("I")).toEqual([320, 60 + dy]);
  });
});

describe("placeAligned（自動の配置でもポートをそろえる、F-VIEW-3）", () => {
  const TEXT = `package K {
    item def Heat;
    port def HeatPort { out item h : Heat; }
    part def Src { port o : HeatPort; port o2 : HeatPort; }
    part def Dst { port i : ~HeatPort; }
    part def Sys { part s : Src; part d : Dst; connect s.o to d.i; }
}`;
  const content = () => {
    const m = build(parse(TEXT));
    const ibdCtx = m.nodes.find((n) => n.name === "Sys")?.key ?? null;
    return contentOf(m, { view: "ibd", modelView: null, ibdCtx, seqCtx: null, flowCtx: null, stateCtx: null, phase: "" }, {});
  };

  it("縁の上の位置が違うポート（1/3 と 1/2）をつなぐ線が、まっすぐになる", () => {
    // Arrange
    const c = content();
    const L = layout({});
    // Act
    placeAligned(c, viewDef("ibd"), L.pos, null);
    // Assert
    const boxes = boxesOf(c.nodes, L.pos);
    const box = new Map(c.nodes.map((n): [string, NodeBox] => [n.key, { ...(boxes.get(n.key) as NodeBox), n, pins: pinsOf(n, L, "ibd") }]));
    const routes = [...computeRoutes(box, c.edges, L, "ortho").values()];
    expect(new Set([...boxes.values()].map((b) => b.y)).size).toBe(2);
    expect(routes.map((r) => r.pts.length)).toEqual([2]);
  });

  it("既に置かれている要素は動かさない", () => {
    // Arrange
    const c = content();
    const pos = Object.fromEntries(c.nodes.map((n, i) => [n.key, [i * 300, i * 5] as [number, number]]));
    const before = structuredClone(pos);
    // Act
    placeAligned(c, viewDef("ibd"), pos, null);
    // Assert
    expect(pos).toEqual(before);
  });
});
