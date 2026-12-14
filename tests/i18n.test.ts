import { describe, test, expect, beforeEach } from "vitest";
import { I18nManager, initI18n, en, zhTW, zhCN } from "../src/i18n";

describe("Internationalization & Dynamic Locale Detection (i18n.test.ts)", () => {
  let i18n: I18nManager;
  let mockApp: { vault: { config: { locale?: string } } };

  beforeEach(() => {
    mockApp = { vault: { config: {} } };
    i18n = initI18n(mockApp as never);
  });

  test("should detect zh-TW dynamically from the Obsidian vault locale", () => {
    mockApp.vault.config.locale = "zh-TW";
    expect(i18n.detectLocale()).toBe("zh-TW");
    expect(i18n.t("common.save")).toBe("儲存");

    mockApp.vault.config.locale = "zh-HK";
    expect(i18n.detectLocale()).toBe("zh-TW");

    mockApp.vault.config.locale = "zh-Hant";
    expect(i18n.detectLocale()).toBe("zh-TW");
  });

  test("should detect zh-CN dynamically from the Obsidian vault locale", () => {
    mockApp.vault.config.locale = "zh-CN";
    expect(i18n.detectLocale()).toBe("zh-CN");
    expect(i18n.t("common.save")).toBe("保存");
  });

  test("should fallback to en for unsupported or English locales", () => {
    mockApp.vault.config.locale = "en-US";
    expect(i18n.detectLocale()).toBe("en");
    expect(i18n.t("common.save")).toBe("Save");

    mockApp.vault.config.locale = "fr";
    expect(i18n.detectLocale()).toBe("en");
  });

  test("should replace parameters correctly in tWithParams", () => {
    mockApp.vault.config.locale = "en";
    const result = i18n.tWithParams("saveModal.overwriteNotice", { name: "MyLayout" });
    expect(result).toBe("Will overwrite existing space");
  });

  test("should define identical non-empty translation keys across en, zh-TW, and zh-CN", () => {
    const flatten = (obj: Record<string, unknown>, prefix = ""): string[] =>
      Object.entries(obj).flatMap(([k, v]) => {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object") return flatten(v as Record<string, unknown>, key);
        expect(typeof v === "string" && v.trim().length > 0, `Empty translation for ${key}`).toBe(true);
        return [key];
      });

    const enKeys = flatten(en as unknown as Record<string, unknown>).sort();
    const twKeys = flatten(zhTW as unknown as Record<string, unknown>).sort();
    const cnKeys = flatten(zhCN as unknown as Record<string, unknown>).sort();

    expect(twKeys).toEqual(enKeys);
    expect(cnKeys).toEqual(enKeys);
  });
});
