# XBPM Desktop

The XBPM mascot on your desktop. Select text in any app, press a shortcut, pick an XBPM process and get the
result back: copy it, or paste it over the selection.

*Polski opis niżej.*

> **What it can do on your computer.** The app can act on your computer: it follows the mouse (not the keyboard), reads the selected text and the clipboard, sends `Ctrl+C` and `Ctrl+V`, starts with Windows and downloads its own updates. With Control turned on (the Tester add-on, off by default) it opens the pages and programs on your list, clicks in them, types values and takes screenshots that go to your XBPM. Install it only if you trust the XBPM server you connect it to.

## How it works

1. In XBPM an administrator turns on the external API (Settings, System tab) and marks processes as
   *Available in: desktop*.
2. In the app you type your XBPM address and sign in. The browser shows the XBPM sign in and consent pages
   (OAuth 2.0 with PKCE). The app never sees your password and keeps only a refresh token, encrypted by the
   system (Windows DPAPI, macOS Keychain). Without a system store the token stays in memory only.
3. Select text and click the small mascot, or press `Ctrl+Alt+Space` (you can change it). The mascot opens next to the pointer with the
   processes you may run. Recently used ones come first.
4. A process with *show result* opens its result in the window. Others run in the background and the mascot
   tells you with a notification and a badge.
5. When a process waits for you in XBPM (an approval, a question from an agent, a form to fill in), a system
   notification says so. Clicking it opens that task in the browser. The tray menu shows how many tasks wait.
   The app asks XBPM for your open tasks once a minute (and right after the computer wakes up), so it works the
   same when XBPM is reached directly and through the bridge. Turn it off in Settings, Account tab.

### Tasks, files and agents (turned on by the XBPM administrator)

In XBPM, Settings, System, External apps, Desktop, the administrator can turn on three things (all off by default).
After turning them on, sign in to the app again, because they need new consent.

- **Tasks in the app.** The mascot panel gets a Tasks button with a count, and a notification opens the task in the
  app. A task is shown as a formatted page (headings, tables, links, pictures). Approvals and data to check are
  approved or rejected (a reason is required when rejecting), a question of an agent is answered. Tasks with a form
  to fill in open in XBPM. In a team, **I'll take it** tells the others who works on a task, the list shows who has it,
  and it can be released or taken over (it lapses after 30 minutes without activity). Content is untrusted: HTML is cleaned, pictures are fetched and checked by the main
  process (raster images only, https outside the local network, up to 5 MB), links open in the browser.
- **Files and images in the prompt.** Paste (`Ctrl+V`) a screenshot, an image or files copied in the file manager
  into the text field of the panel. Each is uploaded at once (up to 10 files of 10 MB) and goes to the agent with the
  run, in its working directory (the agent reads them when it has the file reading skill).
- **Chats with agents.** The panel gets an Agents tab: find an agent (the list is searched in XBPM) and click it to
  open its chat window. The answer appears as the agent writes it (formatted like a task), it can be stopped, a new
  chat starts with one click and the history lists earlier chats with the agent (search, starred only) to open and
  continue. These are the same chats as in XBPM. Only agents with *Available in the desktop app* switched on, which
  you may use in XBPM, are listed. With files turned on and an agent that reads files, files can be pasted, dropped
  or attached to a message.

The app talks only to your XBPM server, through the public API `/api/ext/v1`. No telemetry.

### Copy and paste in a row

An add-on of the panel (Windows), it does not need XBPM. Turn **Collect copies** on and copy what you need, one thing
after another. Then choose **Paste one by one**: every `Ctrl+V` pastes the next item, from the first to the last.
After the last one `Ctrl+V` is an ordinary paste again. Both can be started and stopped from the tray menu too, and
the mascot shows how many items wait.

With **Paste one after another automatically** there is nothing to switch on each time: copy, copy, paste, paste
gives the two copies in order. The first copy after a paste starts a new list. Copying something that is not kept
(a picture, a file, a password marked as secret) empties the list, so the next `Ctrl+V` pastes exactly that.

Text only, up to 100 items of up to 100 000 characters each (a longer one is left out, not cut). The panel shows the
first 80 characters. The list lives in memory, never on disk or the network. Content that a password manager marks as
private is not collected.

### Remotes (the Pilot add-on)

