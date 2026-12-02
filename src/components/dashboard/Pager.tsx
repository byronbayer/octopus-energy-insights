import React, { useEffect, useState } from 'react';

/** The rows of `rows` on the current page. Goes back to page 1 whenever `rows` changes. */
export const usePaged = <T,>(rows: T[], perPage: number) => {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(rows.length / perPage));
  useEffect(() => setPage(1), [rows, perPage]);
  const current = Math.min(page, totalPages);
  return {
    page: current,
    totalPages,
    setPage,
    visible: rows.slice((current - 1) * perPage, current * perPage),
  };
};

interface PagerProps {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}

const buttonClass =
  'text-slate-500 hover:text-pink-600 disabled:opacity-30 disabled:hover:text-slate-500 font-bold px-2';

/** First, previous, next and last page buttons. Shows nothing when there is only one page. */
const Pager: React.FC<PagerProps> = ({ page, totalPages, onChange }) => {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center space-x-2 bg-white px-4 py-2 rounded-xl shadow-sm border border-slate-100">
      <button onClick={() => onChange(1)} disabled={page === 1} className={buttonClass} aria-label="First page">
        &laquo;
      </button>
      <button onClick={() => onChange(page - 1)} disabled={page === 1} className={buttonClass}>
        &larr; Prev
      </button>
      <div className="text-sm font-semibold text-slate-700 px-2">
        Page {page} of {totalPages}
      </div>
      <button onClick={() => onChange(page + 1)} disabled={page === totalPages} className={buttonClass}>
        Next &rarr;
      </button>
      <button onClick={() => onChange(totalPages)} disabled={page === totalPages} className={buttonClass} aria-label="Last page">
        &raquo;
      </button>
    </div>
  );
};

export default Pager;
