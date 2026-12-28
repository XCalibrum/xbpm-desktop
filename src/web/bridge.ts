import type { Account, Result } from "@shared/types";
import { AppError, toBridge } from "../main/errors";
import { authorizeUrl, discover, scopesFor, tokenCall, type Metadata } from "../main/oauthCore";
import { RemoteBridge, fail, ok, type BridgeHost } from "../main/remoteBridge";
import { normalizeServer, serverCandidates } from "../main/server";
import { challengeFor, createState, createVerifier } from "./pkce";
import { WebHistory, WebSettings, WebVault, exclusive, type KeyValue } from "./storage";

/** The OAuth client of the browser build (XBPM accepts its address only on its own origin). */
export const WEB_CLIENT_ID = "xbpm-desktop-web";
const PENDING_KEY = "xbpm.web.login";
const ACCOUNT_KEY = "xbpm.web.account";

/** What the bridge needs from the page. Real objects in the app, stand-ins in tests. */
export interface WebEnv {
  origin: string;
  /** Address of the page the sign in comes back to (the app itself). */
  home: string;
  local: KeyValue;
  session: KeyValue;
  locale: string;
  version: string;
  fetchFn: typeof fetch;
  /** Leaves the page for the XBPM sign in. */
  navigate(url: string): void;
  /** Changes the screen inside the app (`#tasks`, `#settings`, `#chat?agent=…`, empty for the panel). */
  go(hash: string): void;
  open(url: string): void;
  hasFocus(): boolean;
  copy(text: string): Promise<void>;
  pickFiles(): Promise<File[]>;
  notifications: {
    permission(): "granted" | "denied" | "default" | "unsupported";
    request(): Promise<void>;
    show(title: string, body: string, onClick: () => void): void;
  };
}

interface Pending {
  server: string;
  verifier: string;
  state: string;
  meta: Metadata;
}

function cachedAccount(local: KeyValue): Account | null {
  try {
    const raw: unknown = JSON.parse(local.getItem(ACCOUNT_KEY) ?? "null");
    const o = raw && typeof raw === "object" ? (raw as Partial<Account>) : null;
    return o && typeof o.username === "string" ? (o as Account) : null;
  } catch {
    return null;
  }
}

function webHost(env: WebEnv): BridgeHost {
  const settings = new WebSettings(env.local, env.locale);
  return {
    version: env.version,
    fetchFn: env.fetchFn,
    clientId: WEB_CLIENT_ID,
    settings,
    vault: new WebVault(env.local),
    history: new WebHistory(env.local, () => settings.get().historyLimit),
    account: {
      load: () => cachedAccount(env.local),
      save: (account) => {
        try {
          if (account) env.local.setItem(ACCOUNT_KEY, JSON.stringify(account));
          else env.local.removeItem(ACCOUNT_KEY);
        } catch {
          // blocked storage
        }
      },
    },
    exclusive,
    go: (hash) => env.go(hash),
    open: (url) => env.open(url),
    hasFocus: () => env.hasFocus(),
    copy: (text) => env.copy(text),
    pickFiles: () => env.pickFiles(),
    notify: (title, body, onClick) => {
      if (env.notifications.permission() === "granted") env.notifications.show(title, body, onClick);
    },
    askToNotify: async () => {
      if (env.notifications.permission() === "default") await env.notifications.request();
    },
  };
}

/** `window.xbpm` for the browser: the shared bridge with the redirect sign in and the storage of the page. */
export class WebBridge extends RemoteBridge {
  readonly platform = "web";
  private loginError: { code: string; params?: Record<string, string> } | null = null;

  constructor(private readonly env: WebEnv) {
    super(webHost(env));
  }

  /** The server is always the origin the app is served from. */
  protected serverAddress(): string {
    return this.env.origin;
  }

  /** Called once the page is up: finishes a sign in that comes back with a code, then starts following tasks. */
  async boot(search: string): Promise<void> {
    const params = new URLSearchParams(search);
    if (params.has("code") || params.has("error")) await this.finishLogin(params);
    if (this.hasToken()) {
      void this.refreshAccount();
      this.watchTasks();
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") this.tasks.pollNow();
      });
    }
  }

  /** The error of a sign in that came back refused, shown once by the settings screen. */
  takeLoginError(): { code: string; params?: Record<string, string> } | null {
    const e = this.loginError;
    this.loginError = null;
    return e;
  }

  /** The permission for notifications, for the settings screen. */
  notificationPermission = () => this.env.notifications.permission();

  /**
   * Sign in leaves the page for XBPM (the redirect flow of OAuth with PKCE), so this call does not return: the
   * page comes back to `home` with a code, and `boot` finishes the job.
   */
  signIn = async (_server: string): Promise<Result<Account>> => {
    try {
      this.signing = true;
      this.broadcast();
      const verifier = createVerifier();
      const state = createState();
      const meta = await this.discoverHere();
      const pending: Pending = { server: this.env.origin, verifier, state, meta };
      this.env.session.setItem(PENDING_KEY, JSON.stringify(pending));
      this.env.navigate(authorizeUrl(meta, this.env.home, state, await challengeFor(verifier), WEB_CLIENT_ID).replace(/scope=[^&]*/, `scope=${encodeURIComponent(scopesFor(meta))}`));
      return await new Promise<never>(() => undefined);
    } catch (err) {
      this.signing = false;
      this.broadcast();
      return fail(err);
    }
  };

  private async discoverHere(): Promise<Metadata> {
    const typed = normalizeServer(this.env.origin);
    if (!typed) throw new AppError("server");
    const [server] = serverCandidates(typed);
    return discover(server as string, this.env.fetchFn);
  }

  private async finishLogin(params: URLSearchParams): Promise<void> {
    const raw = this.env.session.getItem(PENDING_KEY);
    this.env.session.removeItem(PENDING_KEY);
    let pending: Pending | null = null;
    try {
      pending = raw ? (JSON.parse(raw) as Pending) : null;
    } catch {
      pending = null;
    }
    if (!pending || params.get("state") !== pending.state) {
      this.loginError = { code: "http", params: { status: "state" } };
      return;
    }
    const code = params.get("code");
    if (!code) {
      const error = params.get("error") || "invalid_request";
      this.loginError = { code: error === "access_denied" ? "denied" : "http", params: { status: error } };
      return;
    }
    try {
      const tokens = await tokenCall(
        pending.meta,
        {
          grant_type: "authorization_code",
          code,
          redirect_uri: this.env.home,
          client_id: WEB_CLIENT_ID,
          code_verifier: pending.verifier,
        },
        this.env.fetchFn,
      );
      this.saveSettingsNow({ server: pending.server });
      await this.accept(pending.meta, tokens);
    } catch (err) {
      this.loginError = toBridge(err);
    }
  }

  setShortcut = async () => ok(this.state());
}