When the XBPM server has the **Pilot** add-on enabled and you have the remotes permission, the panel gets a Pilot
button: pick a remote and press its buttons. The action runs on the server with your rights, and the app shows what is
happening (process steps, the agent answer or the tool result). Remotes are built in XBPM in the browser. A button that
starts a process or an agent works here only when it is available in the desktop app. Signed in before this? The app
asks you to sign in again once.

### Control (the Tester add-on)

Off by default. When XBPM has the **Tester** add-on and you may run tests, Settings get a **Control** tab. Turn it on and
this computer goes through accepted test paths of web pages and Windows programs. The app asks for a separate consent, the administrator
compares the fingerprint and approves the computer, and only then it gets work.

- Tests run in a separate window of Chrome or Edge (Playwright, no browser download) with its own profile. Your mouse,
  keyboard and usual browser are not used. Sign in to the tested application there yourself; tests type only the passwords saved in password steps.
- **Step by step** (the switch in *Test it for me* and in Settings, Control): a test waits before every step, shows what comes
  next and runs it only after **Next step** (also in the tray menu).
- **Record a test** (panel, *Built-in*): click through a page or a Windows program yourself, remove the steps you do not need and send them to a new or existing test. Passwords are recorded too, with a warning at the field; XBPM stores them encrypted.
- **Test it for me** in the panel: write in your own words what to check and where. AI of XBPM looks at the screen, plans the
  points, goes through them here and saves the test with its results in XBPM. It works only on allowed addresses and programs.
- Only hosts from your list of allowed addresses open as pages. The list is empty at first.
- Windows programs are steered through UI Automation in a separate process: it presses buttons and sets values inside the
  program, without the mouse, the keyboard or the focus. A program started by a test is closed when the test ends. Only programs from your list start (empty at first, no command
  line, PowerShell or system tools), the test sees the windows it opened, and only processes started by the test are
  ended. An allowed program that is already open and shows no new window (Teams, for one) is used as it is: the test sees
  its windows and never closes it. Password fields are filled only with a password saved in the step and are painted over on pictures.
- Programs built on Chromium (Teams, Slack) do not notice a value set from outside. There the window comes to the front for
  a moment, the text is typed with the keyboard (never Enter) and your window comes back. The step fails when the text is
  not in the field afterwards.
- In Windows Forms programs buttons, menu entries, links and double clicks go as messages to the window of the tested
  program, because such a program answers UI Automation only after the dialog it opened is closed. The real mouse does not
  move. For a double click the window is lifted above the others for a moment, without becoming active.
- The step that moves the mouse moves the real one in a program: the window comes to the front and the pointer goes back
  where it was. Keys, hover and right click are not done in programs.
- The step that selects text selects it in the tested page or program and sends the text to XBPM.
- A slow run (off by default) counts down before every step and leaves the tested program in front.
- Every call is signed (Ed25519), every answer is checked with the remembered key of XBPM. The private key is encrypted by
  the system, like the session.
- While a test runs the mascot is on the screen with a crystal ball and a stop button, also when it is hidden in Settings.
- The visible text of the tested page or window, the state of its fields and screenshots go to XBPM and the AI configured there.

### Ways to call it

Chosen in Settings. The keyboard shortcut works in every mode.

- **After selecting** (default): when you select text with the mouse (drag or double click), a small mascot
  appears next to the pointer for 3 seconds. Click it to choose a process. A slider in Settings makes it smaller
  or bigger (60% to 200%).
- **Ctrl + right click** on the selected text opens the mascot right away (the app's own menu is closed).
- **Keyboard shortcut only**: the app does not follow the mouse.

Mouse modes can be paused from the tray menu. In excluded apps (password managers, terminals and remote desktop by
default, the list is editable) the mascot ignores the mouse.

### Reading the selection

First the app asks Windows UI Automation for the selected text of the focused element, which touches neither
the clipboard nor the keyboard. When the app in front does not tell, the app presses `Ctrl+C` in it only after
you call the mascot, reads the text and puts your previous clipboard content back (every format). It watches
the clipboard only while you collect copies or keep automatic pasting on and has **no keyboard hook** (pasting in a row takes `Ctrl+V` as a
shortcut while it is on). The mouse modes use a low level mouse hook only, in its own
thread, and ignore input injected by other programs. Everything goes through `user32.dll` and UI Automation with
koffi (no PowerShell, no scripts, no extra native modules).

## In the browser (PWA)

The same windows run as a web app, installable on a phone, tablet or computer (Chrome, Edge, Safari on iPhone and
iPad). XBPM serves it under its own address, `https://<your XBPM>/desktop/`, so there is nothing to type and no CORS:
open the address, click Sign in, agree in XBPM and you are back in the app. An administrator does nothing extra
beyond what the desktop app needs (external API on, processes *Available in: desktop*). The login is an OAuth
redirect with PKCE for the client `xbpm-desktop-web`, which XBPM accepts only on its own origin.

- **Install:** Settings, Application, Install the app (a button where the browser offers it, steps for Safari on
  iPhone and iPad otherwise). Offline the app opens from its cache and tells you that XBPM cannot be reached.
- **Works the same:** processes with forms, results, history, tasks (approve, reject, answer), files and images,
  chats with agents, notifications about results and tasks while the app is open or in the background.
- **Not available** (needs the operating system): the global shortcut, reading the selection, the mascot next to
  the pointer, tray, start with the system, pasting the result back, self update.
- The refresh token lives in the browser's local storage (strict content security policy, scripts of the
  origin only) and is renewed under a lock, so several tabs never reuse it.

