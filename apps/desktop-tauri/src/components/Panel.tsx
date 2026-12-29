import type { ReactNode } from "react";

type PanelProps = {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
};

export function Panel({ title, meta, children }: PanelProps) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title">{title}</div>
        <div>{meta}</div>
      </div>
      <div className="panel-body">{children}</div>
    </section>
  );
}
