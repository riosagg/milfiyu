import type { CoreProjectDto } from "../api/coreClient";
import { useI18n, type I18nKey } from "../i18n";
import type { CoreConnectionStatus, NavItem, ScreenId } from "../types/ui";
import { StatusBadge } from "./StatusBadge";

type TopBarProps = {
  activeScreen: ScreenId;
  coreStatus: CoreConnectionStatus;
  currentProject: CoreProjectDto | null;
  navItems: NavItem[];
  onNavigate: (screen: ScreenId) => void;
};

const coreStatusKeys: Record<CoreConnectionStatus, I18nKey> = {
  initializing: "topbar.core.initializing",
  unchecked: "topbar.core.unchecked",
  connected: "topbar.core.connected",
  disconnected: "topbar.core.disconnected",
  unauthorized: "topbar.core.unauthorized",
  unavailable: "topbar.core.unavailable",
  error: "topbar.core.error"
};

export function TopBar({ activeScreen, coreStatus, currentProject, navItems, onNavigate }: TopBarProps) {
  const { t } = useI18n();
  const screenLabel = navItems.find((screen) => screen.id === activeScreen)?.label ?? "";
  const title = currentProject?.displayName ?? t("topbar.noProject");
  const meta = currentProject
    ? `${currentProject.sourceLanguage} -> ${currentProject.targetLanguage} / ${screenLabel}`
    : screenLabel;

  return (
    <header className="topbar">
      <div className="project-line">
        <div className="project-title">{title}</div>
        <div className="project-meta">{meta}</div>
        {currentProject ? <StatusBadge status="confirmed" /> : null}
      </div>
      <div className="top-actions">
        <span className={`connection-pill connection-${coreStatus}`}>{t(coreStatusKeys[coreStatus])}</span>
        <button onClick={() => onNavigate("appSettings")} type="button">
          {t("topbar.settings")}
        </button>
        <button onClick={() => onNavigate("settings")} type="button">
          {t("topbar.apiSettings")}
        </button>
        <button className="primary-button" onClick={() => onNavigate("review")} type="button">
          {t("topbar.startTranslation")}
        </button>
      </div>
    </header>
  );
}
