// C-9 Content-Security-Policy の中身と差し込み（CspTest）
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, injectCsp, usageOrigin } from "./csp";

describe("contentSecurityPolicy", () => {
  const directives = new Map(contentSecurityPolicy().split("; ").map((d) => {
    const [name, ...rest] = d.split(" ");
    return [name, rest.join(" ")] as const;
  }));

  it("既定は配信元だけで、使わない種類は閉じる", () => {
    // Assert
    expect(directives.get("default-src")).toBe("'self'");
    expect(directives.get("object-src")).toBe("'none'");
    expect(directives.get("base-uri")).toBe("'none'");
    expect(directives.get("form-action")).toBe("'none'");
  });

  it("スクリプトは配信元と wasm だけで、インラインと eval は許さない（エスケープ漏れの保険）", () => {
    // Assert
    expect(directives.get("script-src")).toBe("'self' 'wasm-unsafe-eval'");
    expect(contentSecurityPolicy()).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(contentSecurityPolicy()).not.toContain("'unsafe-eval'");
    expect(contentSecurityPolicy()).not.toMatch(/https?:|\*/);
  });

  it("アプリが使うもの（style 属性・data: の favicon・同梱フォント・Worker・隔離の iframe）は許す", () => {
    // Assert
    expect(directives.get("style-src")).toBe("'self' 'unsafe-inline'");
    expect(directives.get("img-src")).toBe("'self' data:");
    expect(directives.get("font-src")).toBe("'self' data:"); // 小さなフォントは CSS に data: として埋め込まれる
    expect(directives.get("worker-src")).toBe("'self'");
    expect(directives.get("frame-src")).toBe("'self'");
    expect(directives.get("connect-src")).toBe("'self'");
  });

  it("meta では効かない frame-ancestors は書かない", () => {
    // Assert
    expect(directives.has("frame-ancestors")).toBe(false);
  });
});

describe("利用状況の受け口（ADR-0026）", () => {
  it("ほかの配信元の受け口は、その配信元だけを connect-src に足す（パスは足さない）", () => {
    // Act
    const policy = contentSecurityPolicy("https://telemetry.example.org/v1/events");
    // Assert
    expect(policy).toContain("connect-src 'self' https://telemetry.example.org;");
    expect(policy).not.toContain("/v1/events");
    expect(policy).toContain("default-src 'self';");
  });

  it("登録簿の索引の配信元も足し、受け口と同じ配信元なら 1 つだけにする", () => {
    // Act
    const two = contentSecurityPolicy("https://telemetry.example.org/v1/events", "https://registry.example.org/index.json");
    const same = contentSecurityPolicy("https://example.org/v1/events", "https://example.org/index.json");
    const local = contentSecurityPolicy("/__usage", "/__registry/index.json");
    // Assert
    expect(two).toContain("connect-src 'self' https://telemetry.example.org https://registry.example.org;");
    expect(same).toContain("connect-src 'self' https://example.org;");
    expect(local).toContain("connect-src 'self';");
  });

  it.each([[undefined], [""], ["/__usage"], ["http://telemetry.example.org/"], ["https://"], ["javascript:alert(1)"]])(
    "受け口が無い・同じ配信元・https でない・読めない（%s）なら、何も足さない（異常系・境界値）", (endpoint) => {
      // Act・Assert
      expect(usageOrigin(endpoint)).toBeNull();
      expect(contentSecurityPolicy(endpoint)).toBe(contentSecurityPolicy());
    });
});

describe("injectCsp", () => {
  it("charset の <meta> の直後に差し込む（文字コードの判定より後）", () => {
    // Arrange
    const html = '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>x</title>\n</head>';
    // Act
    const out = injectCsp(html, "default-src 'self'");
    // Assert
    expect(out).toBe('<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">\n<title>x</title>\n</head>');
  });

  it("charset が無ければ <head> の直後に差し込む（異常系）", () => {
    // Arrange
    const html = "<head>\n<title>x</title>\n</head>";
    // Act
    const out = injectCsp(html, "default-src 'self'");
    // Assert
    expect(out).toBe('<head>\n<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">\n<title>x</title>\n</head>');
  });

  it("既定のポリシーを 1 回だけ差し込む", () => {
    // Act
    const out = injectCsp('<head>\n<meta charset="utf-8">\n</head>');
    // Assert
    expect(out.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(out).toContain(`content="${contentSecurityPolicy()}"`);
  });
});
