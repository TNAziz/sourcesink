import { afterEach, describe, expect, it, vi } from "vitest";

import { entity, runSpecs, stmFile } from "../../../legacy/src/stmBuilder.test-util";
import { useEditor } from "../state/store";
import { emptyModel } from "@sourcesink/model";
import { writeXmile } from "@sourcesink/xmile";
import { isLegacyFile, openModelContent, resetFileHandle, saveModelFile } from "./fileActions";

afterEach(() => resetFileHandle());

describe("opening a legacy model", () => {
  it("recognises .stm/.itm in any case", () => {
    expect(["a.stm", "B.STM", "c.itm", "d.ITM"].every(isLegacyFile)).toBe(true);
    expect(isLegacyFile("model.xmile")).toBe(false);
  });

  it("imports the bytes and names the document as a new .xmile file", async () => {
    const bytes = stmFile([
      ...runSpecs(0, 10, 0.5, "Days"),
      ...entity({ kind: "s", name: "Water", equation: "5", outflows: [1] }, true),
      ...entity({ kind: "f", name: "draining", equation: "Water*0.1" }, false),
    ]);
    await openModelContent("Reservoir.STM", bytes, "/models/Reservoir.STM");
    const s = useEditor.getState();
    expect(s.fileName).toBe("Reservoir.xmile");
    expect(s.model.stocks.map((x) => x.name)).toEqual(["Water"]);
    expect(s.model.stocks[0].outflows).toEqual(["draining"]);
    expect(s.model.run).toMatchObject({ stop: 10, dt: 0.5, timeUnits: "Days" });
  });
});

describe("saving a file opened in the desktop app", () => {
  /** Open `text` from a path, save, and report the path the save used. */
  async function savedPath(text: string): Promise<string | undefined> {
    const saveFile = vi.fn(async (req: { path?: string }) => ({ path: req.path ?? "/new.xmile", name: "x.xmile" }));
    vi.stubGlobal("window", { sourcesink: { saveFile }, dispatchEvent: () => true });
    vi.stubGlobal("CustomEvent", class {});
    try {
      useEditor.setState({ dirty: false });
      await openModelContent("x.xmile", text, "/models/x.xmile");
      expect(await saveModelFile()).toBe(true);
      return saveFile.mock.calls[0][0].path;
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("saves its own files in place, and asks for files other tools wrote", async () => {
    const own = writeXmile(emptyModel("mine"));
    expect(await savedPath(own)).toBe("/models/x.xmile");
    expect(await savedPath(own.replace(/<vendor>.*<\/product>/s, "<vendor>Other</vendor>"))).toBeUndefined();
  });
});
