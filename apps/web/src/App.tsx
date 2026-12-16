import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { MarketStatusInfo, Quote, SubscribedInstrument } from "./types";
import CandlestickChart, { type ChartCandle } from "./components/CandlestickChart";
import LineChart from "./components/LineChart";
import { buildSeedCandles, isStaleJump } from "./components/candle-builder";

const NSE_EXCHANGE = "NSE" as const;
const API_BASE = "http://13.236.84.160:4000";
const SOCKET_URL = "http://13.236.84.160:4000";
const PAGES: string[][] = [
  ["HDFCBANK", "VOLTAS", "BHARTIARTL", "SBIN", "ETERNAL", "TCS", "TATASTEEL", "BAJFINANCE"],
  ["TMCV", "PFC", "NETWEB", "KOTAKBANK", "ITC", "ASHOKLEY", "ULTRACEMCO", "IDFCFIRSTB"],
  ["POLYCAB", "HINDUNILVR", "CANBK", "UNIONBANK", "NEWGEN", "LODHA", "MAXHEALTH", "ADANIENT"],
  ["AUBANK", "BPCL", "TRENT", "BANKBARODA", "IOC", "REDINGTON", "CIPLA", "BRITANNIA"],
  ["EICHERMOT", "HINDPETRO", "IDBI", "FEDERALBNK", "HDFCLIFE", "GODREJCP", "NAUKRI", "KEI"],
  ["BOSCHLTD", "AMBUJACEM", "TIINDIA", "MPHASIS", "KPITTECH", "GRAPHITE", "FORTIS", "TATAELXSI"],
  ["PCBL", "KARURVYSYA", "SBICARD", "JUBLFOOD", "LTF", "ONGC", "APARINDS", "BANKINDIA"],
  ["MFSL", "ICICIBANK", "AXISBANK", "INDIANB", "HINDCOPPER", "COCHINSHIP", "TITAN", "SONACOMS"],
  ["TVSMOTOR", "APLAPOLLO", "JSWSTEEL", "PHOENIXLTD", "BAJAJFINSV", "HINDZINC", "GODREJPROP", "HDFCAMC"],
  ["CHOLAFIN", "ASIANPAINT", "FORCEMOT", "BALKRISIND", "BHARATFORG", "CGPOWER"]
];

interface SubscribedAck {
  ok: boolean;
  subscribed?: SubscribedInstrument[];
  alreadySubscribed?: SubscribedInstrument[];
  error?: { code: string; message: string };
}

interface StockSubscribedEvent {
  instruments?: SubscribedInstrument[];
  quotes?: Quote[];
  marketStatus?: MarketStatusInfo;
}

interface ConnectionStatusEvent {
  scope: string;
  state: string;
  changedAt: number;
}

interface StockErrorEvent {
  code: string;
  message: string;
}

interface MarketStatusEvent {
  marketStatus?: MarketStatusInfo;
}

interface MarketConfig {
  provider: string;
  mode: string;
  demo: boolean;
  demoWarning: string | null;
  timezone: string;
  staleQuoteMs: number;
  marketStatus: MarketStatusInfo | null;
}

interface ApiUser {
  id: string;
  email: string;
  createdAt: string;
}

interface DashboardStock {
  id: string;
  symbol: string;
  exchange: string;
  chartType: string;
  timeframe: string;
  position: number;
  instrumentKey?: string;
  providerInstrumentId?: string;
}

function quoteFor(quotes: Quote[], instrument: SubscribedInstrument): Quote | undefined {
  if (instrument.providerInstrumentId) {
    const found = quotes.find((quote) => quote.instrumentKey === instrument.providerInstrumentId);
    if (found) {
      return found;
    }
  }
  return quotes.find((quote) => quote.symbol === instrument.symbol);
}

