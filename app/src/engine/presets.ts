import type { StatKey } from "../bungie/config";
import { ARMOR_SLOTS } from "../bungie/config";
import type { Goal } from "./loops";
import type { StatTargets, Weapon } from "./builds";
import { bestArtifact, fitArtifact } from "./artifact";
import { subMarker, weaponParts } from "./builds";
import { evaluate, fragmentSlots, type BuildSpec, type Ctx, type Settings } from "./evaluate";
import { byName, type Subclass } from "../knowledge/hunter";

// Claude's builds: ready-made loadouts written by name, then matched to each player's own gear. Every slot lists
// what to look for in order; the first one you own wins, and anything you don't own is reported so you know what to farm.

export interface PresetWeapon { names: string[]; perks?: string[] } // perks: prefer the copy that can roll these
export interface Preset {
  id: string;
  name: string;
  goal: Goal;
  blurb: string;
  subclass: Subclass;
  super: string; grenade: string; melee: string; classAbility: string;
  aspects: string[]; fragments: string[]; // fragments in priority order; trimmed to the slots your aspects open
  exotic: string;
  spirits?: string[][]; // exotic class item: spirit pairs in order of preference
  prefer?: StatKey[]; // among copies of the exotic, the one with the most of these stats
  weapons: [PresetWeapon, PresetWeapon, PresetWeapon]; // kinetic, energy, power
  artifact?: string; // "" or missing = Steeped picks the best of all seven
  artifactLock?: string[]; // perks that must be in
  targets: StatTargets;
  sources: string;
}

export const PRESETS: Preset[] = [
  {
    id: "prism-boss", name: "Prism Boss", goal: "bossDps",
    blurb: "Golden Gun burst with Celestial Nighthawk and Still Hunt. Swap to it for damage phases.",
    subclass: "Prismatic Hunter", super: "Golden Gun: Marksman", grenade: "Grapple", melee: "Combination Blow", classAbility: "Gambler's Dodge",
    aspects: ["Winter's Shroud", "Stylish Executioner"],
    fragments: ["Facet of Protection", "Facet of Courage", "Facet of Dawn", "Facet of Purpose", "Facet of Hope"],
    exotic: "Celestial Nighthawk", prefer: ["super", "weapons"],
    weapons: [{ names: ["Conspiracy Honed", "Mint Retrograde"] }, { names: ["Still Hunt"] }, { names: ["Hezen Vengeance", "The Hothead", "Cynosure"] }],
    artifact: "Hunter's Journal", artifactLock: ["Sniper's Meditation", "Incendiary Rifle Rounds"],
    targets: { super: 100, weapons: 100 },
    sources: "Aegis Endgame Analysis (Prismatic Hunter S tier; Nighthawk, Hezen, Conspiracy Honed on the Shopping List); Aegis Boss Damage (Still Hunt with Sniper's Meditation and Incendiary Rifle Rounds)",
  },
  {
    id: "prism-clear", name: "Prism Clear", goal: "whole",
    blurb: "Combination Blow and Gambler's Dodge with a Relativism cloak. Your room-clearing loadout.",
    subclass: "Prismatic Hunter", super: "Silence and Squall", grenade: "Grapple", melee: "Combination Blow", classAbility: "Gambler's Dodge",
    aspects: ["Winter's Shroud", "Stylish Executioner"],
    fragments: ["Facet of Protection", "Facet of Courage", "Facet of Dawn", "Facet of Purpose", "Facet of Hope"],
    exotic: "Relativism", spirits: [["Spirit of Inmost Light", "Spirit of the Cyrtarachne"], ["Spirit of the Assassin", "Spirit of the Liar"], ["Spirit of Caliban", "Spirit of the Liar"]],
    prefer: ["melee", "class"],
    weapons: [{ names: ["Mint Retrograde"] }, { names: ["Choir of One", "Lotus-Eater"] }, { names: ["The Hothead", "Cynosure"] }],
    targets: { melee: 100, class: 100, health: 70 },
    sources: "Aegis Endgame Analysis (Prismatic Hunter S tier; Relativism and Choir of One on the Shopping List); LFCarry Prismatic guide (Nov 2026) for the Relativism pairs",
  },
  {
    id: "fealty-master", name: "Fealty Master Class", goal: "whole",
    blurb: "Mask of Fealty Stasis loop with a special grenade launcher that weakens bosses and reloads your rockets.",
    subclass: "Revenant", super: "Silence and Squall", grenade: "Glacier Grenade", melee: "Withering Blade", classAbility: "Gambler's Dodge",
    aspects: ["Shatterdive", "Grim Harvest"],
    fragments: ["Whisper of Chains", "Whisper of Impetus", "Whisper of Conduction", "Whisper of Shards", "Whisper of Rime"],
    exotic: "Mask of Fealty", prefer: ["melee", "grenade"],
    weapons: [{ names: ["Monte Carlo"] }, { names: ["VS Velocity Baton", "Salvager's Salvo"], perks: ["Repulsor Brace", "Chain Reaction"] }, { names: ["The Hothead", "Cynosure"] }],
    artifact: "Slayer Baron Apothecary Satchel", artifactLock: ["Weakened Clear"],
    targets: { melee: 100, grenade: 100, super: 100, weapons: 100 },
    sources: "Steeped (best on all three goals of the builds tested on Tyler's gear, Dec 5 2026); games.gg Monument of Triumph Stasis Hunter guide (Satchel with grenade launchers)",
  },
];

