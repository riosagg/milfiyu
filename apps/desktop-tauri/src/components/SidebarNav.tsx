import type { NavItem, ScreenId } from "../types/ui";
import { ShellIcon } from "./ShellIcons";

type SidebarNavProps = {
  activeScreen: ScreenId;
  collapsed?: boolean;
  items: NavItem[];
  onNavigate: (screen: ScreenId) => void;
};

export function SidebarNav({ activeScreen, collapsed = false, items, onNavigate }: SidebarNavProps) {
  let currentGroup = "";

  return (
    <nav className="nav">
      {items.map((screen) => {
        const showGroup = screen.group !== currentGroup;
        currentGroup = screen.group;

        return (
          <div className="nav-item-block" key={screen.id}>
            {showGroup ? <div className="nav-section-label">{collapsed ? screen.group.slice(0, 1) : screen.group}</div> : null}
            <button
              className={`nav-button ${activeScreen === screen.id ? "active" : ""}`}
              onClick={() => onNavigate(screen.id)}
              title={screen.label}
              type="button"
            >
              <span className="nav-icon" aria-hidden="true">
                <ShellIcon name={screen.icon} />
              </span>
              <span className="nav-text">{screen.label}</span>
            </button>
          </div>
        );
      })}
    </nav>
  );
}
