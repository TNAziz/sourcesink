/**
 * Internal helpers shared by the patch, gauntlet and diff modules.
 */

import type {
  Converter,
  Flow,
  GraphFunction,
  Model,
  Stock,
} from "@sourcesink/model";
import { canonicalName, lookupBuiltin, replaceName } from "@sourcesink/engine";

/** The four element kinds a patch may address by name. */
export type Patchable = Stock | Flow | Converter | GraphFunction;

/** Identifier canonical form (case-insensitive, spaces ≡ underscores). */
export { canonicalName };

/** Every element a patch can name, in a stable kind order. */
export function patchableElements(m: Model): Patchable[] {
  return [...m.stocks, ...m.flows, ...m.converters, ...m.graphFunctions];
}

export function elementByName(m: Model, name: string): Patchable | undefined {
  const key = canonicalName(name);
  return patchableElements(m).find((e) => canonicalName(e.name) === key);
}

export function stockByName(m: Model, name: string): Stock | undefined {
  const key = canonicalName(name);
  return m.stocks.find((s) => canonicalName(s.name) === key);
}

/** Model names a user may write unquoted in an equation: letters, digits,
 * underscores and single spaces, starting with a letter or underscore. */
export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_ ]*$/;

/** Validate a user-visible name. Names outside the bare identifier grammar
 * are allowed (they are quoted when written into equations), but a double
 * quote would make that impossible, so it is rejected here. */
export function normalizeNewName(name: unknown, what = "name"): string {
  if (typeof name !== "string") throw new Error(`${what} must be a string`);
  const trimmed = name.trim();
  if (!trimmed) throw new Error(`${what} must not be empty`);
  if (/[\r\n\t"]/.test(trimmed)) {
    throw new Error(`${what} '${trimmed}' contains a character that cannot appear in a model name`);
  }
  return trimmed;
}

/** How a name is written into an equation: bare when it fits the identifier
 * grammar, double-quoted otherwise. */
export function referenceToken(name: string): string {
  const keyword = /^(if|then|else|and|or|not)$/i.test(name);
  return NAME_RE.test(name) && !keyword ? name.replace(/ /g, "_") : `"${name}"`;
}

/** Pick a document-unique element id, deterministic for a given model. */
export function nextElementId(m: Model, kind: string, name: string): string {
  const taken = new Set<string>([
    ...patchableElements(m).map((e) => e.id),
    ...m.connectors.map((c) => c.id),
  ]);
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const base = `${kind}-${slug || "element"}`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const id = `${base}-${i}`;
    if (!taken.has(id)) return id;
  }
}

export function nextConnectorId(m: Model, from: string, to: string): string {
  const taken = new Set<string>([
    ...patchableElements(m).map((e) => e.id),
    ...m.connectors.map((c) => c.id),
  ]);
  const base = `${from}->${to}`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const id = `${base}-${i}`;
    if (!taken.has(id)) return id;
  }
}

/** Split a conveyor's initial-value list at top-level commas. The engine
 * treats a single value as a single initial amount and a list as one value
 * per time unit. */
export function topLevelList(source: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    else if (c === "," && depth === 0) {
      parts.push(source.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(source.slice(from));
  return parts;
}

/**
 * Flow ids whose value the engine computes (conveyor exits and queue
 * outflows). Their equations are unused, so parse/reference checks skip them.
 */
export function computedFlowIds(m: Model): Set<string> {
  const out = new Set<string>();
  for (const s of m.stocks) {
    if (s.queue) {
      for (const ref of s.outflows ?? []) {
        const f = resolveFlowRef(m, ref);
        if (f) out.add(f.id);
      }
    }
    if (s.conveyor) {
      for (const ref of s.outflows ?? []) {
        const f = resolveFlowRef(m, ref);
        if (f && !f.leak) out.add(f.id);
      }
    }
  }
  return out;
}

/** Resolve a stock wiring entry (flow id or flow name) to a flow. */
export function resolveFlowRef(m: Model, ref: string): Flow | undefined {
  const byId = m.flows.find((f) => f.id === ref);
  if (byId) return byId;
  const key = canonicalName(ref);
  return m.flows.find((f) => canonicalName(f.name) === key);
}

/** One equation-like string in a model, with where it lives. */
export interface EquationUnit {
  element: string;
  field: string;
  text: string;
}

/** Every equation the engine actually parses, including conveyor transit
 * times, oven parameters and conveyor initial-value lists. */
export function equationUnits(m: Model): EquationUnit[] {
  const units: EquationUnit[] = [];
  const computed = computedFlowIds(m);
  for (const s of m.stocks) {
    const parts = s.conveyor ? topLevelList(s.equation) : [s.equation];
    parts.forEach((text, i) => {
      units.push({ element: s.name, field: parts.length > 1 ? `equation[${i}]` : "equation", text });
    });
    if (s.conveyor) units.push({ element: s.name, field: "conveyor.transitTime", text: s.conveyor.transitTime });
    if (s.oven) {
      units.push({ element: s.name, field: "oven.capacity", text: s.oven.capacity });
      units.push({ element: s.name, field: "oven.fillTime", text: s.oven.fillTime });
    }
  }
  for (const f of m.flows) {
    if (!computed.has(f.id)) units.push({ element: f.name, field: "equation", text: f.equation });
  }
  for (const c of m.converters) units.push({ element: c.name, field: "equation", text: c.equation });
  return units;
}

/** Rewrite references to the element `from` with `to`, by whole names as the
 * equation parser reads them. An equation too broken to split into names
 * (still being typed) falls back to a text match. */
export function replaceReference(equation: string, from: string, to: string): string {
  try {
    return replaceName(equation, from, referenceToken(to), (n) => lookupBuiltin(n) !== undefined);
  } catch {
    return replaceText(equation, from, to);
  }
}

function replaceText(equation: string, from: string, to: string): string {
  const replacement = referenceToken(to);
  const forms = [from, from.replace(/ /g, "_"), from.replace(/_/g, " ")].filter(
    (form, i, all) => form && all.indexOf(form) === i,
  );
  let out = equation;
  for (const form of forms) {
    const esc = form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // A name may contain single spaces, so a boundary is a non-identifier
    // character *not* followed by a word (otherwise "Population" would match
    // inside "Population Data").
    const before = "(?<![A-Za-z0-9_] )(?<![A-Za-z0-9_])";
    const after = "(?![A-Za-z0-9_])(?! [A-Za-z0-9_])";
    const re = new RegExp(`"${esc}"|${before}${esc}${after}`, "gi");
    out = out.replace(re, () => replacement);
  }
  return out;
}

/** `name` after renaming `old` to `next`; also covers one element of an array
 * (`old[North]`). Unrelated names come back unchanged. */
function renamed(name: string, old: string, next: string): string {
  const at = name.indexOf("[");
  const base = at < 0 ? name : name.slice(0, at);
  return canonicalName(base) === canonicalName(old) ? next + (at < 0 ? "" : name.slice(at)) : name;
}

function renameKeys<T>(record: Record<string, T>, old: string, next: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [renamed(k, old, next), v]));
}

