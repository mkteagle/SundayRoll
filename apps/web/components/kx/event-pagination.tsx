export const EVENT_PAGE_SIZE = 12;

export function EventPagination({ page, count, onChange }: { page: number; count: number; onChange: (page: number) => void }) {
  const pages = Math.ceil(count / EVENT_PAGE_SIZE);
  if (pages <= 1) return null;

  return (
    <nav className="kx-event-pagination" aria-label="Event pages">
      <button className="kx-button" disabled={page <= 0} onClick={() => onChange(page - 1)}>Previous</button>
      <span role="status">Page {page + 1} of {pages}</span>
      <button className="kx-button" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>Next</button>
    </nav>
  );
}
