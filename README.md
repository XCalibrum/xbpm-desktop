# XBPM Desktop

The XBPM octopus on your desktop. Select text in any app, press a shortcut, pick an XBPM process and get the
result back: copy it, or paste it over the selection.

*Polski opis niżej.*

## How it works

1. In XBPM an administrator turns on the external API (Settings, System tab) and marks processes as
   *Available in: desktop*.
2. In the app you type your XBPM address and sign in. The browser shows the XBPM sign in and consent pages
   (OAuth 2.0 with PKCE). The app never sees your password and keeps only a refresh token, encrypted by the
   system (Windows DPAPI, macOS Keychain). Without a system store the token stays in memory only.
3. Select text and click the small octopus, or press `Ctrl+Alt+Space` (you can change it). The octopus opens next to the pointer with the
   processes you may run. Recently used ones come first.
4. A process with *show result* opens its result in the window. Others run in the background and the octopus
   tells you with a notification and a badge.
5. When a process waits for you in XBPM (an approval, a question from an agent, a form to fill in), a system
   notification says so. Clicking it opens that task in the browser. The tray menu shows how many tasks wait.
   The app asks XBPM for your open tasks once a minute (and right after the computer wakes up), so it works the
   same when XBPM is reached directly and through the bridge. Turn it off in Settings, Account tab.

The app talks only to your XBPM server, through the public API `/api/ext/v1`. No telemetry.

### Ways to call it

Chosen in Settings. The keyboard shortcut works in every mode.

- **After selecting** (default): when you select text with the mouse (drag or double click), a small octopus
  appears next to the pointer for 3 seconds. Click it to choose a process.