/** Rename an element (in place) and everything in the model that refers to it:
 * equations, per-element array equations, conveyor and oven settings, wiring,
 * connectors, layout, sectors and scenarios. `touched` is told about each
 * other element or connector that changed. */
export function renameElementIn(m: Model, element: Patchable, to: string, touched: (e: object) => void = () => {}): void {
  const old = element.name;
  element.name = to;
  const fix = (text: string) => replaceReference(text, old, to);

  m.arrayed = renameKeys(m.arrayed, old, to);
  for (const holder of [...m.stocks, ...m.flows, ...m.converters]) {
    let changed = false;
    const set = (before: string, write: (after: string) => void) => {
      const after = fix(before);
      if (after === before) return;
      write(after);
      changed = true;
    };
    set(holder.equation, (v) => (holder.equation = v));
    const elements = m.arrayed[holder.name]?.elements ?? {};
    for (const key of Object.keys(elements)) set(elements[key], (v) => (elements[key] = v));
    if (holder.kind === "stock") {
      const { conveyor, oven } = holder;
      if (conveyor) set(conveyor.transitTime, (v) => (conveyor.transitTime = v));
      if (oven) {
        set(oven.capacity, (v) => (oven.capacity = v));
        set(oven.fillTime, (v) => (oven.fillTime = v));
      }
      if (element.kind === "flow") {
        // Entries are normally ids, which a rename leaves alone.
        for (const side of ["inflows", "outflows"] as const) {
          const before = holder[side];
          const after = before?.map((ref) => (ref === element.id ? ref : renamed(ref, old, to)));
          if (after?.some((ref, i) => ref !== before![i])) {
            holder[side] = after;
            changed = true;
          }
        }
      }
    }
    if (changed) touched(holder);
  }

  for (const c of m.connectors) {
    const from = renamed(c.from, old, to);
    const target = renamed(c.to, old, to);
    if (from === c.from && target === c.to) continue;
    Object.assign(c, { from, to: target, name: `${from} -> ${target}` });
    touched(c);
  }
  if (m.layout) m.layout = renameKeys(m.layout, old, to);
  for (const sector of m.sectors ?? []) sector.members = sector.members.map((n) => renamed(n, old, to));
  for (const scenario of m.scenarios ?? []) {
    scenario.overrides = Object.fromEntries(
      Object.entries(renameKeys(scenario.overrides, old, to)).map(([k, v]) => [k, typeof v === "string" ? fix(v) : v]),
    );
  }
}

/** Drop what the model remembers about removed elements by name: connectors,
 * layout, array settings, sector membership and scenario overrides. */
export function forgetElements(m: Model, names: Iterable<string>): void {
  const keys = new Set([...names].map(canonicalName));
  const gone = (name: string) => keys.has(canonicalName(name.replace(/\[.*$/, "")));
  const keep = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([k]) => !gone(k)));
  m.connectors = m.connectors.filter((c) => !gone(c.from) && !gone(c.to));
  m.arrayed = keep(m.arrayed);
  if (m.layout) m.layout = keep(m.layout);
  if (m.sectors) {
    for (const sector of m.sectors) sector.members = sector.members.filter((n) => !gone(n));
    m.sectors = m.sectors.filter((sector) => sector.members.length > 0);
  }
  for (const scenario of m.scenarios ?? []) scenario.overrides = keep(scenario.overrides);
}
