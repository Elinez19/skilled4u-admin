"use client";

import { useMemo, useState } from "react";

export interface UseTablePaginationOptions {
  pageSize?: number;
}

export interface UseTablePaginationReturn<T> {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  paginatedItems: T[];
  setPage: (nextPage: number) => void;
  nextPage: () => void;
  prevPage: () => void;
}

export function useTablePagination<T>(
  items: ReadonlyArray<T>,
  options: UseTablePaginationOptions = {}
): UseTablePaginationReturn<T> {
  const pageSize = options.pageSize ?? 8;
  const [rawPage, setRawPage] = useState(1);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(Math.max(1, rawPage), totalPages);

  const startIndex = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIndex = Math.min(page * pageSize, totalItems);

  const paginatedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, page, pageSize]);

  const setPage = (next: number) => {
    setRawPage(Math.min(Math.max(1, next), totalPages));
  };

  return {
    page,
    pageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
    nextPage: () => setPage(page + 1),
    prevPage: () => setPage(page - 1),
  };
}
