import { describe, expect, it } from "vitest";
import { testTarget } from "./control";

describe("where to test", () => {
  const hosts = ["localhost:5211", "app.example.com", "*.test.pl"];
  const programs = [{ name: "Faktury", path: "C:\\a\\Faktury.exe" }];
  const go = (goal: string, where = "") => testTarget(goal, where, hosts, programs);

  it("takes the page or the program the person named", () => {
    expect(go("x", "localhost:5211")).toEqual({ url: "http://localhost:5211" });
    expect(go("x", "app.example.com/login")).toEqual({ url: "https://app.example.com/login" });
    expect(go("x", "https://a.test.pl/b?c=1")).toEqual({ url: "https://a.test.pl/b?c=1" });
    expect(go("x", "Faktury.exe")).toEqual({ program: "Faktury" });
  });

  it("finds it in the request", () => {
    expect(go("Sprawdź http://localhost:5211/a, czy działa")).toEqual({ url: "http://localhost:5211/a" });
    expect(go("W programie Faktury dodaj fakturę")).toEqual({ program: "Faktury" });
    expect(go("Na app.example.com sprawdź logowanie")).toEqual({ url: "https://app.example.com" });
  });

  it("never goes outside the lists and does not guess", () => {
    expect(go("x", "evil.com")).toEqual({ refused: "evil.com" });
    expect(go("Otwórz https://evil.com/x i app.example.com")).toEqual({ refused: "evil.com" });
    expect(go("Sprawdź formularz")).toBeNull();
    expect(go("W programie Faktury", "Nieznany")).toBeNull();
    expect(testTarget("Sprawdź formularz", "", ["localhost:1"], [])).toEqual({ url: "http://localhost:1" });
    expect(testTarget("Sprawdź formularz", "", ["*.test.pl"], [])).toBeNull();
  });
});
