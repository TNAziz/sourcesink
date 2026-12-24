import { simulate } from "@sourcesink/engine";
import { emptyModel, validate, type Converter, type Model } from "@sourcesink/model";
import { describe, expect, it } from "vitest";

import { applyPatch } from "./index.js";

const conv = (name: string, equation: string): Converter => ({ kind: "converter", id: name, name, equation });

/** A model that refers to `wash rate` in every way a model can. */
function everywhere(): Model {
  const m = emptyModel("m");
  m.run = { ...m.run, start: 0, stop: 3, dt: 1, saveEvery: 1 };
  m.dimensions = [{ kind: "dimension", id: "R", name: "R", values: ["A", "B"] }];
  m.converters.push({ ...conv("wash rate", "2"), id: "c1" }, conv("y", ""), conv("z", "IF y[A] > wash_rate THEN Wash Rate ELSE \"wash rate\""));
  m.arrayed = { y: { dimensions: ["R"], elements: { A: "wash rate", B: "wash_rate * 3" } } };
  m.stocks.push({ kind: "stock", id: "belt", name: "belt", equation: "4", inflows: ["f"], outflows: ["out"], conveyor: { transitTime: "wash_rate" } });
  m.stocks.push({ kind: "stock", id: "kiln", name: "kiln", equation: "0", inflows: ["out"], outflows: ["done"], oven: { capacity: "wash rate * 5", fillTime: "wash rate" } });
  m.flows.push({ kind: "flow", id: "f", name: "f", equation: "wash rate" }, { kind: "flow", id: "out", name: "out", equation: "" }, { kind: "flow", id: "done", name: "done", equation: "1" });
  m.connectors.push({ kind: "connector", id: "c", name: "wash rate -> z", from: "wash rate", to: "z" });
  m.sectors = [{ id: "s", name: "Plant", members: ["wash rate", "y"] }, { id: "t", name: "Only", members: ["z"] }];
  m.scenarios = [{ id: "a", name: "A", overrides: { "wash rate": 5, z: "wash rate * 2" } }];
  m.layout = { "wash rate": { x: 1, y: 2 } };
  return m;
}

describe("renaming and removing through a patch", () => {
  it("leaves no trace of the old name and the same results", () => {
    const before = everywhere();
    const after = applyPatch(before, { ops: [{ op: "rename", name: "wash rate", to: "Tank 1" }] });
    expect(JSON.stringify(after).toLowerCase()).not.toMatch(/"wash[ _]rate"|wash[ _]rate[^"]/);
    expect(validate(after)).toEqual([]);
    const { "wash rate": old, ...rest } = simulate(before).series;
    expect(simulate(after).series).toEqual({ ...rest, "Tank 1": old });
    expect(after.scenarios![0].overrides).toEqual({ "Tank 1": 5, z: "Tank_1 * 2" });
    expect(after.layout).toEqual({ "Tank 1": { x: 1, y: 2 } });
  });

  it("does not touch built-in functions that share the name", () => {
    const m = emptyModel("m");
    m.converters.push(conv("step", "1"), conv("y", "STEP(1, 2) + step"));
    expect(applyPatch(m, { ops: [{ op: "rename", name: "step", to: "stride" }] }).converters[1].equation).toBe("STEP(1, 2) + stride");
  });

  it("removes an element from sectors, arrays and scenarios", () => {
    const after = applyPatch(everywhere(), { ops: [{ op: "remove", name: "z" }, { op: "remove", name: "y" }] });
    expect(validate(after)).toEqual([]);
    expect(after.sectors).toEqual([{ id: "s", name: "Plant", members: ["wash rate"] }]);
    expect(after.arrayed).toEqual({});
    expect(after.scenarios![0].overrides).toEqual({ "wash rate": 5 });
  });
});
