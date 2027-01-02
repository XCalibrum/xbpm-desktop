// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../App";
import { installBridge, makeState, run } from "./fakeBridge";

async function openPanel(state = makeState()) {
  const fake = installBridge(state);
  render(<App view="octopus" />);
  await screen.findByRole("dialog");
  return fake;
}

describe("octopus panel", () => {
  it("shows the captured text even when it arrives before the panel", async () => {
    const fake = installBridge(makeState({ mode: "idle" }));
    render(<App view="octopus" />);
    await screen.findByRole("button", { name: /Maskotka XBPM/ });
    act(() => {
      fake.push({ mode: "panel" });
      fake.capture({ text: "Teh quick fox", fromSelection: true });
    });
    expect(
      await screen.findByDisplayValue("Teh quick fox"),
    ).toBeInTheDocument();
  });

  it("lists processes, filters them and starts one with the selection", async () => {
    const fake = await openPanel();
    act(() => fake.capture({ text: "Teh quick fox", fromSelection: true }));
    const list = await screen.findByRole("list", { name: "Procesy" });
    expect(within(list).getAllByRole("button")).toHaveLength(3);

    await userEvent.type(screen.getByRole("searchbox"), "wiedz");
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    await userEvent.clear(screen.getByRole("searchbox"));

    await userEvent.click(
      screen.getByRole("button", { name: /Popraw angielski/ }),
    );
    expect(fake.bridge.start).toHaveBeenCalledWith({
      processId: "p1",
      text: "Teh quick fox",
      values: {},
      canPaste: true,
    });
    act(() => fake.push({ runs: [run()] }));
    expect(
      await screen.findByText("Pracuję nad „Popraw angielski”"),
    ).toBeInTheDocument();

    act(() =>
      fake.push({
        runs: [run({ status: "succeeded", result: "The quick fox" })],
      }),
    );
    expect(await screen.findByText("The quick fox")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Kopiuj" }));
    expect(fake.bridge.copy).toHaveBeenCalledWith("The quick fox");
    expect(
      await screen.findByRole("button", { name: "Skopiowano" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Wklej w miejsce zaznaczenia" }),
    );
    expect(fake.bridge.pasteBack).toHaveBeenCalledWith("The quick fox");
    expect(fake.bridge.markSeen).toHaveBeenCalledWith("r1");
  });

  it("does not offer paste back when the text was typed by hand", async () => {
    const fake = await openPanel();
    act(() => fake.capture({ text: "abc", fromSelection: true }));
    const box = await screen.findByDisplayValue("abc");
    await userEvent.type(box, "d");
    await userEvent.click(
      await screen.findByRole("button", { name: /Popraw angielski/ }),
    );
    expect(fake.bridge.start).toHaveBeenCalledWith(
      expect.objectContaining({ text: "abcd", canPaste: false }),
    );
  });

  it("does not offer paste back when the selection is read only", async () => {
    const fake = await openPanel();
    act(() =>
      fake.capture({ text: "abc", fromSelection: true, editable: "no" }),
    );
    expect(await screen.findByText(/tylko do odczytu/)).toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole("button", { name: /Popraw angielski/ }),
    );
    expect(fake.bridge.start).toHaveBeenCalledWith(
      expect.objectContaining({ text: "abc", canPaste: false }),
    );
  });

  it("offers paste back in an editable field and when the app does not tell", async () => {
    const fake = await openPanel();
    act(() =>
      fake.capture({ text: "abc", fromSelection: true, editable: "yes" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /Popraw angielski/ }),
    );
    expect(fake.bridge.start).toHaveBeenCalledWith(
      expect.objectContaining({ canPaste: true }),
    );
  });

  it("shows the recently used processes as icon tiles with the name on hover", async () => {
    const fake = await openPanel();
    act(() =>
      fake.push({
        settings: { ...makeState().settings, recent: ["p2", "p1", "gone"] },
      }),
    );
    const group = await screen.findByRole("group", {
      name: "Ostatnie procesy",
    });
    const tiles = within(group).getAllByRole("button");
    expect(tiles.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Odpowiedz z wiedzy",
      "Popraw angielski",
    ]);
    expect(tiles[0]).toHaveAttribute(
      "title",
      "Odpowiedz z wiedzy: Szuka w bazie wiedzy",
    );
    // not listed a second time below, until a search hides the tiles
    const list = screen.getByRole("list", { name: "Procesy" });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    await userEvent.type(screen.getByRole("searchbox"), "angiel");
    expect(within(list).getByRole("button", { name: /Popraw angielski/ })).toBeInTheDocument();
  });

  it("opens the history, finds an entry, shows it and removes it", async () => {
    const fake = await openPanel();
    fake.bridge.history.mockResolvedValue([
      {
        id: "h1",
        processId: "p1",
        name: "Popraw angielski",
        status: "succeeded",
        input: "Teh fox",
        result: "The fox",
        error: null,
        url: "https://xbpm.example.com/runs/h1",
        startedAt: 1_700_000_000_000,
      },
      {
        id: "h2",
        processId: "p2",
        name: "Odpowiedz z wiedzy",
        status: "interrupted",
        input: "",
        result: "",
        error: null,
        url: "",
        startedAt: 1_700_000_100_000,
      },
    ]);
    fake.bridge.runKnowledge.mockResolvedValue({
      documents: [{ title: "Zasady", source: "Poradnik", url: "https://xbpm.example.com/config/knowledge/k1/documents/d1" }],
      relations: [
        { kind: "process_run", title: "Popraw", source: "Poradnik", note: "", url: "https://xbpm.example.com/runs/h1" },
        { kind: "issue", title: "DEMO-7", source: "Poradnik", note: "", url: null },
      ],
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Historia" }),
    );
    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    await userEvent.type(
      screen.getByRole("searchbox", { name: "Szukaj w historii" }),
      "fox",
    );
    expect(
      within(screen.getByRole("list")).getAllByRole("button"),
    ).toHaveLength(1);
    await userEvent.click(within(screen.getByRole("list")).getByRole("button"));
    expect(screen.getByText("Teh fox")).toBeInTheDocument();
    const knowledge = await screen.findByRole("list", { name: "Wiedza" });
    expect(within(knowledge).getByRole("link", { name: "Zasady" })).toHaveAttribute("href", "https://xbpm.example.com/config/knowledge/k1/documents/d1");
    expect(within(knowledge).getByText("Przypięte do: Poradnik")).toBeInTheDocument();
    expect(within(knowledge).getByText("DEMO-7")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Kopiuj" }));
    expect(fake.bridge.copy).toHaveBeenCalledWith("The fox");
    await userEvent.click(
      screen.getByRole("button", { name: "Usuń z historii" }),
    );
    expect(fake.bridge.historyRemove).toHaveBeenCalledWith("h1");
  });

  it("asks for the text when the process needs it", async () => {
    const fake = await openPanel();
    await userEvent.click(
      await screen.findByRole("button", { name: /Popraw angielski/ }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Uzupełnij pole „Tekst”.",
    );
    expect(fake.bridge.start).not.toHaveBeenCalled();
  });

  it("asks for missing required fields in a small form", async () => {
    const fake = await openPanel();
    await userEvent.click(
      await screen.findByRole("button", { name: /Zgłoś do działu/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Uruchom" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Uzupełnij pole „Dział”.",
    );
    await userEvent.selectOptions(screen.getByLabelText(/Dział/), "hr");
    await userEvent.click(screen.getByLabelText("Pilne"));
    await userEvent.click(screen.getByRole("button", { name: "Uruchom" }));
    expect(fake.bridge.start).toHaveBeenCalledWith(
      expect.objectContaining({
        processId: "p3",
        values: { team: "hr", urgent: true },
      }),
    );
  });

  it("runs a background process and stays open", async () => {
    const fake = await openPanel();
    fake.bridge.start.mockResolvedValueOnce({
      ok: true,
      value: run({ id: "r2", showResult: false }),
    });
    await userEvent.click(
      await screen.findByRole("button", { name: /Odpowiedz z wiedzy/ }),
    );
    expect(
      await screen.findByText("Działa w tle. Dam znać, gdy skończy."),
    ).toBeInTheDocument();
    // back to the list of processes, the panel is not closed
    expect(
      await screen.findByRole("button", { name: /Odpowiedz z wiedzy/ }, { timeout: 2500 }),
    ).toBeInTheDocument();
    expect(fake.bridge.closePanel).not.toHaveBeenCalled();
  });

  it("shows server errors and lets the person retry", async () => {
    const fake = installBridge(makeState());
    fake.bridge.listProcesses.mockResolvedValueOnce({
      ok: false,
      error: { code: "disabled" },
    });
    render(<App view="octopus" />);
    expect(
      await screen.findByText(/API zewnętrzne jest wyłączone/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Spróbuj ponownie" }),
    );
    expect(
      await screen.findByRole("button", { name: /Popraw angielski/ }),
    ).toBeInTheDocument();
  });

  it("asks to sign in first", async () => {
    const fake = await openPanel(makeState({ account: null }));
    await userEvent.click(
      screen.getByRole("button", { name: "Otwórz ustawienia" }),
    );
    expect(fake.bridge.openSettings).toHaveBeenCalled();
    expect(fake.bridge.listProcesses).not.toHaveBeenCalled();
  });

  it("signed out offers only the sign in, without history or settings in the browser", async () => {
    const fake = installBridge(makeState({ account: null }));
    (window.xbpm as { platform: string }).platform = "web";
    render(<App view="octopus" />);
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Historia" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ustawienia" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Zaloguj" }));
    expect(fake.bridge.signIn).toHaveBeenCalled();
    expect(fake.bridge.listProcesses).not.toHaveBeenCalled();
  });

  it("opens a finished run from a notification and from recent results", async () => {
    const done = run({
      status: "failed",
      error: "Brak dostępu",
      seen: false,
      canPaste: false,
    });
    const fake = await openPanel(makeState({ runs: [done] }));
    const recent = await screen.findByRole("region", {
      name: "Ostatnie wyniki",
    });
    await userEvent.click(
      within(recent).getByRole("button", { name: /Popraw angielski/ }),
    );
    expect(
      await screen.findByText("Nie udało się: Brak dostępu"),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Otwórz w XBPM" }),
    );
    expect(fake.bridge.openRun).toHaveBeenCalledWith("r1");
    act(() => fake.showRun("r1"));
    expect(
      await screen.findByRole("heading", { name: "Popraw angielski" }),
    ).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    const fake = await openPanel();
    await userEvent.keyboard("{Escape}");
    expect(fake.bridge.closePanel).toHaveBeenCalled();
  });
});

describe("idle octopus", () => {
  it("opens on click, drags without opening and shows a badge", async () => {
    const fake = installBridge(
      makeState({
        mode: "idle",
        runs: [run({ status: "succeeded", seen: false })],
      }),
    );
    render(<App view="octopus" />);
    const octo = await screen.findByRole("button", { name: /Nowe wyniki: 1/ });
    expect(screen.getByTestId("badge")).toHaveTextContent("1");

    await userEvent.click(octo);
    expect(fake.bridge.openPanel).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(octo, { button: 0, screenX: 10, screenY: 10 });
    fireEvent.pointerMove(octo, { screenX: 12, screenY: 11 }); // under the threshold: still a click
    expect(fake.bridge.dragStart).not.toHaveBeenCalled();
    fireEvent.pointerMove(octo, { screenX: 40, screenY: 25 });
    fireEvent.pointerUp(octo, { screenX: 40, screenY: 25 });
    expect(fake.bridge.dragStart).toHaveBeenCalled();
    expect(fake.bridge.drag).toHaveBeenLastCalledWith(30, 15);
    expect(fake.bridge.dragEnd).toHaveBeenCalled();
    expect(fake.bridge.openPanel).toHaveBeenCalledTimes(1);
  });
});

/** Opens one tab of the settings window. */
const openTab = async (name: string) =>
  userEvent.click(await screen.findByRole("tab", { name }));

describe("settings window", () => {
  it("signs in and shows the error in words", async () => {
    const fake = installBridge(
      makeState({
        account: null,
        settings: { ...makeState().settings, server: "" },
      }),
    );
    fake.bridge.signIn.mockResolvedValueOnce({
      ok: false,
      error: { code: "server" },
    });
    render(<App view="settings" />);
    expect(
      await screen.findByText("Witaj! Połącz maskotkę z XBPM."),
    ).toBeInTheDocument();
    const box = await screen.findByLabelText("Adres XBPM");
    await userEvent.type(box, "http://xbpm.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Zaloguj" }));
    expect(fake.bridge.signIn).toHaveBeenCalledWith("http://xbpm.example.com");
    expect(screen.getByRole("alert")).toHaveTextContent("https://");

    act(() => fake.push({ signingIn: true }));
    expect(
      await screen.findByText("Dokończ logowanie w przeglądarce."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(fake.bridge.cancelSignIn).toHaveBeenCalled();
  });

  it("offers only the account while signed out", async () => {
    installBridge(makeState({ account: null }));
    render(<App view="settings" />);
    expect(
      await screen.findByRole("tab", { name: "Konto" }),
    ).toBeInTheDocument();
    for (const name of ["Wywołanie", "Aplikacja", "Aktualizacje"])
      expect(screen.queryByRole("tab", { name })).toBeNull();
  });

  it("turns task notifications off and asks to sign in again without the consent", async () => {
    const fake = installBridge(
      makeState({ tasks: { status: "consent", count: 0, stamp: "" } }),
    );
    render(<App view="settings" />);
    const box = await screen.findByLabelText(
      "Powiadamiaj o nowych zadaniach w XBPM",
    );
    expect(box).toBeChecked();
    expect(
      screen.getByText(/To logowanie nie obejmuje zadań/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Zaloguj ponownie" }),
    );
    expect(fake.bridge.signIn).toHaveBeenCalledWith("https://xbpm.example.com");
    await userEvent.click(box);
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({
      taskNotify: false,
    });
  });

  it("records a new shortcut with the old one paused", async () => {
    const fake = installBridge(makeState());
    render(<App view="settings" />);
    await openTab("Wywołanie");
    expect(await screen.findByText("Ctrl + Alt + Space")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Zmień" }));
    expect(fake.bridge.pauseShortcut).toHaveBeenCalledWith(true);
    await userEvent.keyboard("{Control>}{Shift>}k{/Shift}{/Control}");
    expect(fake.bridge.setShortcut).toHaveBeenCalledWith("Control+Shift+K");
  });

  it("saves options right away and signs out", async () => {
    const fake = installBridge(makeState());
    render(<App view="settings" />);
    expect(
      await screen.findByText(/Zalogowano jako Anna Nowak/),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "kliknij małą maskotkę przy kursorze albo naciśnij Ctrl + Alt + Space",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Wypróbuj teraz" }),
    );
    expect(fake.bridge.tryPanel).toHaveBeenCalled();
    expect(fake.bridge.openPanel).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Wyloguj" }));
    expect(fake.bridge.signOut).toHaveBeenCalled();
    await openTab("Aplikacja");
    await userEvent.click(
      screen.getByLabelText("Uruchamiaj przy starcie systemu"),
    );
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ autostart: true });
    await userEvent.selectOptions(
      screen.getByLabelText("Ile ostatnich uruchomień pamiętać"),
      "200",
    );
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({
      historyLimit: 200,
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Wyczyść historię" }),
    );
    expect(fake.bridge.historyClear).toHaveBeenCalled();
    await userEvent.selectOptions(screen.getByLabelText("Język"), "en");
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ lang: "en" });
    await userEvent.selectOptions(screen.getByLabelText("Język"), "auto");
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ langAuto: true });
  });

  it("chooses how to call the octopus and resumes a pause", async () => {
    const state = makeState();
    const fake = installBridge({
      ...state,
      settings: { ...state.settings, paused: true },
    });
    render(<App view="settings" />);
    await openTab("Wywołanie");
    expect(await screen.findByLabelText(/Po zaznaczeniu/)).toBeChecked();
    expect(screen.getByText(/wstrzymane/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Wznów" }));
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ paused: false });
    await userEvent.click(screen.getByLabelText(/Ctrl \+ prawy przycisk/));
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({
      trigger: "ctrlRight",
    });
    act(() =>
      fake.push({ settings: { ...state.settings, trigger: "shortcut" } }),
    );
    expect(screen.queryByText("Wykluczone aplikacje")).not.toBeInTheDocument();
    act(() => fake.push({ settings: state.settings, mouseUnavailable: true }));
    expect(screen.getByText(/Śledzenie myszy nie działa/)).toBeInTheDocument();
  });

  it("adds and removes excluded apps", async () => {
    const fake = installBridge(makeState());
    render(<App view="settings" />);
    await openTab("Wywołanie");
    const input = await screen.findByLabelText("Nazwa programu");
    await userEvent.type(input, "C:\\Tools\\Signal.EXE");
    await userEvent.click(screen.getByRole("button", { name: "Dodaj" }));
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({
      excluded: ["keepass.exe", "signal.exe"],
    });
    await userEvent.type(input, "...");
    await userEvent.click(screen.getByRole("button", { name: "Dodaj" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/nazwę pliku programu/);
    await userEvent.click(
      screen.getByRole("button", { name: "Usuń keepass.exe" }),
    );
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ excluded: [] });
  });
});

describe("updates", () => {
  it("shows the version and installs a downloaded one on request", async () => {
    const fake = installBridge(makeState());
    render(<App view="settings" />);
    expect(await screen.findByText("Wersja 0.1.0")).toBeInTheDocument();
    await openTab("Aktualizacje");
    expect(screen.getByText("Twoja wersja: 0.1.0")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Zainstaluj teraz" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Aktualizuj" }));
    expect(fake.bridge.checkUpdate).toHaveBeenCalled();
    expect(
      await screen.findByText("Masz najnowszą wersję."),
    ).toBeInTheDocument();
    act(() => fake.push({ update: "0.2.0" }));
    expect(screen.getByText(/Pobrano wersję 0.2.0/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Zainstaluj teraz" }),
    );
    expect(fake.bridge.installUpdate).toHaveBeenCalled();
  });
});

describe("small octopus next to a selection", () => {
  it("opens the panel on click", async () => {
    const fake = installBridge(makeState({ mode: "idle" }));
    render(<App view="bubble" />);
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Uruchom proces XBPM na zaznaczonym tekście",
      }),
    );
    expect(fake.bridge.bubbleClick).toHaveBeenCalled();
  });

  it("installs from a file and shows the error the installer gives back", async () => {
    const fake = installBridge(makeState());
    vi.mocked(fake.bridge.installUpdateFile).mockResolvedValueOnce(
      "Suma nie pasuje",
    );
    render(<App view="settings" />);
    await openTab("Aktualizacje");
    await userEvent.click(
      screen.getByRole("button", { name: "Informacja o instalacji z pliku" }),
    );
    expect(screen.getByText(/Aktualizacja bez internetu/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Zainstaluj z pliku…" }),
    );
    expect(fake.bridge.installUpdateFile).toHaveBeenCalled();
    expect(await screen.findByText("Suma nie pasuje")).toBeInTheDocument();
  });
});
