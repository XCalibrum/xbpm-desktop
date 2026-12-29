// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { TaskDetail } from "@shared/types";
import { App } from "../App";
import { niceName } from "../Attachments";
import { renderMarkdown } from "../Rich";
import { installBridge, makeState } from "./fakeBridge";

const TASK: TaskDetail = {
  id: "t1",
  kind: "approval",
  title: "Zatwierdź ofertę",
  process_name: "Oferty",
  run_id: "r1",
  created_at: "2026-12-20T10:00:00Z",
  url: "https://xbpm.example.com/tasks?task=t1",
  body: "## Oferta\n\n| Pozycja | Kwota |\n|---|---|\n| Licencja | 100 |\n\n![wykres](/api/ext/v1/files/abc)\n\n[Szczegóły](https://xbpm.pl/x)",
  status: "open",
  can_decide: true,
  inline: true,
  allow_reject: true,
  needs_reason: true,
  assistant: null,
  form: null,
  modes: null,
  repair: false,
};

describe("Markdown of a task", () => {
  it("keeps tables, links and images, and never leaves a loadable src", () => {
    const html = renderMarkdown(TASK.body);
    expect(html).toContain("<table>");
    expect(html).toContain('href="https://xbpm.pl/x"');
    expect(html).toContain('data-src="/api/ext/v1/files/abc"');
    expect(html).not.toMatch(/\ssrc=/);
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("drops scripts, handlers, frames, forms and styles", () => {
    const html = renderMarkdown(
      '<script>alert(1)</script><img src="https://e.example/x.png" onerror="alert(2)"><iframe src="https://e.example"></iframe><form><input></form><p style="color:red" onclick="x()">tekst</p><a href="javascript:alert(3)">klik</a>',
    );
    expect(html).not.toMatch(/<script|onerror|onclick|<iframe|<form|<input|style=|javascript:/i);
    expect(html).toContain("tekst");
  });
});

describe("tasks window", () => {
  const open = async (task = TASK) => {
    const fake = installBridge(makeState({ features: { tasks: true, files: false } }));
    fake.bridge.listTasks.mockResolvedValue({ ok: true, value: [task] });
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: task });
    render(<App view="tasks" />);
    return fake;
  };

  it("lists tasks and opens one with its formatted content and loaded images", async () => {
    const fake = await open();
    fake.bridge.asset.mockResolvedValue({ ok: true, src: "data:image/png;base64,AAAA" });
    await userEvent.click(await screen.findByRole("button", { name: /Zatwierdź ofertę/ }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    const img = await screen.findByRole("img", { name: "wykres" });
    await waitFor(() => expect(img).toHaveAttribute("src", "data:image/png;base64,AAAA"));
    expect(fake.bridge.asset).toHaveBeenCalledWith("/api/ext/v1/files/abc");
    await userEvent.click(screen.getByRole("link", { name: "Szczegóły" }));
    expect(fake.bridge.openLink).toHaveBeenCalledWith("https://xbpm.pl/x");
  });

  it("shows a note instead of a picture the app refused", async () => {
    const fake = await open();
    fake.bridge.asset.mockResolvedValue({ ok: false });
    await userEvent.click(await screen.findByRole("button", { name: /Zatwierdź ofertę/ }));
    expect(await screen.findByText("[wykres]")).toBeInTheDocument();
  });

  it("approves, and rejects only with a reason", async () => {
    const fake = await open();
    await userEvent.click(await screen.findByRole("button", { name: /Zatwierdź ofertę/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Odrzuć" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Napisz, co poprawić");
    expect(fake.bridge.decideTask).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole("textbox"), "Zła kwota");
    await userEvent.click(screen.getByRole("button", { name: "Odrzuć" }));
    await waitFor(() => expect(fake.bridge.decideTask).toHaveBeenCalledWith("t1", { decision: "reject", text: "Zła kwota" }));
    expect(await screen.findByText(/Decyzja wysłana/)).toBeInTheDocument();
  });

  it("approves without comments", async () => {
    const fake = await open();
    await userEvent.click(await screen.findByRole("button", { name: /Zatwierdź ofertę/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Zatwierdź" }));
    await waitFor(() => expect(fake.bridge.decideTask).toHaveBeenCalledWith("t1", { decision: "approve", text: "" }));
  });

  it("answers a question of an agent", async () => {
    const fake = await open({ ...TASK, kind: "question", body: "Ile sztuk?", needs_reason: false });
    await userEvent.click(await screen.findByRole("button", { name: /Zatwierdź ofertę/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Wyślij odpowiedź" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Napisz odpowiedź");
    await userEvent.type(screen.getByRole("textbox"), "12");
    await userEvent.click(screen.getByRole("button", { name: "Wyślij odpowiedź" }));
    await waitFor(() => expect(fake.bridge.decideTask).toHaveBeenCalledWith("t1", { text: "12" }));
  });

  it("sends a form task and one that others decide to XBPM", async () => {
    const fake = await open({ ...TASK, kind: "manual", inline: false });
    await userEvent.click(await screen.findByRole("button", { name: /Zatwierdź ofertę/ }));
    expect(await screen.findByText(/tylko w XBPM/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Zatwierdź" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Otwórz w XBPM/ }));
    expect(fake.bridge.openLink).toHaveBeenCalledWith(TASK.url);
  });

  it("opens the task a notification asked for", async () => {
    const fake = installBridge(makeState({ features: { tasks: true, files: false } }));
    fake.bridge.takeTaskTarget.mockResolvedValue("t1");
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: TASK });
    render(<App view="tasks" />);
    expect(await screen.findByRole("heading", { name: "Zatwierdź ofertę" })).toBeInTheDocument();
  });
});

describe("attachments in the prompt", () => {
  const png = () => new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });

  async function panel(files: boolean) {
    const fake = installBridge(makeState({ features: { tasks: false, files } }));
    render(<App view="octopus" />);
    await screen.findByRole("dialog");
    return fake;
  }

  it("turns a pasted picture into an uploaded attachment and sends its id with the run", async () => {
    const fake = await panel(true);
    const box = await screen.findByLabelText(/Polecenie/);
    await act(async () => {
      fireEvent.paste(box, { clipboardData: { files: [png()], items: [] } });
    });
    await waitFor(() => expect(fake.bridge.upload).toHaveBeenCalled());
    const sent = fake.bridge.upload.mock.calls[0]![0];
    expect(sent.name).toMatch(/^Zrzut ekranu \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.png$/);
    expect(Array.from(sent.data)).toEqual([1, 2, 3]);
    await userEvent.click(await screen.findByRole("button", { name: /Odpowiedz z wiedzy/ }));
    await waitFor(() => expect(fake.bridge.start).toHaveBeenCalled());
    expect(fake.bridge.start.mock.calls[0]![0].files).toEqual(["f1"]);
  });

  it("leaves paste alone when the administrator has not turned files on", async () => {
    const fake = await panel(false);
    const box = await screen.findByLabelText(/Polecenie/);
    expect(screen.queryByRole("button", { name: /Dołącz plik/ })).toBeNull();
    await act(async () => {
      fireEvent.paste(box, { clipboardData: { files: [png()], items: [] } });
    });
    expect(fake.bridge.upload).not.toHaveBeenCalled();
  });

  it("refuses a file over the limit without uploading it and lets the person remove it", async () => {
    const fake = await panel(true);
    const box = await screen.findByLabelText(/Polecenie/);
    const big = new File([new Uint8Array(11 * 1024 * 1024)], "duzy.bin");
    await act(async () => {
      fireEvent.paste(box, { clipboardData: { files: [big], items: [] } });
    });
    expect(await screen.findByText(/za duży/)).toBeInTheDocument();
    expect(fake.bridge.upload).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Usuń załącznik duzy.bin/ }));
    expect(screen.queryByText("duzy.bin")).toBeNull();
  });

  it("attaches files chosen in the system dialog, with the panel kept open", async () => {
    const fake = await panel(true);
    fake.bridge.pickFiles.mockResolvedValue([
      { name: "raport.pdf", type: "application/pdf", size: 3, data: new Uint8Array([1, 2, 3]) },
      { name: "wielki.zip", type: "application/zip", size: 99 * 1024 * 1024, data: null },
    ]);
    await userEvent.click(await screen.findByRole("button", { name: /Dołącz plik/ }));
    await waitFor(() => expect(fake.bridge.upload).toHaveBeenCalledTimes(1));
    expect(fake.bridge.upload.mock.calls[0]![0].name).toBe("raport.pdf");
    expect(await screen.findByText(/za duży/)).toBeInTheDocument();
    // attachments waiting pin the panel, removing them lets go
    await waitFor(() => expect(fake.bridge.pinPanel).toHaveBeenLastCalledWith(true));
    for (const x of screen.getAllByRole("button", { name: /Usuń załącznik/ })) await userEvent.click(x);
    await waitFor(() => expect(fake.bridge.pinPanel).toHaveBeenLastCalledWith(false));
  });

  it("takes files dropped on the panel and pins on request", async () => {
    const fake = await panel(true);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.drop(dialog, { dataTransfer: { files: [png()], items: [], types: ["Files"] } });
    });
    await waitFor(() => expect(fake.bridge.upload).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: /Przypnij okno/ }));
    expect(screen.getByRole("button", { name: /Przypnij okno/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the tasks button with a count only when tasks are on", async () => {
    installBridge(makeState({ features: { tasks: true, files: false }, tasks: { status: "ok", count: 3, stamp: "a,b,c" } }));
    render(<App view="octopus" />);
    const button = await screen.findByRole("button", { name: "Zadania" });
    expect(button).toHaveTextContent("3");
  });

  it("names a pasted screenshot with the time and keeps real names", () => {
    const now = new Date(2026, 11, 20, 9, 5, 7);
    expect(niceName({ name: "image.png", type: "image/png" }, "Zrzut ekranu", now)).toBe("Zrzut ekranu 2026-12-20 09-05-07.png");
    expect(niceName({ name: "raport.pdf", type: "application/pdf" }, "Zrzut ekranu", now)).toBe("raport.pdf");
  });
});

describe("prompt, theme, language and season", () => {
  it("says how the text gets in for the chosen way of calling", async () => {
    for (const [trigger, text] of [
      ["selection", /kliknij ośmiornicę/],
      ["ctrlRight", /prawym przyciskiem z wciśniętym Ctrl/],
      ["shortcut", /naciśnij Ctrl/],
    ] as const) {
      const base = makeState();
      installBridge({ ...base, settings: { ...base.settings, trigger } });
      const { unmount } = render(<App view="octopus" />);
      const box = await screen.findByLabelText("Polecenie");
      expect(box.getAttribute("placeholder")).toMatch(text);
      unmount();
    }
  });

  it("changes the size of the small octopus and goes back to the normal one", async () => {
    const base = makeState();
    const fake = installBridge({ ...base, settings: { ...base.settings, trigger: "selection", bubbleSize: 140 } });
    render(<App view="settings" />);
    await userEvent.click(await screen.findByRole("tab", { name: "Wywołanie" }));
    fireEvent.change(screen.getByLabelText("Rozmiar małej ośmiornicy"), { target: { value: "170" } });
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ bubbleSize: 170 });
    await userEvent.click(screen.getByRole("button", { name: "Domyślny" }));
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ bubbleSize: 100 });
  });

  it("keeps language and theme in the App tab, not in calling", async () => {
    const fake = installBridge(makeState());
    render(<App view="settings" />);
    await userEvent.click(await screen.findByRole("tab", { name: "Wywołanie" }));
    expect(screen.queryByLabelText("Język")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Aplikacja" }));
    expect(screen.getByLabelText("Język")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Motyw"), "dark");
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ theme: "dark" });
    await userEvent.click(screen.getByRole("checkbox", { name: /Dodatki sezonowe/ }));
    expect(fake.bridge.saveSettings).toHaveBeenCalledWith({ seasonEffects: false });
  });

  it("shows the season layer of the XBPM system and hides it when turned off", async () => {
    const withSeason = (on: boolean) => {
      const base = makeState();
      return { ...base, settings: { ...base.settings, seasonEffects: on }, account: { ...base.account!, season: "winter" } };
    };
    installBridge(withSeason(true));
    const { container, unmount } = render(<App view="settings" />);
    await screen.findByRole("tablist");
    await waitFor(() => expect(container.querySelector('canvas[data-season="winter"]')).not.toBeNull());
    unmount();
    installBridge(withSeason(false));
    const off = render(<App view="settings" />);
    await screen.findByRole("tablist");
    expect(off.container.querySelector("canvas[data-season]")).toBeNull();
  });
});

