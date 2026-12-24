// 登録簿の索引から載っているプラグインの ID を読む（F-TEL-1、ADR-0026）の単体テスト。
import { describe, expect, it } from "vitest";
import { fetchListedIds, listedIds, type FetchJson } from "./registry";

describe("listedIds", () => {
  it("索引に載っている ID を取り出し、形の正しくない ID は入れない", () => {
    // Act
    const ids = listedIds({ plugins: [{ id: "jp.example.lint", name: "Lint" }, { id: "Bad ID" }, { id: 3 }, null, { id: "io.acme.export" }] });
    // Assert
    expect([...(ids ?? [])]).toEqual(["jp.example.lint", "io.acme.export"]);
  });

  it("プラグインが 1 つも無い索引は、空の集まりにする（境界値）", () => {
    expect(listedIds({ plugins: [] })?.size).toBe(0);
  });

  it.each([[null], ["<html>"], [{}], [{ plugins: "x" }], [[]]])("索引の形でなければ null にする（異常系: %j）", (index) => {
    expect(listedIds(index)).toBeNull();
  });
});

describe("fetchListedIds", () => {
  it("認証情報と Referer を付けずに取りに行き、載っている ID を返す", async () => {
    // Arrange
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn: FetchJson = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ plugins: [{ id: "jp.example.lint" }] }) };
    };
    // Act
    const ids = await fetchListedIds("https://registry.example/index.json", fetchFn);
    // Assert
    expect([...(ids ?? [])]).toEqual(["jp.example.lint"]);
    expect(calls).toEqual([{ url: "https://registry.example/index.json", init: { credentials: "omit", referrerPolicy: "no-referrer" } }]);
  });

  it("取れない・読めないときは、例外を出さずに null を返す（異常系: 404・拒否・壊れた JSON）", async () => {
    // Arrange
    const notFound: FetchJson = async () => ({ ok: false, json: async () => ({}) });
    const offline: FetchJson = () => Promise.reject(new Error("offline"));
    const broken: FetchJson = async () => ({ ok: true, json: () => Promise.reject(new SyntaxError("bad")) });
    // Act・Assert
    expect(await fetchListedIds("https://x/", notFound)).toBeNull();
    expect(await fetchListedIds("https://x/", offline)).toBeNull();
    expect(await fetchListedIds("https://x/", broken)).toBeNull();
  });
});