export interface Resolved { spec: BuildSpec; using: string[]; missing: string[] }

const plugNames = (ctx: Ctx, plugs: number[]) => plugs.map(h => ctx.defOf(h)?.name).filter((n): n is string => !!n);
const canRoll = (w: Weapon, perk: string) => w.cols.some(c => c.options.some(o => o.name === perk));

// Match a preset to this character's gear. Weapons and the exotic are pinned to exact copies, and the armor
// Steeped solves is locked piece by piece, so the Builder and Equip use exactly what this returns.
export function resolvePreset(p: Preset, ctx: Ctx, settings: Settings): Resolved {
  const using: string[] = [], missing: string[] = [];
  const minPower = ctx.light - 15;

  // Weapons: the first name you own, best copy first (rolls the wanted perks, then tier, then Power).
  const weapons = p.weapons.map((pw, slotI) => {
    const slot = (["kinetic", "energy", "power"] as const)[slotI];
    for (const [i, n] of pw.names.entries()) {
      const copies = ctx.weapons.filter(w => w.item.name === n && w.item.slot === slot);
      if (!copies.length) continue;
      const fit = (w: Weapon) => (pw.perks ?? []).filter(x => canRoll(w, x)).length;
      const w = copies.sort((a, b) => fit(b) - fit(a) || b.tier - a.tier || b.item.power - a.item.power)[0];
      if (i > 0) missing.push(`${pw.names.slice(0, i).join(" or ")} (using ${n} for now)`);
      if (w.item.power < minPower) using.push(`${n} is Power ${w.item.power}: infuse it so it doesn't pull your Power down`);
      return w.item.id;
    }
    missing.push(pw.names.join(" or "));
    return "";
  });

  // Exotic armor: the copy with the wanted spirits (exotic class items), then the most of the preferred stats.
  const locks: BuildSpec["armorLocks"] = {};
  let copies = ctx.pieces.filter(x => x.exotic && x.item.name === p.exotic && x.item.cls === ctx.cls);
  if (p.spirits && copies.length) {
    const rank = (names: string[]) => { const i = p.spirits!.findIndex(pair => pair.every(sp => names.includes(sp))); return i < 0 ? 99 : i; };
    const ranked = copies.map(x => ({ x, r: rank(plugNames(ctx, x.item.plugs)) })).sort((a, b) => a.r - b.r);
    if (ranked[0].r === 99) missing.push(`${p.exotic} with ${p.spirits.map(s => s.join(" + ")).join(", or ")}`);
    else {
      if (ranked[0].r > 0) missing.push(`${p.exotic} with ${p.spirits.slice(0, ranked[0].r).map(s => s.join(" + ")).join(", or ")} (using ${p.spirits[ranked[0].r].join(" + ")} for now)`);
      copies = ranked.filter(y => y.r === ranked[0].r).map(y => y.x);
    }
  }
  if (!copies.length) missing.push(p.exotic);
  else {
    const score = (x: (typeof copies)[number]) => (x.item.power >= minPower ? 1000 : 0) + (p.prefer ?? []).reduce((t, k) => t + (x.base[k] ?? 0), 0);
    const pick = copies.sort((a, b) => score(b) - score(a) || b.item.power - a.item.power)[0];
    locks[pick.slot] = pick.item.id;
    if (pick.item.power < minPower) using.push(`${p.exotic} is Power ${pick.item.power}: infuse it so it doesn't pull your Power down`);
  }

  const spec: BuildSpec = {
    goal: p.goal, subclass: p.subclass, super: p.super, grenade: p.grenade, melee: p.melee, classAbility: p.classAbility,
    aspects: p.aspects, fragments: p.fragments.slice(0, fragmentSlots(p.aspects, p.subclass)),
    exotic: p.exotic, weapons, armorLocks: locks, targets: p.targets, minPower,
  };
  for (const n of [p.super, p.grenade, p.melee, p.classAbility, ...p.aspects, ...spec.fragments]) if (!byName.has(n)) missing.push(`${n} (Steeped doesn't know it yet)`);

  // Artifact: the named one with its must-have perks, the rest picked for this build. No name: best of all seven.
  const ws = weapons.map(id => ctx.weapons.find(w => w.item.id === id)).filter((w): w is Weapon => !!w);
  const core = [p.super, p.grenade, p.melee, p.classAbility, ...p.aspects, ...spec.fragments, p.exotic].map(n => byName.get(n)).filter((x): x is NonNullable<typeof x> => !!x);
  const base = [...core.map(x => ({ k: x })), subMarker(p.subclass), ...weaponParts(ws)];
  const art = p.artifact ? ctx.artifacts.find(a => a.name === p.artifact) : undefined;
  const fit = art ? fitArtifact(base, p.goal, art, p.artifactLock ?? []) : bestArtifact(base, p.goal, ctx.artifacts);
  if (p.artifact && !art) missing.push(p.artifact);
  if (fit) { spec.artifact = fit.artifact.name; spec.artifactPerks = fit.perks.map(x => x.perk.name); }

  // Solve the armor once, then lock every piece so the Builder and Equip can't drift from it.
  const v = evaluate(spec, ctx, settings);
  for (const sl of ARMOR_SLOTS) { const it = v.armor?.pieces[sl]?.item; if (it) locks[sl] = it.id; }
  return { spec: { ...spec, armorLocks: locks }, using, missing };
}