function formatVol(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return "0";
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(2)}K`;
  return Math.round(v).toLocaleString();
}

// ============ LOGIN PAGE ============

function LoginPage({ onLogin, onSwitchToSignup, loading, error }: {
  onLogin: (email: string, password: string) => void;
  onSwitchToSignup: () => void;
  loading: boolean;
  error: string;
}) {
  const [email, setEmail] = useState(localStorage.getItem("tickerdeck_email") || "gouravsethi@gmail.com");
  const [password, setPassword] = useState(localStorage.getItem("tickerdeck_password") || "gourav@1234");

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "#0f172a", color: "#fff", fontFamily: "system-ui, -apple-system, sans-serif", padding: 20, boxSizing: "border-box" }}>
      <div style={{ background: "#1e293b", padding: "40px 48px", borderRadius: 12, boxShadow: "0 10px 40px rgba(0,0,0,0.5)", textAlign: "center", maxWidth: 400, width: "100%", boxSizing: "border-box" }}>
        <h1 style={{ margin: "0 0 8px", fontSize: 24, letterSpacing: -0.5 }}>TickerDeck</h1>
        <p style={{ margin: "0 0 8px", color: "#94a3b8", fontSize: 14 }}>Sign in to continue</p>
        {error && <div style={{ marginBottom: 16, color: "#fca5b0", fontSize: 12 }}>{error}</div>}
        <form onSubmit={(e) => { e.preventDefault(); onLogin(email, password); }} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ textAlign: "left" }}>
            <label style={{ display: "block", marginBottom: 6, fontSize: 13, color: "#cbd5e1" }}>Email</label>
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "none", outline: "none", fontSize: 14, boxSizing: "border-box" }}
            />
          </div>
          <div style={{ textAlign: "left" }}>
            <label style={{ display: "block", marginBottom: 6, fontSize: 13, color: "#cbd5e1" }}>Password</label>
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "none", outline: "none", fontSize: 14, boxSizing: "border-box" }}
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            style={{ width: "100%", padding: 10, borderRadius: 6, border: "none", background: loading ? "#64748b" : "#3b82f6", color: "#fff", fontSize: 14, fontWeight: 600, cursor: loading ? "not-allowed" : "pointer" }}
          >
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </form>
        <div style={{ marginTop: 16, fontSize: 12, color: "#94a3b8" }}>
          Don't have an account? <span style={{ color: "#3b82f6", cursor: "pointer", textDecoration: "underline" }} onClick={onSwitchToSignup}>Sign up</span>
        </div>
        <div style={{ marginTop: 12, fontSize: 12, color: "#94a3b8" }}>
          <span style={{ color: "#3b82f6", cursor: "pointer", textDecoration: "underline" }} onClick={() => onLogin("demo@tickerdeck.local", "demo1234")}>Try demo account</span>
        </div>
      </div>
    </div>
  );
}

function SignupPage({ onSignup, onSwitchToLogin, loading, error }: {
  onSignup: (email: string, password: string) => void;
  onSwitchToLogin: () => void;
  loading: boolean;
  error: string;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "#0f172a", color: "#fff", fontFamily: "system-ui, -apple-system, sans-serif", padding: 20, boxSizing: "border-box" }}>
      <div style={{ background: "#1e293b", padding: "40px 48px", borderRadius: 12, boxShadow: "0 10px 40px rgba(0,0,0,0.5)", textAlign: "center", maxWidth: 400, width: "100%", boxSizing: "border-box" }}>
        <h1 style={{ margin: "0 0 8px", fontSize: 24, letterSpacing: -0.5 }}>TickerDeck</h1>
        <p style={{ margin: "0 0 8px", color: "#94a3b8", fontSize: 14 }}>Create your account</p>
        {error && <div style={{ marginBottom: 16, color: "#fca5b0", fontSize: 12 }}>{error}</div>}
        <form onSubmit={(e) => { e.preventDefault(); onSignup(email, password); }} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ textAlign: "left" }}>
            <label style={{ display: "block", marginBottom: 6, fontSize: 13, color: "#cbd5e1" }}>Email</label>
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "none", outline: "none", fontSize: 14, boxSizing: "border-box" }}
            />
          </div>
          <div style={{ textAlign: "left" }}>
            <label style={{ display: "block", marginBottom: 6, fontSize: 13, color: "#cbd5e1" }}>Password (min 8 chars)</label>
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "none", outline: "none", fontSize: 14, boxSizing: "border-box" }}
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            style={{ width: "100%", padding: 10, borderRadius: 6, border: "none", background: loading ? "#64748b" : "#3b82f6", color: "#fff", fontSize: 14, fontWeight: 600, cursor: loading ? "not-allowed" : "pointer" }}
          >
            {loading ? "Creating account..." : "Sign Up"}
          </button>
        </form>
        <div style={{ marginTop: 16, fontSize: 12, color: "#94a3b8" }}>
          Already have an account? <span style={{ color: "#3b82f6", cursor: "pointer", textDecoration: "underline" }} onClick={onSwitchToLogin}>Sign in</span>
        </div>
      </div>
    </div>
  );
}

// ============ MAIN APP ============

export default function App() {
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    try {
      return localStorage.getItem("tickerdeck_auth") === "true";
    } catch {
      return false;
    }
  });
  const [userEmail, setUserEmail] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");

  const clearAuthError = useCallback(() => setAuthError(""), []);

  const handleLoginSubmit = useCallback((email: string, password: string) => {
    setAuthLoading(true);
    setAuthError("");
    fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ email, password })
    })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error?.message || "Login failed");
        }
        return res.json();
      })
      .then((data) => {
        const user = data.user as ApiUser | undefined;
        setUserEmail(user?.email || email);
        try {
          localStorage.setItem("tickerdeck_auth", "true");
          localStorage.setItem("tickerdeck_email", user?.email || email);
          localStorage.setItem("tickerdeck_password", password);
        } catch {}
        setIsAuthenticated(true);
        setAuthMode("login");
        setAuthLoading(false);
      })
      .catch((err) => {
        setAuthError(err.message);
        setAuthLoading(false);
      });
  }, []);

  const handleSignupSubmit = useCallback((email: string, password: string) => {
    if (!email || !password) {
      setAuthError("Please enter email and password");
      return;
    }
    if (password.length < 8) {
      setAuthError("Password must be at least 8 characters");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    fetch(`${API_BASE}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ email, password })
    })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error?.message || "Registration failed");
        }
        return res.json();
      })
      .then((data) => {
        const user = data.user as ApiUser | undefined;
        setUserEmail(user?.email || email);
        try {
          localStorage.setItem("tickerdeck_auth", "true");
          localStorage.setItem("tickerdeck_email", user?.email || email);
          localStorage.setItem("tickerdeck_password", password);
        } catch {}
        setIsAuthenticated(true);
        setAuthMode("login");
        setAuthLoading(false);
      })
      .catch((err) => {
        setAuthError(err.message);
        setAuthLoading(false);
      });
  }, []);

  if (!isAuthenticated) {
    return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "#0f172a", color: "#fff", fontFamily: "system-ui, -apple-system, sans-serif", padding: 20, boxSizing: "border-box" }}>
      <div style={{ background: "#1e293b", padding: "40px 48px", borderRadius: 12, boxShadow: "0 10px 40px rgba(0,0,0,0.5)", textAlign: "center", maxWidth: 400, width: "100%", boxSizing: "border-box" }}>
          <h1 style={{ margin: "0 0 8px", fontSize: 24, letterSpacing: -0.5 }}>TickerDeck</h1>
          {authMode === "login" ? (
            <>
              <LoginPage
                onLogin={handleLoginSubmit}
                onSwitchToSignup={() => setAuthMode("signup")}
                loading={authLoading}
                error={authError}
              />
            </>
          ) : (
            <>
              <SignupPage
                onSignup={handleSignupSubmit}
                onSwitchToLogin={() => setAuthMode("login")}
                loading={authLoading}
                error={authError}
              />
            </>
          )}
          {authLoading && <div style={{ marginTop: 12, fontSize: 12, color: "#94a3b8" }}>Processing...</div>}
        </div>
      </div>
    );
  }

  // ============ DASHBOARD ============
  const socketRef = useRef<Socket | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [instruments, setInstruments] = useState<SubscribedInstrument[]>([]);
  const [marketStatus, setMarketStatus] = useState<MarketStatusInfo | null>(null);
  const [connectionState, setConnectionState] = useState("connecting");
  const [config, setConfig] = useState<MarketConfig | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [candles, setCandles] = useState<Record<string, ChartCandle[]>>({});
  const [chartType, setChartType] = useState<"candle" | "line">("candle");
  const [showVolume, setShowVolume] = useState(true);
  const [hoverPrices, setHoverPrices] = useState<Record<string, number | null>>({});
  const [hoverCandles, setHoverCandles] = useState<Record<string, ChartCandle | null>>({});
  const lastPriceRef = useRef<Record<string, number>>({});
  const [nowMs, setNowMs] = useState(Date.now());
  const [page, setPage] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [mounted, setMounted] = useState(false);
  const activePage = Math.min(page, PAGES.length - 1);
  const pageSymbols = (PAGES[activePage] ?? []).filter(Boolean);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Fetch dashboard stocks on login
  useEffect(() => {
    if (!isAuthenticated || !mounted) return;
    fetch(`${API_BASE}/api/dashboard`, {
      credentials: "include",
      cache: "no-store"
    })
      .then(async (res) => {
        if (!res.ok) return;
        return res.json();
      })
      .then((data) => {
        if (!data || !data.stocks) return;
        const savedInstruments: SubscribedInstrument[] = data.stocks.map((s: any) => ({
          id: s.id,
          symbol: s.symbol,
          exchange: s.exchange || NSE_EXCHANGE,
          chartType: s.chartType || "candle",
          timeframe: s.timeframe || "T1D",
          position: s.position || 0,
          providerInstrumentId: s.providerInstrumentId
        }));
        setInstruments(savedInstruments);
      })
      .catch((err) => {
        setDashboardError(err.message);
      });
  }, [isAuthenticated, mounted]);

  const handleLogout = useCallback(() => {
    fetch(`${API_BASE}/api/auth/logout`, {
      method: "POST",
      credentials: "include"
    }).catch(() => {});
    try {
      localStorage.removeItem("tickerdeck_auth");
      localStorage.removeItem("tickerdeck_email");
      localStorage.removeItem("tickerdeck_password");
    } catch {}
    setIsAuthenticated(false);
    setUserEmail("");
    setAuthMode("login");
    setAuthError("");
    setDashboardError(null);
    socketRef.current?.close();
    socketRef.current = null;
    setInstruments([]);
    setQuotes([]);
    setCandles({});
    setConnectionState("connecting");
    setMarketStatus(null);
    setLastSyncedAt(null);
    setPage(0);
    setAuthLoading(false);
  }, []);

  const addStock = useCallback((symbol: string) => {
    if (!mounted || !isAuthenticated) return;
    fetch(`${API_BASE}/api/dashboard/stocks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ symbol, exchange: NSE_EXCHANGE })
    })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          setDashboardError(err.error?.message || "Failed to add stock");
          return;
        }
        setDashboardError(null);
        subscribe();
      })
      .catch((err) => {
        setDashboardError(err.message);
      });
  }, [mounted, isAuthenticated, subscribe]);

  const removeStock = useCallback((stockId: string) => {
    if (!mounted || !isAuthenticated) return;
    fetch(`${API_BASE}/api/dashboard/stocks/${stockId}`, {
      method: "DELETE",
      credentials: "include"
    })
      .then(async (res) => {
        if (!res.ok) return;
        setDashboardError(null);
        subscribe();
      })
      .catch((err) => {
        setDashboardError(err.message);
      });
  }, [mounted, isAuthenticated, subscribe]);

  const handleSubscribed = useCallback((payload: StockSubscribedEvent) => {
    if (!mounted) return;
    setInstruments(payload.instruments ?? []);
    setQuotes(payload.quotes ?? []);
    setLastSyncedAt(Date.now());
    setDashboardError(null);
    const subscribedInstruments = payload.instruments ?? [];
    for (const quote of payload.quotes ?? []) {
      lastPriceRef.current[quote.symbol] = quote.price;
    }
    for (const instrument of subscribedInstruments) {
      if (!instrument.symbol) continue;
      fetch(
        `/api/stocks/${encodeURIComponent(instrument.symbol)}/history?timeframe=1D&interval=1m&extended=true&exchange=${NSE_EXCHANGE}`,
        { credentials: "include" }
      )
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as { candles?: ChartCandle[] };
          setCandles((prev) => {
            const history = (data.candles ?? []).map((c) => ({
              ...c,
              time: c.time < 1_000_000_000_000 ? c.time * 1000 : c.time
            }));
            const historyLast = history[history.length - 1];
            if (historyLast && isStaleJump(historyLast.close, lastPriceRef.current[instrument.symbol])) {
              return prev;
            }
            const live = prev[instrument.symbol] ?? [];
            const byTime = new Map<number, ChartCandle>();
            for (const candle of history) byTime.set(candle.time, candle);
            for (const candle of live) byTime.set(candle.time, candle);
            const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
            return { ...prev, [instrument.symbol]: merged };
          });
        })
        .catch(() => {
          // Live quotes still render without history.
        });
    }
  }, [mounted]);

  const handleUpdate = useCallback((quote: Quote) => {
    if (!mounted) return;
    setLastSyncedAt(Date.now());
    setQuotes((prev) => {
      const next = new Map(prev.map((item) => [item.instrumentKey, item]));
      next.set(quote.instrumentKey, quote);
      return Array.from(next.values());
    });
    setCandles((prev) => {
      const existing = prev[quote.symbol] ?? [];
      const bucketMs = 60_000;
      const bucket = Math.floor(quote.receivedAt / bucketMs) * bucketMs;
      const price = quote.price;
      lastPriceRef.current[quote.symbol] = price;
      const last = existing[existing.length - 1];
      if (!last || isStaleJump(price, last.close)) {
        const seed = buildSeedCandles(price);
        const cumulative = typeof quote.volume === "number" && Number.isFinite(quote.volume) && quote.volume >= 0 ? quote.volume : undefined;
        if (cumulative !== undefined && seed.length > 0) {
          const lastSeed = seed[seed.length - 1];
          if (lastSeed) {
            seed[seed.length - 1] = {
              time: lastSeed.time,
              open: lastSeed.open,
              high: lastSeed.high,
              low: lastSeed.low,
              close: lastSeed.close,
              volume: Math.max(0, Math.floor(cumulative))
            };
          }
        }
        return { ...prev, [quote.symbol]: seed };
      }
      const cumulative = typeof quote.volume === "number" && Number.isFinite(quote.volume) && quote.volume >= 0 ? quote.volume : undefined;
      if (last && bucket <= last.time) {
        const completedSum = existing.filter((c) => c.time < bucket).reduce((s, c) => s + (c.volume || 0), 0);
        const intradayVol =
          cumulative !== undefined ? Math.max(0, Math.floor(cumulative - completedSum)) : (last.volume || 0);
        const updated: ChartCandle = {
          ...last,
          high: Math.max(last.high, price),
          low: Math.min(last.low, price),
          close: price,
          volume: intradayVol
        };
        return { ...prev, [quote.symbol]: [...existing.slice(0, -1), updated] };
      }
      const completedSum = existing.filter((c) => c.time < bucket).reduce((s, c) => s + (c.volume || 0), 0);
      const intradayVol =
        cumulative !== undefined ? Math.max(0, Math.floor(cumulative - completedSum)) : (quote.volume || 0);
      const candle: ChartCandle = {
        time: bucket,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: intradayVol
      };
      return { ...prev, [quote.symbol]: [...existing.slice(-299), candle] };
    });
  }, [mounted]);

  const handleMarketStatus = useCallback((payload: MarketStatusInfo | MarketStatusEvent) => {
    if (!mounted) return;
    const next =
      payload && typeof payload === "object" && "marketStatus" in payload
        ? (payload as MarketStatusEvent).marketStatus ?? null
        : (payload as MarketStatusInfo);
    setMarketStatus(next);
  }, [mounted]);

  const handleConnectionStatus = useCallback((payload: ConnectionStatusEvent) => {
    if (!mounted) return;
    setConnectionState(payload.state);
  }, [mounted]);

  const handleStockError = useCallback((payload: StockErrorEvent) => {
    if (!mounted) return;
    setDashboardError(payload.code + ": " + payload.message);
  }, [mounted]);

  const handleConnectError = useCallback((err: Error) => {
    if (!mounted) return;
    console.error("Socket connect_error", err);
    setRetryCount((c) => c + 1);
    const detail = (err as { data?: unknown }).data;
    setDashboardError(
      "Socket connection error: " + err.message + (detail ? ` (${JSON.stringify(detail)})` : "")
    );
  }, [mounted]);

  const subscribe = useCallback(() => {
    if (!mounted || pageSymbols.length === 0) return;
    socketRef.current?.emit(
      "stock:subscribe",
      { instruments: pageSymbols.map((symbol) => ({ symbol, exchange: NSE_EXCHANGE })) },
      (ack: SubscribedAck) => {
        if (!mounted) return;
        if (!ack.ok) {
          setDashboardError(ack.error?.message ?? "Market subscription failed");
        }
      }
    );
  }, [pageSymbols, mounted]);

  const bootstrap = useCallback(() => {
    if (!mounted) return;
    const socket = io(SOCKET_URL, {
      path: "/socket.io",
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 15000
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      if (!mounted) return;
      setConnectionState("connected");
      subscribe();
    });
    socket.on("stock:subscribed", handleSubscribed);
    socket.on("stock:update", handleUpdate);
    socket.on("market:status", handleMarketStatus);
    socket.on("connection:status", handleConnectionStatus);
    socket.on("stock:error", handleStockError);
    socket.on("connect_error", handleConnectError);
    socket.on("disconnect", (reason) => {
      if (!mounted) return;
      console.warn("socket disconnect", reason);
      setConnectionState("disconnected");
    });
    socket.io.on("reconnect_attempt", (n) => console.warn("socket reconnect_attempt", n));
    socket.io.on("reconnect_error", (e) => console.warn("socket reconnect_error", e));
    socket.io.on("reconnect_failed", () => console.error("socket reconnect_failed"));
  }, [subscribe, handleSubscribed, handleUpdate, handleMarketStatus, handleConnectionStatus, handleStockError, handleConnectError, mounted]);

  const retrySocket = useCallback(() => {
    if (!mounted) return;
    setDashboardError(null);
    setRetryCount(0);
    socketRef.current?.disconnect();
    socketRef.current = null;
    bootstrap();
  }, [bootstrap, mounted]);

  useEffect(() => {
    if (!mounted || !isAuthenticated) return;
    bootstrap();
    return () => {
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [bootstrap, mounted, isAuthenticated]);

  useEffect(() => {
    let disposed = false;
    const load = () => {
      if (!mounted || disposed) return;
      fetch("/api/config", { credentials: "include", cache: "no-store" })
        .then(async (res) => (res.ok ? ((await res.json()) as MarketConfig) : null))
        .then((data) => {
          if (disposed || !mounted || !data) return;
          setConfig(data);
          setMarketStatus(data.marketStatus);
        })
        .catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    const timer = setInterval(load, 15000);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mounted]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || connectionState !== "connected") return;
    const keys = instruments.map((i) => i.providerInstrumentId).filter((k): k is string => Boolean(k));
    if (keys.length > 0) {
      socket.emit("stock:unsubscribe", { keys });
    }
    setInstruments([]);
    setQuotes([]);
    setHoverPrices({});
    setTimeout(() => {
      if (socketRef.current && socketRef.current.connected && mounted) {
        subscribe();
      }
    }, 100);
  }, [activePage, connectionState, subscribe, mounted]);

  const rows = useMemo(() => {
    const result: Array<{ instrument: SubscribedInstrument; quote: Quote }> = [];
    for (const instrument of instruments) {
      const quote = quoteFor(quotes, instrument);
      if (quote) {
        result.push({ instrument, quote });
      }
    }
    return result;
  }, [instruments, quotes]);

  const sorted = useMemo(() => {
    const pageOrder = new Map(pageSymbols.map((symbol, i) => [symbol, i]));
    return Array.from(rows)
      .filter((r) => pageOrder.has(r.instrument.symbol))
      .sort((a, b) => {
        const aChange = Number(a.quote.changePercent ?? 0);
        const bChange = Number(b.quote.changePercent ?? 0);
        if (bChange !== aChange) return bChange - aChange;
        return (pageOrder.get(a.instrument.symbol) ?? 0) - (pageOrder.get(a.instrument.symbol) ?? 0);
      })
      .map((row, index) => ({
        ...row,
        serial: (pageOrder.get(row.instrument.symbol) ?? index) + 1
      }));
  }, [rows, pageSymbols]);

  const staleMs = config?.staleQuoteMs ?? 45000;
  const staleQuotes = sorted.filter(
    ({ quote }) =>
      config?.mode !== "demo" &&
      Boolean(marketStatus?.isOpen) &&
      Date.now() - quote.receivedAt > staleMs
  ).length;

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-brand">
          <svg className="app-logo" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect width="32" height="32" rx="8" fill="#0ea5e9"/>
            <path d="M8 8l8 8 16-16" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="16" cy="16" r="3" fill="white" opacity="0.9"/>
          </svg>
          <h1 className="app-title">TickerDeck</h1>
        </div>
        <p className="app-subtitle">Real-time NSE market monitor</p>
      </header>
      {config?.demoWarning ? <div className="notice warning">{config.demoWarning}</div> : null}

      <div className="logged-in-bar">
        <div className="user-info">
          {userEmail || "User"} · {config?.mode === "demo" ? "Demo mode" : "Live"}
        </div>
        <button type="button" className="logout-btn" onClick={handleLogout}>
          Logout
        </button>
      </div>

      <div className="panel topbar-compact">
        <div className="live-preview topbar-live">
          <span
            className="live-dot"
            style={{
              backgroundColor: marketStatus?.isOpen ? "#22c55e" : "#ef4444",
              boxShadow: marketStatus?.isOpen ? "0 0 8px #22c55e" : "0 0 8px #ef4444"
            }}
          />
          <strong>
            {marketStatus?.isOpen ? "LIVE" : "CLOSED"}
          </strong>
          <span className="live-ongoing">
            {marketStatus?.phase ? marketStatus.phase.replace("_", " ").toUpperCase() : "CLOSED"}
          </span>
          <span className="live-clock">{new Date(nowMs).toLocaleTimeString("en-IN", { hour12: false })} IST</span>
          <span className="live-count">{sorted.length}/{pageSymbols.length} NSE instruments</span>
          {staleQuotes > 0 ? (
            <span className="live-stale">{staleQuotes} stale</span>
          ) : null}
          {lastSyncedAt ? (
            <span className="live-synced">
              Last synced: {new Date(lastSyncedAt).toLocaleTimeString("en-IN", { hour12: false })}
            </span>
          ) : null}
        </div>
        <div className="page-buttons">
          {PAGES.map((_, i) => (
            <button key={i} type="button" className={i === activePage ? "chart-toggle active" : "chart-toggle"} onClick={() => setPage(i)}>
              {i + 1}
            </button>
          ))}
        </div>
        {!marketStatus?.isOpen && connectionState !== "connected" ? (
          <button type="button" className="retry-btn" onClick={retrySocket}>
            🔄 Retry Connection
          </button>
        ) : null}
      </div>

      {dashboardError ? <div className="error">{dashboardError}</div> : null}

      <div className="cards-grid">
      {sorted.length === 0 ? (
        <div className="empty-state">
          Waiting for market data...
          {config?.mode === "demo" && <span> Demo data is simulated.</span>}
        </div>
      ) : null}
      {sorted.map(({ instrument, quote, serial }) => {
        const baseline = Number(quote.previousClose ?? quote.open ?? quote.price ?? 0);
        const hoverPrice = hoverPrices[instrument.symbol];
        const displayPrice = hoverPrice ?? Number(quote.price ?? 0);
        const change = displayPrice - baseline;
        const changePercent = baseline ? (change / baseline) * 100 : 0;
        const candlesForInstrument = candles[instrument.symbol] ?? [];
        const ageSeconds = Math.max(0, Math.round((nowMs - quote.receivedAt) / 1000));
        const isStale =
          config?.mode !== "demo" &&
          Boolean(marketStatus?.isOpen) &&
          nowMs - quote.receivedAt > staleMs;
        const hc = hoverCandles[instrument.symbol] ?? null;
        return (
          <div className="panel chart-card" key={quote.instrumentKey}>
            <div className="card-header">
              <div className="card-title">
                <span className="rank">#{serial}</span>
                <strong>{instrument.symbol}</strong>
                {isStale ? <span className="stale-badge">STALE {ageSeconds}s</span> : null}
              </div>
              <div className="card-price">
                <span className="last-price">{displayPrice.toFixed(2)}</span>
                <span className="percent-badge" style={{ color: changePercent >= 0 ? "#22c55e" : "#ef4444", background: changePercent >= 0 ? "rgba(34,197,94,0.12)" : "rgba(239,68,68,0.12)" }}>
                  {changePercent >= 0 ? "+" : ""}{changePercent.toFixed(2)}%
                </span>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 6, alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" className={chartType === "candle" ? "chart-toggle active" : "chart-toggle"} onClick={() => setChartType("candle")}>Candlestick</button>
              <button type="button" className={chartType === "line" ? "chart-toggle active" : "chart-toggle"} onClick={() => setChartType("line")}>Line</button>
              <button type="button" className={showVolume ? "chart-toggle active" : "chart-toggle"} onClick={() => setShowVolume((v) => !v)}>Volume</button>
            </div>
            {(() => {
              const showCandle = hc ?? (candlesForInstrument.length > 0 ? candlesForInstrument[candlesForInstrument.length - 1] : null);
              if (showCandle) {
                return (
                  <div className="ohlc-legend" style={{ width: "100%", textAlign: "center", fontSize: 11, color: hc ? "#cbd5e1" : "#94a3b8", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", whiteSpace: "nowrap", marginBottom: 6 }}>
                    O {showCandle.open.toFixed(2)}  H {showCandle.high.toFixed(2)}  L {showCandle.low.toFixed(2)}  C {showCandle.close.toFixed(2)}  Vol {formatVol(Number(showCandle.volume || 0))}
                  </div>
                );
              }
              return <div style={{ width: "100%", textAlign: "center", fontSize: 11, color: "#64748b", whiteSpace: "nowrap", marginBottom: 6 }}>Hover chart for OHLCV</div>;
            })()}
            {candlesForInstrument.length > 0 ? (
              <div style={{ width: "100%", height: 320 }}>
                {chartType === "candle" ? (
                  <CandlestickChart
                    candles={candlesForInstrument}
                    showVolume={showVolume}
                    onHoverPrice={(price) => setHoverPrices((prev) => ({ ...prev, [instrument.symbol]: price }))}
                    onHoverCandle={(candle) => setHoverCandles((prev) => ({ ...prev, [instrument.symbol]: candle }))}
                  />
                ) : (
                  <LineChart
                    candles={candlesForInstrument}
                    showVolume={showVolume}
                    gradientId={`area-${instrument.symbol}`}
                    onHoverPrice={(price) => setHoverPrices((prev) => ({ ...prev, [instrument.symbol]: price }))}
                    onHoverCandle={(candle) => setHoverCandles((prev) => ({ ...prev, [instrument.symbol]: candle }))}
                  />
                )}
              </div>
            ) : (
              <div className="muted">Loading chart...</div>
            )}
          </div>
        );
      })}
      </div>
    </div>
  );
}
