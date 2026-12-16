import { Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, NavLink, useLocation } from "react-router";

import { useTheme } from "~/hooks/use-theme";
import { toggleTheme } from "~/lib/theme";
import { cn } from "~/lib/utils";

const NAV = [
  { to: "/", label: "Seat map", end: true },
  { to: "/contribute", label: "Contribute", end: false },
  { to: "/contributors", label: "Contributors", end: false },
];

function ThemeToggle() {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";

  return (
    <button
      type="button"
      className="icon-btn theme-toggle"
      onClick={toggleTheme}
      aria-label={`Theme: ${theme}. Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      <HugeiconsIcon
        icon={theme === "dark" ? Moon02Icon : Sun03Icon}
        size={18}
        aria-hidden
      />
    </button>
  );
}

function SiteHeader() {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link to="/" className="brand" aria-label="Seat views — seat map">
          <img
            src="/logo.png"
            alt=""
            width={30}
            height={30}
            className="brand-logo"
          />
          <span className="brand-text">
            <strong>Seat views</strong>
            <small>Bukit Jalil Stadium</small>
          </span>
        </Link>

        <nav className="topnav" aria-label="Main">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn("topnav-link", isActive && "is-active")
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <ThemeToggle />
      </div>
    </header>
  );
}

/**
 * The chrome every page shares: a compact Concourse app bar with the brand,
 * the three top-level destinations and the light/dark toggle. The home fills
 * the viewport between the bar and its own mobile tab bar; other pages scroll
 * normally.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const singleViewport = pathname === "/";

  return (
    <div
      className={cn(
        "flex min-h-dvh flex-col",
        singleViewport && "h-dvh overflow-hidden",
      )}
    >
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SiteHeader />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

export function PageContainer({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <main
      id="main"
      className={cn("mx-auto w-full max-w-[1400px] px-4 py-6 md:py-8", className)}
    >
      {children}
    </main>
  );
}
