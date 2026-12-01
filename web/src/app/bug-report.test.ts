// 不具合の報告の下書きの URL（F-TEL-2）。版と環境だけを書き込み、モデルのことは書き込まない。
import { describe, expect, it } from "vitest";
import { browserLabel, bugReportUrl, osLabel } from "./bug-report";

const CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const EDGE_WIN = `${CHROME_WIN} Edg/140.0.3485.54`;
const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const SAFARI_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

/** URL の問い合わせの欄を、名前と値の組にする。 */
const paramsOf = (url: string): Record<string, string> => Object.fromEntries(new URL(url).searchParams);

describe("browserLabel・osLabel（ブラウザと OS の名前）", () => {
  it.each([
    [CHROME_WIN, "Chrome 140", "Windows"],
    [EDGE_WIN, "Edge 140", "Windows"],
    [FIREFOX_LINUX, "Firefox 133", "Linux"],
    [SAFARI_MAC, "Safari 18", "macOS"],
    [SAFARI_IPHONE, "Safari 18", "iOS"],
    [CHROME_ANDROID, "Chrome 140", "Android"],
  ])("名乗りから、ブラウザの名前と主な版・OS の名前を書く（%#）", (ua, browser, os) => {
    // Act・Assert
    expect([browserLabel(ua), osLabel(ua)]).toEqual([browser, os]);
  });

  it("見分けられない名乗りは、どちらも空にする（異常系）", () => {
    // Act・Assert
    expect([browserLabel(""), osLabel(""), browserLabel("curl/8.0"), osLabel("curl/8.0")]).toEqual(["", "", "", ""]);
  });

  it("版の語が無いブラウザは、名前だけを書く（境界値）", () => {
    // Arrange（Safari の名乗りで Version/ が無いもの）
    const ua = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/605.1.15";
    // Act・Assert
    expect(browserLabel(ua)).toBe("Safari");
  });
});

describe("bugReportUrl（不具合の報告の下書き）", () => {
  it("不具合の書式を開き、版にコミットの短い名前を添え、ブラウザと OS を書き込む", () => {
    // Act
    const url = bugReportUrl("0.3.0-alpha.4", "3bf29a7c0ffee1234567", CHROME_WIN);
    // Assert
    expect(url.startsWith("https://github.com/modelith/modelith/issues/new?")).toBe(true);
    expect(paramsOf(url)).toEqual({ template: "bug.yml", version: "0.3.0-alpha.4 (3bf29a7)", env: "Chrome 140 / Windows" });
  });

  it("コミットの無いビルドは版だけ、見分けられない環境は欄ごと書き込まない（境界値）", () => {
    // Act
    const url = bugReportUrl("0.2.1", "", "");
    // Assert
    expect(paramsOf(url)).toEqual({ template: "bug.yml", version: "0.2.1" });
  });

  it("ブラウザだけ見分けられないときは、OS だけを書く", () => {
    // Act
    const url = bugReportUrl("0.2.1", "", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SomeBrowser/1.0");
    // Assert
    expect(paramsOf(url).env).toBe("Windows");
  });

  it("URL に使えない文字を含む版も、そのままの文字として運ぶ", () => {
    // Arrange（ビルドの版は手で変えられるので、& や # が来ても欄が崩れないこと）
    const version = "0.3.0-dev+a&b#c";
    // Act
    const url = bugReportUrl(version, "", CHROME_WIN);
    // Assert
    expect(paramsOf(url)).toEqual({ template: "bug.yml", version, env: "Chrome 140 / Windows" });
  });
});