describe("form of a task and the way back to the prompt", () => {
  const FORM_TASK: TaskDetail = {
    ...TASK,
    kind: "manual",
    title: "Wypełnij dane",
    body: "",
    needs_reason: false,
    form: {
      read_only: false,
      values: { poz: [{ nazwa: "A" }, { nazwa: "B" }], kwota: 5 },
      fields: [
        { key: "kwota", label: "Kwota", type: "number", required: true, help: "", editable: true },
        { key: "dzial", label: "Dział", type: "choice", required: true, help: "", editable: true, options: [{ key: "it", label: "IT" }, { key: "hr", label: "Kadry" }] },
        { key: "poz", label: "Pozycje", type: "table", required: true, help: "", editable: true, select: "many", columns: [{ key: "nazwa", label: "Nazwa" }] },
      ],
    },
  };

  const openForm = async () => {
    const fake = installBridge(makeState({ features: { tasks: true, files: false } }));
    fake.bridge.listTasks.mockResolvedValue({ ok: true, value: [FORM_TASK] });
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: FORM_TASK });
    render(<App view="tasks" />);
    await userEvent.click(await screen.findByRole("button", { name: /Wypełnij dane/ }));
    return fake;
  };

  it("fills in a form in the app and sends the values, a table as row numbers", async () => {
    const fake = await openForm();
    expect(await screen.findByLabelText(/Kwota/)).toHaveValue(5);
    await userEvent.click(screen.getByRole("button", { name: "Wyślij" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Uzupełnij pole „Dział”");
    await userEvent.selectOptions(screen.getByLabelText(/Dział/), "it");
    await userEvent.click(screen.getByRole("button", { name: "Wyślij" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Uzupełnij pole „Pozycje”");
    await userEvent.clear(screen.getByLabelText(/Kwota/));
    await userEvent.type(screen.getByLabelText(/Kwota/), "7");
    await userEvent.click(screen.getByRole("checkbox", { name: "Pozycje 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Wyślij" }));
    await waitFor(() => expect(fake.bridge.decideTask).toHaveBeenCalledWith("t1", { text: "", values: { kwota: 7, dzial: "it", poz: [1] } }));
  });

  it("closes the tasks window into the prompt from the list and from a task", async () => {
    const fake = await openForm();
    await userEvent.click(screen.getByRole("button", { name: "Zamknij" }));
    expect(fake.bridge.closeTasks).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: /Wróć do listy/ }));
    await userEvent.click(screen.getByRole("button", { name: "Zamknij" }));
    expect(fake.bridge.closeTasks).toHaveBeenCalledTimes(2);
  });
});

describe("repair tasks", () => {
  const open = async (task: TaskDetail) => {
    const fake = installBridge(makeState({ features: { tasks: true, files: false } }));
    fake.bridge.listTasks.mockResolvedValue({ ok: true, value: [task] });
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: task });
    render(<App view="tasks" />);
    await userEvent.click(await screen.findByRole("button", { name: new RegExp(task.title) }));
    return fake;
  };

  it("resumes a step without changes or rejects it with a reason", async () => {
    const fake = await open({ ...TASK, kind: "repair", title: "Wznów proces", needs_reason: false, repair: true, body: "Krok stanął." });
    await userEvent.type(await screen.findByRole("textbox"), "Nie warto");
    await userEvent.click(screen.getByRole("button", { name: "Odrzuć" }));
    await waitFor(() => expect(fake.bridge.decideTask).toHaveBeenCalledWith("t1", { decision: "reject", text: "Nie warto" }));
  });

  it("applies a change of a process the chosen way", async () => {
    const fake = await open({ ...TASK, kind: "repair_process", title: "Zmień proces", needs_reason: false, repair: true, modes: ["run", "apply"], body: "Zmiany" });
    expect(screen.queryByRole("button", { name: "Zatwierdź" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Zastosuj" }));
    await waitFor(() => expect(fake.bridge.decideTask).toHaveBeenCalledWith("t1", { decision: "approve", text: "", values: { mode: "apply" } }));
  });
});
