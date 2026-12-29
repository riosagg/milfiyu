type TagChipsProps = {
  tags: string[];
};

export function TagChips({ tags }: TagChipsProps) {
  if (tags.length === 0) {
    return <span className="muted">-</span>;
  }

  return (
    <>
      {tags.map((tag) => (
        <span className="tag-chip" key={tag}>
          {tag}
        </span>
      ))}
    </>
  );
}