- **Ctrl + right click** on the selected text opens the octopus right away (the app's own menu is closed).
- **Keyboard shortcut only**: the app does not follow the mouse.

Mouse modes can be paused from the tray menu. In excluded apps (password managers, terminals and remote desktop by
default, the list is editable) the octopus ignores the mouse.

### Reading the selection

First the app asks Windows UI Automation for the selected text of the focused element, which touches neither
the clipboard nor the keyboard. When the app in front does not tell, the app presses `Ctrl+C` in it only after
you call the octopus, reads the text and puts your previous clipboard content back (every format). It does not
watch the clipboard and has **no keyboard hook**. The mouse modes use a low level mouse hook only, in its own
thread, and ignore input injected by other programs. Everything goes through `user32.dll` and UI Automation with
koffi (no PowerShell, no scripts, no extra native modules).

## Install

Quick install (checks the download against the SHA-256 sums of the release):

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.ps1 | iex
```

```sh
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.sh | sh
```

Or download from [Releases](https://github.com/XCalibrum/xbpm-desktop/releases):

- Windows: `XBPM-Desktop-Setup-<version>.exe` installs for the current user only, without administrator rights,
  into `%LOCALAPPDATA%\Programs\xbpm-desktop`. It updates itself from the releases of this repository
  (downloads in the background, installs when the app quits). `XBPM-Desktop-<version>-windows-x64.zip` is the
  portable version: unpack anywhere and run `XBPM Desktop.exe`. It does not update itself.
- macOS: `XBPM-Desktop-<version>-mac-arm64.dmg` (Apple silicon) or `-mac-x64.dmg` (Intel). The app is not
  notarized: on the first start use right click > Open, or run `xattr -cr "/Applications/XBPM Desktop.app"`.
- Linux: `XBPM-Desktop-<version>-linux-x86_64.AppImage` (`chmod +x` and run; needs FUSE 2).

macOS and Linux builds are a preview: reading the selection in other apps, the mouse gestures and the
automatic updates are implemented for Windows only. On other systems update by installing the newer release.

The files are not code signed yet, so Windows SmartScreen may warn on the first start ("More info", "Run anyway").

### For IT departments

- Every release is built only by GitHub Actions from the tagged public code (`.github/workflows/release.yml`).
  Compare the file with `SHA256SUMS.txt` (`Get-FileHash <file> -Algorithm SHA256`) or check its build provenance:
  `gh attestation verify <file> --repo XCalibrum/xbpm-desktop`.
- To allow the app, use its path (`%LOCALAPPDATA%\Programs\xbpm-desktop\XBPM Desktop.exe`) or the file hash.
- What it does on the computer: a low level **mouse** hook only (no keyboard hook) while a mouse mode is on,
  UI Automation reads of the focused element's selection, `Ctrl+C` / `Ctrl+V` sent only after the person calls the
  octopus, a global shortcut through the system API. Network traffic goes only to the XBPM server set by the
  person and to GitHub for updates. No telemetry.
- Settings are in `%APPDATA%\XBPM Desktop\settings.json`, the refresh token in `session.bin` next to it,
  encrypted with DPAPI for the Windows account.

## Development

Requires Node.js 22.12 or newer (Node 22.11 works with `node --experimental-require-module
node_modules/electron/install.js` to download Electron once).

```sh
npm install
npm run dev        # app with hot reload
npm test           # unit and window tests (Vitest)
npm run lint       # ESLint and TypeScript
npm run build      # production bundle in out/
npm run dist       # Windows setup and ZIP in dist/ (also dist:mac, dist:linux on those systems)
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

Ośmiornica XBPM na pulpicie. Zaznacz tekst w dowolnej aplikacji, naciśnij skrót, wybierz proces XBPM i odbierz
wynik: skopiuj go albo wklej w miejsce zaznaczenia.

1. W XBPM administrator włącza API zewnętrzne (Ustawienia, zakładka System), a w procesie ustawia
   „Dostępny w: pulpit”.
2. W aplikacji wpisujesz adres XBPM i logujesz się w przeglądarce (OAuth 2.0 z PKCE). Aplikacja nie zna hasła,
   trzyma tylko token odświeżający zaszyfrowany przez system.
3. Zaznacz tekst i naciśnij `Ctrl+Alt+Space` (skrót można zmienić). Ośmiornica pokazuje procesy, ostatnio
   używane na górze.
4. Proces z opcją „Pokaż wynik od razu” pokazuje wynik w oknie. Pozostałe działają w tle, a o końcu informuje
   powiadomienie i znaczek na ośmiornicy.
5. Gdy proces czeka na Ciebie w XBPM (akceptacja, pytanie agenta, formularz do wypełnienia), pokazuje się
   powiadomienie systemowe. Kliknięcie otwiera to zadanie w przeglądarce, a menu ikony w zasobniku pokazuje, ile
   zadań czeka. Aplikacja pyta XBPM o Twoje otwarte zadania co minutę (i zaraz po wybudzeniu komputera), więc działa
   tak samo przy połączeniu wprost i przez most. Wyłączysz to w Ustawieniach, zakładka Konto.

Sposób wywołania wybierasz w Ustawieniach (skrót działa zawsze): „Po zaznaczeniu” (mała ośmiornica przy
kursorze po zaznaczeniu myszą, domyślnie), „Ctrl + prawy przycisk” albo „Tylko skrót klawiszowy”. Reagowanie na
mysz wstrzymasz z menu ikony w zasobniku, a w wykluczonych aplikacjach (menedżery haseł, terminale, pulpit zdalny,
listę można zmienić) ośmiornica nie reaguje na mysz. Zaznaczenie aplikacja czyta najpierw przez UI Automation,
bez schowka. `Ctrl+C` wysyła dopiero po wywołaniu ośmiornicy i tylko wtedy, gdy aplikacja nie podaje zaznaczenia.
Hak myszy działa w osobnym wątku, haka klawiatury nie ma.

Szybka instalacja: Windows `irm https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.ps1 | iex`,
macOS i Linux `curl -fsSL https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.sh | sh`
(pobranie jest sprawdzane sumą SHA-256 wydania). Wersje na macOS i Linuksa to na razie podgląd: czytanie
zaznaczenia, gesty myszy i autoaktualizacja działają tylko w Windows. Nowe wydanie: `npm run release -- patch`.

Instalacja ręczna: z [wydań](https://github.com/XCalibrum/xbpm-desktop/releases) pobierz instalator
(`XBPM-Desktop-Setup-<wersja>.exe`, tylko dla bieżącego użytkownika, bez uprawnień administratora, sam się
aktualizuje) albo wersję przenośną ZIP (bez aktualizacji). Pliki nie są jeszcze podpisane, więc SmartScreen może
ostrzec przy pierwszym uruchomieniu („Więcej informacji”, „Uruchom mimo to”). Dział IT sprawdzi plik po sumie
z `SHA256SUMS.txt` albo przez `gh attestation verify`, a dopuści go po ścieżce
`%LOCALAPPDATA%\Programs\xbpm-desktop\XBPM Desktop.exe` lub skrócie (szczegóły w części angielskiej).

Aplikacja rozmawia tylko z Twoim serwerem XBPM, bez telemetrii.