Build and development:

```sh
npm run dev:web     # http://localhost:5190/desktop/ with /api proxied to XBPM on :8100
npm run build:web   # dist-web/, which XBPM serves (in the abpm repository: node scripts/sync-desktop-pwa.mjs)
```

## Install

### Windows

1. [Download XBPM Desktop for Windows](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-Setup.exe) and open the file.
2. The file is not code signed yet, so Windows may say it protected your PC. Click **More info**, then
   **Run anyway**.
3. The app installs in a few seconds, for you only and without administrator rights. It puts a shortcut on the
   desktop, starts with Windows and updates itself.

### macOS

1. Download for [Apple silicon (M1 and newer)](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-mac-arm64.dmg) or
   [Intel](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-mac-x64.dmg), open the file and drag XBPM Desktop to Applications.
2. The app is not notarized yet, so macOS blocks the first start. Open **System Settings**, **Privacy & Security**,
   click **Open Anyway** next to XBPM Desktop and confirm. (Or use the quick install below, which does it for you.)

### Linux

[Download the AppImage](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-linux-x86_64.AppImage), make it executable (`chmod +x`) and run it. It
needs FUSE 2.

macOS and Linux builds are a preview: reading the selection in other apps, the mouse gestures and the
automatic updates are implemented for Windows only. On other systems update by installing the newer release.

### Connect to XBPM

1. On the first start the app opens its settings. Type the address you open XBPM at in the browser (you can paste
   it straight from the address bar) and click **Sign in**.
2. The browser shows the XBPM sign in and asks you to allow the app. Click **Allow** and go back to the app: it
   says **All set**.
3. Select text in any app and click the small mascot next to the pointer, or press `Ctrl+Alt+Space`.

The app lists only processes made available for it. An XBPM administrator does this once: **Settings**,
**System**, **External apps**, switch on **Enable the API for apps** and **Desktop mascot**. Then in a process,
under **Available in apps**, switch on **Desktop mascot** and publish the process.

### Quick install from a terminal

