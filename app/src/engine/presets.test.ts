import { describe, expect, it } from "vitest";
import { byName } from "../knowledge/hunter";
import { fragmentSlots } from "./evaluate";
import { PRESETS } from "./presets";

describe("Claude's builds", () => {
  for (const p of PRESETS) {
    it(`${p.name}: every ability, aspect, fragment and exotic is one Steeped knows`, () => {
      for (const n of [p.super, p.grenade, p.melee, p.classAbility, ...p.aspects, ...p.fragments, p.exotic]) expect(byName.has(n), n).toBe(true);
    });
    it(`${p.name}: lists at least as many fragments as its aspects open`, () => {
      expect(p.fragments.length).toBeGreaterThanOrEqual(fragmentSlots(p.aspects, p.subclass));
    });
  }
});
