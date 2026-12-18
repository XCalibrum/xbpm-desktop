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

## Development

Requires Node.js 22.12 or newer (Node 22.11 works with `node --experimental-require-module
node_modules/electron/install.js` to download Electron once).

```sh
npm install
npm run dev        # app with hot reload
npm test           # unit and window tests (Vitest)
npm run lint       # ESLint and TypeScript
npm run build      # production bundle in out/
npx electron scripts/icons.cjs   # redraw the icons from the octopus component
```

Security: windows run with `contextIsolation`, `sandbox` and no Node, a strict Content Security Policy, no
navigation and no new windows. Every IPC call is checked against the app's own pages.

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

Sposób wywołania wybierasz w Ustawieniach (skrót działa zawsze): „Po zaznaczeniu” (mała ośmiornica przy
kursorze po zaznaczeniu myszą, domyślnie), „Ctrl + prawy przycisk” albo „Tylko skrót klawiszowy”. Reagowanie na
mysz wstrzymasz z menu ikony w zasobniku, a w wykluczonych aplikacjach (menedżery haseł, terminale, pulpit zdalny,
listę można zmienić) ośmiornica nie reaguje na mysz. Zaznaczenie aplikacja czyta najpierw przez UI Automation,
bez schowka. `Ctrl+C` wysyła dopiero po wywołaniu ośmiornicy i tylko wtedy, gdy aplikacja nie podaje zaznaczenia.
Hak myszy działa w osobnym wątku, haka klawiatury nie ma.

Aplikacja rozmawia tylko z Twoim serwerem XBPM, bez telemetrii.
