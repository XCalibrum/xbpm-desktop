import { describe, expect, it } from "vitest";
import { sameName, titleOnly, type ElementInfo } from "../control/page";

const row = (name: string): ElementInfo => ({ role: "row", name, near: "", state: "" });

describe("a conversation in a list", () => {
  it("is called by its name, without the time beside it", () => {
    expect(["Ola Nowak 19:20", "Ola Nowak wczoraj", "Ola Nowak 12.01.2027", "Ola Nowak"].map(titleOnly)).toEqual(Array(4).fill("Ola Nowak"));
  });

  it("is found by the name, whenever it was written to last", () => {
    const list = [row("Jan 08:15"), row("Ola Nowak 19:20"), row("Ola Nowak 19:20 do zobaczenia")];
    expect(sameName(list, "„Ola Nowak”", "click")).toEqual([1]);
    expect(sameName(list, "„Ola Nowak”", "type")).toEqual([]);
  });
});
