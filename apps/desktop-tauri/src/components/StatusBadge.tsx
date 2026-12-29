import { useI18n, type I18nKey } from "../i18n";
import type { StatusKey } from "../types/ui";

type StatusBadgeProps = {
  status: StatusKey;
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const { t } = useI18n();

  return <span className={`status-badge status-${status}`}>{t(statusLabelKeys[status])}</span>;
}

const statusLabelKeys: Record<StatusKey, I18nKey> = {
  unset: "status.unset",
  ai: "status.ai",
  confirmed: "status.confirmed",
  review: "status.review",
  translated: "status.translated",
  issue: "status.issue",
  inherited: "status.inherited",
  override: "status.override"
};
