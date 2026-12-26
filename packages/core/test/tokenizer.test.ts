import { describe, expect, it } from "vitest";
import { queryStopTokens, stemKorean, tokenize } from "../src/tokenizer.js";

describe("tokenizer", () => {
  it("stems Korean particles cleanly", () => {
    expect(stemKorean("설정에서")).toBe("설정");
    expect(stemKorean("타임존을")).toBe("타임존");
    expect(stemKorean("api")).toBe("api");
  });

  it("splits mixed scripts (Latin + Korean + CJK)", () => {
    const tokens = tokenize("tauri빌드設定", "auto");
    expect(tokens).toContain("tauri");
    expect(tokens).toContain("k빌드");
    expect(tokens).toContain("b빌드");
    expect(tokens).toContain("c設定");
  });

  it("provides stopwords for en, ko, and auto modes", () => {
    expect(queryStopTokens("en").has("how")).toBe(true);
    expect(queryStopTokens("ko").has("k방법")).toBe(true);
    const auto = queryStopTokens("auto");
    expect(auto.has("how")).toBe(true);
    expect(auto.has("k방법")).toBe(true);
  });
});
