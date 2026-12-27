import { lazy, Suspense, useMemo, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Activity, Coins, Gauge, Home, KeyRound, Lightbulb, Zap } from "lucide-react";
import { AppShell, SiteNav, TourProvider, matchesPath, useAppShell, useDebugLog, type SiteNavClassNames } from "@tollbooth-dpyc/web/react";
import { tours } from "./lib/tours.ts";
import Overview from "./pages/Overview.tsx";
import SignIn from "./pages/SignIn.tsx";
import Sla from "./pages/Sla.tsx";
import { useT } from "./i18n/index.ts";
import { NostrWatchCredit } from "./components/NostrWatchLink.tsx";

const UsageHub = lazy(() => import("./pages/UsageHub.tsx"));
const Keys = lazy(() => import("./pages/Keys.tsx"));
const Speedometer = lazy(() => import("./pages/Speedometer.tsx"));
const WalletPage = lazy(() => import("./pages/Wallet.tsx"));
const Profile = lazy(() => import("./pages/Profile.tsx"));
const Prices = lazy(() => import("./pages/Prices.tsx"));
const UseCases = lazy(() => import("./pages/UseCases.tsx"));

const NAV: SiteNavClassNames = {
  root: "flex flex-wrap items-center gap-2",
  nav: "relative min-w-0 flex-1",
  list: "flex flex-wrap items-center gap-1",
  item: "chip",
  active: "chip chip-on",
  toggle: "chip",
  menu: "absolute left-0 right-0 top-full z-40 mt-1 rounded-xl border border-[var(--tb-line)] bg-[var(--tb-surface)] p-2 shadow-lg",
  menuItem: "chip w-full justify-start",
  menuItemActive: "chip chip-on w-full justify-start",
  end: "ml-auto flex flex-nowrap items-center gap-2",
  account: "relative",
  accountButton: "rounded-full",
  accountMenu:
    "absolute right-0 top-full z-40 mt-1 w-56 overflow-hidden rounded-xl border border-[var(--tb-line)] bg-[var(--tb-surface)] shadow-lg",
  accountHeader: "border-b border-[var(--tb-line)] px-3 py-2",
  accountHeading: "text-xs text-[var(--tb-muted)]",
  accountNpub: "break-all font-mono text-xs",
  accountLink: "block px-3 py-2 text-sm hover:bg-[var(--tb-surface-2)]",
  signOut: "block w-full px-3 py-2 text-left text-sm hover:bg-[var(--tb-surface-2)]",
};

function Brand() {
  const t = useT();
  return (
    <Link to="/" className="mr-2 flex shrink-0 items-center gap-2 font-semibold">
      <Zap size={18} aria-hidden className="text-[var(--tb-accent)]" />
      <span className="whitespace-nowrap">{t("app.brand")}</span>
    </Link>
  );
}

function Nav() {
  const t = useT();
  const { session } = useAppShell();
  const { pathname } = useLocation();
  // Main tabs, the same five for visitors and patrons. Keys and Credits sit on the right, next to the avatar.
  const items = [
    { href: "/", label: t("nav.overview"), icon: <Home size={16} aria-hidden />, end: true },
    { href: "/use-cases", label: t("nav.useCases"), icon: <Lightbulb size={16} aria-hidden /> },
    { href: "/usage", label: t("nav.usageTutorial"), icon: <Zap size={16} aria-hidden /> },
    { href: "/speedometer", label: t("nav.speedometer"), icon: <Gauge size={16} aria-hidden /> },
    { href: "/sla", label: t("nav.sla"), icon: <Activity size={16} aria-hidden /> },
  ];
  const accountLinks = [
    { href: "/keys", label: t("nav.keys"), icon: <KeyRound size={16} aria-hidden /> },
    { href: "/wallet", label: t("nav.wallet"), icon: <Coins size={16} aria-hidden /> },
  ];
  return (
    <header className="border-b border-[var(--tb-line)] bg-[var(--tb-surface)] px-3 py-2 sm:px-4">
      <SiteNav
        brand={<Brand />}
        items={items}
        isActive={(href, item) =>
          matchesPath(pathname, href, item.end) || (href === "/usage" && matchesPath(pathname, "/guide"))
        }
        renderLink={({ href, children, ...rest }) => (
          <Link to={href} {...rest}>
            {children}
          </Link>
        )}
        collapse="(max-width: 767px)"
        trailing={
          session.signedIn ? (
            <nav aria-label={t("nav.accountPages")} className="account-links" data-testid="account-links">
              {accountLinks.map((item) => {
                const on = matchesPath(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    to={item.href}
                    aria-current={on ? "page" : undefined}
                    className={on ? "chip chip-on" : "chip"}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          ) : (
            <Link to="/signin" className="chip chip-accent">
              {t("nav.signIn")}
            </Link>
          )
        }
        account={
          session.signedIn
            ? { npub: session.npub, links: [{ href: "/profile", label: t("nav.profile") }], onSignOut: session.signOut }
            : undefined
        }
        classNames={NAV}
      />
    </header>
  );
}

function Footer() {
  const t = useT();
  const { status } = useAppShell();
  return (
    <footer className="border-t border-[var(--tb-line)] px-4 py-4 text-center text-xs text-[var(--tb-muted)]">
      <div>
        PerformantRelay v{__APP_VERSION__} · {__BUILD_COMMIT__}
        {status?.version ? ` · MCP ${status.version}` : ""}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <Link to="/guide" className="underline">
          {t("nav.guide")}
        </Link>
        <Link to="/prices" className="underline">
          {t("nav.prices")}
        </Link>
        <Link to="/use-cases" className="underline">
          {t("nav.useCases")}
        </Link>
        <a href="https://github.com/lonniev/performantrelay-mcp" className="underline">
          {t("nav.source")}
        </a>
      </div>
      <div className="mt-1">{t("app.footer")}</div>
      <NostrWatchCredit className="mt-1" />
    </footer>
  );
}

function Guard({ children }: { children: ReactNode }) {
  const { session } = useAppShell();
  return session.signedIn ? children : <Navigate to="/signin" replace />;
}

const SIGNED_IN = [
  ["keys", Keys],
  ["wallet", WalletPage],
  ["profile", Profile],
] as const;

function Site() {
  const t = useT();
  const { session, gate } = useAppShell();
  useDebugLog();
  const shown = useMemo(() => tours(t), [t]);
  return (
    <BrowserRouter>
      <TourProvider tours={shown}>
      <Nav />
      <main className="flex-1">
        <Suspense fallback={<p className="page muted text-sm">{t("app.loading")}</p>}>
          <Routes>
            <Route index element={<Overview signedIn={session.signedIn} />} />
            <Route path="signin" element={session.signedIn ? <Navigate to="/usage" replace /> : <SignIn gate={gate} />} />
            <Route path="sla" element={<Sla />} />
            <Route path="guide" element={<UsageHub tutorial />} />
            <Route path="prices" element={<Prices />} />
            <Route path="use-cases" element={<UseCases />} />
            <Route path="usage" element={<UsageHub />} />
            <Route path="speedometer" element={<Speedometer />} />
            {SIGNED_IN.map(([path, Page]) => (
              <Route
                key={path}
                path={path}
                element={
                  <Guard>
                    <Page />
                  </Guard>
                }
              />
            ))}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
      <Footer />
      </TourProvider>
    </BrowserRouter>
  );
}

export default function App() {
  const t = useT();
  return (
    <AppShell theme="system" gateOptions={{ welcome: t("app.welcome") }} signedOut={() => <Site />}>
      {() => <Site />}
    </AppShell>
  );
}