Checks the download against the SHA-256 sums of the release. On macOS it takes the newest release that has files for macOS:

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.ps1 | iex
```

```sh
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.sh | sh
```

All files are on the [Releases](https://github.com/XCalibrum/xbpm-desktop/releases) page.

### For IT departments

- Every release is built only by GitHub Actions from the tagged public code (`.github/workflows/release.yml`).
  Compare the file with `SHA256SUMS.txt` (`Get-FileHash <file> -Algorithm SHA256`) or check its build provenance:
  `gh attestation verify <file> --repo XCalibrum/xbpm-desktop`.
- To allow the app, use its path (`%LOCALAPPDATA%\Programs\xbpm-desktop\XBPM Desktop.exe`) or the file hash.
- What it does on the computer: a low level **mouse** hook only (no keyboard hook) while a mouse mode is on,
  UI Automation reads of the focused element's selection, `Ctrl+C` / `Ctrl+V` sent only after the person calls the
  mascot, a global shortcut through the system API. Network traffic goes only to the XBPM server set by the
  person and to GitHub for updates. No telemetry.
- Settings are in `%APPDATA%\XBPM Desktop\settings.json`, the refresh token in `session.bin` next to it,
  encrypted with DPAPI for the Windows account.

## Code signing policy

Releases are not code signed yet. We are preparing an application for free code signing for open source
projects at [SignPath Foundation](https://signpath.org/).

- Committers, reviewers and approvers: members of the
  [XCalibrum organization](https://github.com/orgs/XCalibrum/people). Changes of people who are not committers
  are reviewed before they are merged.
- Releases are built only by GitHub Actions from the tagged public code. A Windows build that Microsoft
  Defender flags is not published.

### Privacy policy

This program will not transfer any information to other networked systems unless specifically requested by the
user or the person installing or operating it. It connects to the XBPM server whose address the user enters
(what is sent there is described above) and to GitHub to check for and download updates. No telemetry.

## Development

Requires Node.js 22.12 or newer (Node 22.11 works with `node --experimental-require-module
node_modules/electron/install.js` to download Electron once).

```sh
npm install
npm run dev        # app with hot reload
npm test           # unit and window tests (Vitest)
XBPM_UIA=1 npx vitest run src/main/tests/controlProgram.test.ts   # Windows programs on a real window, without the focus
npm run lint       # ESLint and TypeScript
npm run build      # production bundle in out/
npm run dist       # Windows setup in dist/ (also dist:mac, dist:linux on those systems)
npm run checksums  # SHA256SUMS.txt for the files in dist/
npx electron scripts/icons.cjs   # redraw the icons from the octopus component
```

Security: windows run with `contextIsolation`, `sandbox` and no Node, a strict Content Security Policy, no
navigation and no new windows. Every IPC call is checked against the app's own pages.

## Releases and versions

The version lives in `package.json` (semantic versioning) and is shown in the settings window. To publish:

```sh
npm run release -- patch   # or minor, major, or an exact version like 1.2.3 (add --dry to only preview)
```

It needs a clean, up to date `main`, bumps the version, commits, tags `vX.Y.Z` and pushes. The tag starts
GitHub Actions, which runs the checks, builds Windows, macOS and Linux and publishes the release with
`SHA256SUMS.txt` and build provenance.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). The octopus artwork is released under the same
license by Calibrum, the owner of its rights.

---

## Po polsku


Maskotka XBPM na pulpicie. Zaznacz tekst w dowolnej aplikacji, naciśnij skrót, wybierz proces XBPM i odbierz
wynik: skopiuj go albo wklej w miejsce zaznaczenia.

1. W XBPM administrator włącza API zewnętrzne (Ustawienia, zakładka System), a w procesie ustawia
   „Dostępny w: pulpit”.
2. W aplikacji wpisujesz adres XBPM i logujesz się w przeglądarce (OAuth 2.0 z PKCE). Aplikacja nie zna hasła,
   trzyma tylko token odświeżający zaszyfrowany przez system.
3. Zaznacz tekst i naciśnij `Ctrl+Alt+Space` (skrót można zmienić). Maskotka pokazuje procesy, ostatnio
   używane na górze.
4. Proces z opcją „Pokaż wynik od razu” pokazuje wynik w oknie. Pozostałe działają w tle, a o końcu informuje
   powiadomienie i znaczek na maskotce.
5. Gdy proces czeka na Ciebie w XBPM (akceptacja, pytanie agenta, formularz do wypełnienia), pokazuje się
   powiadomienie systemowe. Kliknięcie otwiera to zadanie w przeglądarce, a menu ikony w zasobniku pokazuje, ile
   zadań czeka. Aplikacja pyta XBPM o Twoje otwarte zadania co minutę (i zaraz po wybudzeniu komputera), więc działa
   tak samo przy połączeniu wprost i przez most. Wyłączysz to w Ustawieniach, zakładka Konto.

Zadania, pliki i rozmowy z agentami włącza administrator XBPM (Ustawienia, System, Aplikacje zewnętrzne, Pulpit, domyślnie wyłączone),
potem trzeba zalogować się w aplikacji ponownie, bo to nowa zgoda. **Zadania w aplikacji**: w panelu jest przycisk
Zadania z licznikiem, a powiadomienie otwiera zadanie w aplikacji. Treść jest ładną stroną (nagłówki, tabele, linki,
zdjęcia). Akceptację i dane do sprawdzenia zatwierdzasz albo odrzucasz (odrzucenie wymaga uwag), na pytanie agenta
odpowiadasz, a zadania z formularzem otwierasz w XBPM. Gdy zadanie może wziąć kilka osób, przycisk **Biorę to**
pokazuje innym, kto nad nim pracuje. Widać to też na liście, a zadanie można oddać albo przejąć (samo się zwalnia po
30 minutach bez aktywności). Treść jest traktowana jak niezaufana: HTML jest czyszczony,
zdjęcia pobiera i sprawdza proces główny, linki otwierają się w przeglądarce. **Pliki i obrazy w poleceniu**: wklej
(`Ctrl+V`) zrzut ekranu, obraz albo pliki skopiowane w Eksploratorze do pola tekstu w panelu. Każdy plik idzie do
XBPM od razu (do 10 plików po 10 MB) i trafia do agenta w jego katalogu roboczym. **Rozmowy z agentami**: w panelu
jest zakładka Agenci. Szukasz agenta (lista szukana w XBPM) i klikasz go, a rozmowa otwiera się w osobnym oknie.
Odpowiedź pojawia się na żywo (sformatowana jak zadanie), możesz ją przerwać, zacząć nową rozmowę albo wrócić do
wcześniejszej z historii (szukanie, tylko z gwiazdką) i ją kontynuować. To te same rozmowy co w XBPM. Widać tylko
agentów z włączonym „Dostępny w aplikacji desktop”, do których masz dostęp.

**Kontrola** (dodatek Tester, domyślnie wyłączona): w Ustawieniach, zakładka Kontrola, pozwalasz temu komputerowi
przechodzić zatwierdzone ścieżki testów stron www i programów Windows. Strony działają w osobnym oknie Chrome albo Edge z
własnym profilem, a programami steruje UI Automation, bez Twojej myszy i klawiatury. Otwierają się tylko strony i programy z
Twojej listy. Do testowanej aplikacji logujesz się tam sam, a testy
wpisują tylko hasła zapisane w krokach z hasłem. Administrator porównuje odcisk i dopuszcza komputer w XBPM. W trakcie testu maskotka z kulą i
przyciskiem zatrzymania jest zawsze widoczna. Panel ma zakładki **Procesy** i **Wbudowane**. Na drugiej są „Kopiuj i wklej” oraz testy: **Uruchom test** (zapisane testy i zestawy z XBPM,
które da się wykonać na tym komputerze) i **Przetestuj za mnie**, gdzie napiszesz własnymi słowami, co sprawdzić. AI samo
ułoży punkty, przejdzie je na tym komputerze i zapisze test z wynikami w XBPM. Tekst i zrzuty testowanych stron trafiają do XBPM i skonfigurowanego w nim AI.

- **Nagraj test** (panel, *Wbudowane*): klikasz sam na stronie albo w programie Windows, usuwasz zbędne kroki i wysyłasz je do nowego albo istniejącego testu. Nagrywają się też hasła, z ostrzeżeniem przy polu; XBPM przechowuje je zaszyfrowane.

Sposób wywołania wybierasz w Ustawieniach (skrót działa zawsze): „Po zaznaczeniu” (mała maskotka przy
kursorze po zaznaczeniu myszą, domyślnie), „Ctrl + prawy przycisk” albo „Tylko skrót klawiszowy”. Reagowanie na
mysz wstrzymasz z menu ikony w zasobniku, a w wykluczonych aplikacjach (menedżery haseł, terminale, pulpit zdalny,
listę można zmienić) maskotka nie reaguje na mysz. Zaznaczenie aplikacja czyta najpierw przez UI Automation,
bez schowka. `Ctrl+C` wysyła dopiero po wywołaniu maskotki i tylko wtedy, gdy aplikacja nie podaje zaznaczenia.
Hak myszy działa w osobnym wątku, haka klawiatury nie ma.
Rozmiar małej maskotki (60–200%) zmienisz suwakiem w Ustawieniach, w zakładce „Wywołanie”.

> **Co może na komputerze.** Aplikacja może działać na Twoim komputerze: śledzi mysz (bez klawiatury), czyta zaznaczony tekst i schowek, wysyła `Ctrl+C` i `Ctrl+V`, uruchamia się razem z Windows i sama pobiera aktualizacje. Po włączeniu Kontroli (dodatek Tester, domyślnie wyłączona) otwiera strony i programy z Twojej listy, klika w nich, wpisuje wartości i robi zrzuty ekranu, które trafiają do Twojego XBPM. Instaluj ją tylko, jeśli ufasz serwerowi XBPM, z którym ją łączysz.

Instalacja w Windows: [pobierz instalator](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-Setup.exe) i otwórz plik. Plik nie jest jeszcze
podpisany, więc Windows może ostrzec („System Windows ochronił Twój komputer”): kliknij **Więcej informacji**, potem
**Uruchom mimo to**. Instalacja trwa kilka sekund, tylko dla Ciebie i bez uprawnień administratora. Aplikacja dodaje
skrót na pulpicie, uruchamia się razem z Windows i sama się aktualizuje.

macOS: [Apple silicon](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-mac-arm64.dmg) albo [Intel](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-mac-x64.dmg), przeciągnij
aplikację do Programów, a przy pierwszym uruchomieniu otwórz **Ustawienia systemowe**, **Prywatność i ochrona** i
kliknij **Otwórz mimo to**. Linux: [AppImage](https://github.com/XCalibrum/xbpm-desktop/releases/latest/download/XBPM-Desktop-linux-x86_64.AppImage) (`chmod +x`, wymaga FUSE 2).
Wersje na macOS i Linuksa to na razie podgląd: czytanie zaznaczenia, gesty myszy i autoaktualizacja działają tylko
w Windows.

Połączenie z XBPM: przy pierwszym uruchomieniu aplikacja otwiera ustawienia. Wpisz adres, pod którym otwierasz XBPM
w przeglądarce (można go wkleić prosto z paska adresu), kliknij **Zaloguj** i w przeglądarce **Zezwól**. Aplikacja
pokaże „Gotowe”. Proces trafia do maskotki, gdy administrator XBPM włączy w **Ustawienia**, **System**,
**Aplikacje zewnętrzne** przełączniki **Włącz API dla aplikacji** i **Maskotka na pulpicie**, a w procesie, w sekcji
**Dostępny w aplikacjach**, włączy **Maskotka na pulpicie** i opublikuje proces.

Szybka instalacja z terminala: Windows `irm https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.ps1 | iex`,
macOS i Linux `curl -fsSL https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.sh | sh`
(pobranie jest sprawdzane sumą SHA-256 wydania). Dział IT sprawdzi plik po sumie
z `SHA256SUMS.txt` albo przez `gh attestation verify`, a dopuści go po ścieżce
`%LOCALAPPDATA%\Programs\xbpm-desktop\XBPM Desktop.exe` lub skrócie (szczegóły w części angielskiej).
Nowe wydanie: `npm run release -- patch`.

Aplikacja rozmawia tylko z Twoim serwerem XBPM, bez telemetrii.

### Piloty (dodatek Pilot)

Gdy na serwerze XBPM jest włączony dodatek **Pilot** i masz uprawnienie do pilotów, w panelu pojawia się przycisk
Pilot: wybierasz pilota i naciskasz przyciski. Akcja wykonuje się na serwerze z Twoimi prawami, a aplikacja pokazuje,
co się dzieje (kroki procesu, odpowiedź agenta albo wynik narzędzia). Piloty układasz w XBPM w przeglądarce. Przycisk
uruchamiający proces albo agenta działa tu tylko, gdy są dostępne w aplikacji na pulpicie. Po wcześniejszym logowaniu
aplikacja raz poprosi o ponowne zalogowanie.

### W przeglądarce (PWA)

Te same okna działają jako aplikacja webowa, którą można zainstalować na telefonie, tablecie i komputerze (Chrome,
Edge, Safari na iPhonie i iPadzie). XBPM serwuje ją pod własnym adresem `https://<twój XBPM>/desktop/`, więc nie ma
czego wpisywać ani CORS: otwierasz adres, klikasz Zaloguj, wyrażasz zgodę w XBPM i wracasz do aplikacji.
Administrator nie robi nic ponad to, czego wymaga aplikacja na pulpicie (API zewnętrzne, proces „Dostępny w: pulpit”).
Logowanie to przekierowanie OAuth z PKCE dla klienta `xbpm-desktop-web`, który XBPM przyjmuje tylko na własnym adresie.

- **Instalacja:** Ustawienia, Aplikacja, Zainstaluj aplikację (przycisk tam, gdzie przeglądarka go daje, w Safari na
  iPhonie i iPadzie kroki do wykonania). Bez sieci aplikacja otwiera się z pamięci podręcznej i mówi, że XBPM jest
  nieosiągalny.
- **Działa tak samo:** procesy z formularzami, wyniki, historia, zadania (zatwierdzanie, odrzucanie, odpowiedzi), pliki i
  obrazy, rozmowy z agentami, powiadomienia o wynikach i zadaniach, gdy aplikacja jest otwarta albo działa w tle.
- **Niedostępne** (wymaga systemu): globalny skrót, czytanie zaznaczenia, maskotka przy kursorze, zasobnik, start z
  systemem, wklejanie wyniku z powrotem, samoaktualizacja.

