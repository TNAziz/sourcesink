import { readFileSync } from "node:fs";

import { simulate } from "@sourcesink/engine";
import { validate } from "@sourcesink/model";
import { describe, expect, it } from "vitest";

import { PRODUCT_VERSION, readXmile, readXmileDocument, writeXmile } from "./index.js";

const SPECS = "<start>0</start><stop>4</stop><dt>1</dt><saveper>1</saveper>";
const doc = (vars: string, specs = SPECS, extra = "") =>
  `<?xml version="1.0"?><xmile version="1.0" xmlns="http://docs.oasis-open.org/xmile/ns/XMILE/v1.0"><header><name>t</name></header><sim_specs>${specs}</sim_specs>${extra}<model><variables>${vars}</variables></model></xmile>`;
const run = (xml: string) => {
  const model = readXmile(xml);
  expect(validate(model)).toEqual([]);
  const { series } = simulate(model);
  // Saving and reopening must not change the results.
  expect(simulate(readXmile(writeXmile(model))).series).toEqual(series);
  return series;
};

describe("standard XMILE written by other tools", () => {
  it("applies a graph written inside a variable", () => {
    const gf = '<gf><xscale min="0" max="4"/><yscale min="0" max="40"/><ypts>0,10,20,30,40</ypts></gf>';
    expect(run(doc(`<aux name="y"><eqn>TIME</eqn>${gf}</aux>`)).y).toEqual([0, 10, 20, 30, 40]);
    expect(run(doc(`<flow name="in rate"><eqn>TIME</eqn>${gf}</flow>`))["in rate"]).toEqual([0, 10, 20, 30, 40]);
  });

  it("reads x points, separators and graph types", () => {
    const y = (type: string) =>
      run(doc(`<aux name="y"><eqn>TIME</eqn><gf type="${type}"><xpts sep=";">0;2</xpts><ypts sep=";">0;10</ypts></gf></aux>`)).y;
    expect(y("continuous")).toEqual([0, 5, 10, 10, 10]);
    expect(y("extrapolate")).toEqual([0, 5, 10, 15, 20]);
    expect(y("discrete")).toEqual([0, 0, 10, 10, 10]);
  });

  it("reads a graph with no equation as a lookup, and per-element graphs", () => {
    const gf = '<gf><xscale min="0" max="4"/><ypts>0,8</ypts></gf>';
    expect(run(doc(`<aux name="curve">${gf}</aux><aux name="y"><eqn>curve(TIME)</eqn></aux>`)).y).toEqual([0, 2, 4, 6, 8]);
    const xml = doc(
      `<aux name="y"><dimensions><dim name="R"/></dimensions><element subscript="A"><eqn>TIME</eqn>${gf}</element><element subscript="B"><eqn>1</eqn></element></aux>`,
      SPECS,
      '<dimensions><dim name="R"><elem name="A"/><elem name="B"/></dim></dimensions>',
    );
    expect(run(xml)).toMatchObject({ "y[A]": [0, 2, 4, 6, 8], "y[B]": [1, 1, 1, 1, 1] });
  });

  it("keeps stocks and flows non-negative", () => {
    const tank = (inner: string) => `<stock name="S"><eqn>5</eqn><outflow>o</outflow>${inner}</stock><flow name="o"><eqn>3</eqn></flow>`;
    expect(run(doc(tank("<non_negative/>"))).S).toEqual([5, 2, 0, 0, 0]);
    expect(run(doc(tank(""))).S.at(-1)).toBe(-7);
    const behavior = "<behavior><stock><non_negative/></stock></behavior>";
    expect(run(doc(tank(""), SPECS, behavior)).S.at(-1)).toBe(0);
    expect(run(doc(tank("<non_negative>false</non_negative>"), SPECS, behavior)).S.at(-1)).toBe(-7);
  });

  it("reads a reciprocal DT", () => {
    expect(readXmile(doc("", '<start>0</start><stop>4</stop><dt reciprocal="true">4</dt>')).run.dt).toBe(0.25);
  });

  it("matches names written with line breaks, underscores or other case", () => {
    const xml = doc('<stock name="Water\\nVolume"><eqn>0</eqn><inflow>inflow_rate</inflow></stock><flow name="Inflow\\nRate"><eqn>2</eqn></flow>');
    expect(readXmile(xml).stocks[0].inflows).toEqual(["Inflow Rate"]);
    expect(run(xml)["Water Volume"]).toEqual([0, 2, 4, 6, 8]);
  });
});

describe("files that cannot be opened whole", () => {
  it("refuses files that are not XMILE", () => {
    expect(() => readXmile("<html><body>hi</body></html>")).toThrow(/not an XMILE model/);
  });

  it("refuses models split into modules", () => {
    const xml = doc('<aux name="a"><eqn>1</eqn></aux>');
    expect(() => readXmile(xml.replace("</model>", '</model><model name="b"/>'))).toThrow(/modules/);
    expect(() => readXmile(doc('<module name="M"/>'))).toThrow(/modules/);
  });

  it("says which files came from elsewhere and what was not read", () => {
    const other = readXmileDocument(doc('<macro_thing name="M"/><stock name="B"><eqn>1</eqn><conveyor><len>2</len><capacity>9</capacity></conveyor></stock>'));
    expect(other.foreign).toBe(true);
    expect(other.notes.join("; ")).toMatch(/macro_thing.*capacity/);
    expect(readXmileDocument(writeXmile(other.model))).toMatchObject({ foreign: false, notes: [] });
  });
});

it("writes the version of the released package", () => {
  const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string };
  expect(PRODUCT_VERSION).toBe(version);
});
