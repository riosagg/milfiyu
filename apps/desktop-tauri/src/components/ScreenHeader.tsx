import type { ReactNode } from "react";

type ScreenHeaderProps = {
  title: string;
  copy: string;
  actions?: ReactNode;
};

export function ScreenHeader({ title, copy, actions }: ScreenHeaderProps) {
  return (
    <div className="screen-header">
      <div>
        <h1 className="screen-title">{title}</h1>
        <p className="screen-copy">{copy}</p>
      </div>
      {actions ? <div className="toolbar">{actions}</div> : null}
    </div>
  );
}
