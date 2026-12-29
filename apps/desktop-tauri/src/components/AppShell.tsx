import { useState, type ReactNode } from "react";
import type { CoreProjectDto } from "../api/coreClient";
import { useI18n } from "../i18n";
import type { CoreConnectionStatus, NavItem, ScreenId } from "../types/ui";
import { SidebarNav } from "./SidebarNav";
import { BrandMarkIcon } from "./ShellIcons";
import { TopBar } from "./TopBar";

type AppShellProps = {
  activeScreen: ScreenId;
  children: ReactNode;
  coreStatus: CoreConnectionStatus;
  currentProject: CoreProjectDto | null;
  navItems: NavItem[];
  onNavigate: (screen: ScreenId) => void;
};

export function AppShell({ activeScreen, children, coreStatus, currentProject, navItems, onNavigate }: AppShellProps) {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const { t } = useI18n();
  const sidebarToggleLabel = isSidebarCollapsed ? t("app.sidebar.expand") : t("app.sidebar.collapse");

  return (
    <div className={`app-shell ${isSidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <aside className="sidebar">
        <div className="brand" title="MILFIYU">
          <div className="brand-mark" aria-hidden="true">
            <BrandMarkIcon />
          </div>
          <div className="brand-copy">
            <div className="brand-title">MILFIYU</div>
            <div className="brand-subtitle">{t("app.brand.subtitle")}</div>
          </div>
          <button
            aria-label={sidebarToggleLabel}
            className="sidebar-toggle"
            onClick={() => setIsSidebarCollapsed((current) => !current)}
            title={sidebarToggleLabel}
            type="button"
          >
            {isSidebarCollapsed ? "›" : "‹"}
          </button>
        </div>
        <SidebarNav activeScreen={activeScreen} collapsed={isSidebarCollapsed} items={navItems} onNavigate={onNavigate} />
      </aside>
      <section className="main">
        <TopBar
          activeScreen={activeScreen}
          coreStatus={coreStatus}
          currentProject={currentProject}
          navItems={navItems}
          onNavigate={onNavigate}
        />
        <main className="content">
          <div className="screen">{children}</div>
        </main>
      </section>
    </div>
  );
}
