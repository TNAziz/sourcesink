import { simulate } from "@sourcesink/engine";
import { emptyModel, type Converter } from "@sourcesink/model";
import { describe, expect, it } from "vitest";

import { useEditor } from "./store";

const st = () => useEditor.getState();
const conv = (name: string, equation: string): Converter => ({ kind: "converter", id: name, name, equation });

describe("store — renaming", () => {
  it("follows the name into array elements, conveyors and scenarios", () => {
    const m = emptyModel("m");
    m.dimensions = [{ kind: "dimension", id: "R", name: "R", values: ["A", "B"] }];
    m.converters.push(conv("rate", "2"), conv("y", ""));
    m.arrayed = { y: { dimensions: ["R"], elements: { A: "rate", B: "rate * 3" } } };
    m.stocks.push({ kind: "stock", id: "belt", name: "belt", equation: "4", inflows: [], outflows: [], conveyor: { transitTime: "rate" } });
    m.scenarios = [{ id: "a", name: "A", overrides: { rate: 5 } }];
    st().loadModel(m);
    expect(st().renameElement("rate", "growth rate")).toBeNull();
    expect(simulate(st().model).series["y[B]"][0]).toBe(6);
    expect(st().model.stocks[0].conveyor).toEqual({ transitTime: "growth_rate" });
    expect(st().model.scenarios![0].overrides).toEqual({ "growth rate": 5 });
    st().deleteElements(["y", "rate"]);
    expect(st().model.arrayed).toEqual({});
    expect(st().model.scenarios![0].overrides).toEqual({});
  });

  it("treats spaces and underscores as the same name", () => {
    const m = emptyModel("m");
    m.converters.push(conv("birth rate", "1"), conv("b", "2"));
    st().loadModel(m);
    expect(st().renameElement("b", "Birth_Rate")).toMatch(/already used/);
    expect(st().renameElement("birth rate", "birth_rate")).toBeNull();
  });
});
