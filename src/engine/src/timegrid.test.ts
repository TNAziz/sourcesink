import { emptyModel, type Model, type RunSpec } from "@sourcesink/model";
import { describe, expect, it } from "vitest";

import { parse, replaceName } from "./expr.js";
import { simulate } from "./simulate.js";

/** One stock `S` filled by `inflow`. */
function filling(inflow: string, run: Partial<RunSpec>, initial = "0"): Model {
  const m = emptyModel("m");
  m.run = { ...m.run, start: 0, ...run };
  m.stocks.push({ kind: "stock", id: "S", name: "S", equation: initial, inflows: ["f"], outflows: [] });
  m.flows.push({ kind: "flow", id: "f", name: "f", equation: inflow });
  return m;
}
const end = (m: Model, name = "S") => simulate(m).series[name].at(-1)!;

describe("time steps and save times", () => {
  // Save intervals that are, and are not, whole multiples of DT.
  const settings: Array<[number, number]> = [[0.1, 0.1], [0.1, 1], [0.3, 1], [0.25, 0.1], [1, 0.25]];

  it.each(settings)("a pulse delivers its whole volume (DT %d, save every %d)", (dt, saveEvery) => {
    expect(end(filling("PULSE(1, 0.95)", { dt, saveEvery, stop: 4 }))).toBeCloseTo(1, 9);
  });

  it.each(settings)("the save interval does not change a smooth (DT %d, save every %d)", (dt, saveEvery) => {
    const at = (every: number) => end(filling("SMTH1(1, 2, 0)", { dt, saveEvery: every, stop: 3 }));
    expect(at(saveEvery)).toBeCloseTo(at(dt), 9);
  });

  it("a conveyor empties on schedule whatever the save interval", () => {
    const m = emptyModel("belt");
    m.run = { ...m.run, start: 0, stop: 1, dt: 0.25, saveEvery: 0.1 };
    m.stocks.push({ kind: "stock", id: "B", name: "B", equation: "10", inflows: [], outflows: ["out"], conveyor: { transitTime: "2" } });
    m.flows.push({ kind: "flow", id: "out", name: "out", equation: "" });
    expect(end(m, "B")).toBeCloseTo(5, 9);
  });

  it.each([0.1, 0.05, 0.2])("STEP and TIME comparisons switch in the step they name (DT %d)", (dt) => {
    for (const eq of ["STEP(1, 0.8)", "IF TIME >= 0.8 THEN 1 ELSE 0"]) {
      expect(end(filling(eq, { dt, saveEvery: 1, stop: 1 }))).toBeCloseTo(0.2, 9);
    }
  });

  it("keeps Runge-Kutta accuracy at a stop time between steps", () => {
    const m = filling("0 - S", { dt: 0.25, saveEvery: 0.1, stop: 1.1, integration: "rk4" }, "1");
    const r = simulate(m);
    r.time.forEach((t, i) => expect(r.series.S[i]).toBeCloseTo(Math.exp(-t), 4));
  });
});

describe("adaptive method on models that break down", () => {
  const run = { dt: 0.25, saveEvery: 1, stop: 2, integration: "rk45" as const };

  it("finishes when a value is invalid, like RK4", () => {
    expect(simulate(filling("SQRT(0 - S)", run, "1")).series.S).toEqual([1, NaN, NaN]);
  });

  it("finishes when growth is unbounded", () => {
    expect(Number.isFinite(end(filling("S * S", run, "1")))).toBe(false);
  });

  it("stops with advice instead of running for ever", () => {
    expect(() => simulate(filling("0 - 1000000 * (S - SIN(TIME))", run, "1"))).toThrow(/RK45.*smaller DT/);
  });
});

describe("names in equations", () => {
  it("accepts a word that starts with a digit after a space", () => {
    expect(parse("Tank 1 * 2")).toMatchObject({ left: { type: "ident", name: "Tank 1" } });
  });

  it("replaces whole names only", () => {
    const step = (n: string) => n.toUpperCase() === "STEP";
    expect(replaceName("IF a > rate THEN rate ELSE birth rate", "rate", "r2")).toBe("IF a > r2 THEN r2 ELSE birth rate");
    expect(replaceName('birth_rate + "Birth Rate" * birth rate', "birth rate", "b")).toBe("b + b * b");
    expect(replaceName("STEP(1, 2) + step", "step", "s", step)).toBe("STEP(1, 2) + s");
    expect(replaceName("x[north] * north", "north", "n")).toBe("x[north] * n");
  });
});
