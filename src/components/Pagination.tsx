import React, { useMemo } from 'react';
import { useIntlayer } from 'react-intlayer';

import { Select } from './Select';
import { IconChevronDoubleLeft, IconChevronDoubleRight, IconChevronLeft, IconChevronRight } from '../ui/Icons';

import '@/css/Pagination.css';

export interface PaginationProps {
    currentPage: number;
    pageSize: number;
    totalItems: number;
    pageSizeOptions?: number[];
    onPageChange: (page: number) => void;
    onPageSizeChange: (size: number) => void;
}

export const Pagination: React.FC<PaginationProps> = ({
    currentPage,
    pageSize,
    totalItems,
    pageSizeOptions = [10, 25, 50, 100],
    onPageChange,
    onPageSizeChange
}) => {
    const { 
      rowsLabel, rangeOf,
      firstPageTitle, prevPageTitle, nextPageTitle, lastPageTitle
    } = useIntlayer("search");

    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

    const goToPage = (page: number) => {
        const next = Math.max(1, Math.min(page, totalPages));
        onPageChange(next);
    };

    // Генерация списка номеров страниц с многоточием (для тысяч записей)
    const pageNumbers = useMemo(() => {
        const pages: (number | 'ellipsis-left' | 'ellipsis-right')[] = [];
        if (totalPages <= 7) {
            for (let i = 1; i <= totalPages; i++) pages.push(i);
            return pages;
        }

        pages.push(1);
        if (safeCurrentPage > 3) {
            pages.push('ellipsis-left');
        }

        const start = Math.max(2, safeCurrentPage - 1);
        const end = Math.min(totalPages - 1, safeCurrentPage + 1);

        for (let i = start; i <= end; i++) {
            pages.push(i);
        }

        if (safeCurrentPage < totalPages - 2) {
            pages.push('ellipsis-right');
        }
        pages.push(totalPages);

        return pages;
    }, [safeCurrentPage, totalPages]);

    const rangeStart = totalItems === 0 ? 0 : (safeCurrentPage - 1) * pageSize + 1;
    const rangeEnd = Math.min(safeCurrentPage * pageSize, totalItems);

    return (
        <div className="Pagination">
            <div className="page-size">
                <label htmlFor="page-size-select">{rowsLabel}</label>
                <Select
                    selectedOption={pageSize}
                    options={pageSizeOptions.map((size) => ({ value: size, name: size.toString() }))}
                    onChange={(value) => onPageSizeChange(Number(value))}
                />
                <span className="range">
                    {rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()} {rangeOf} {totalItems.toLocaleString()}
                </span>
            </div>

            <div className="controls">
                <button
                    type="button"
                    className="btn nav"
                    disabled={safeCurrentPage <= 1}
                    onClick={() => goToPage(1)}
                    title={firstPageTitle}
                >
                    <IconChevronDoubleLeft />
                </button>
                <button
                    type="button"
                    className="btn nav"
                    disabled={safeCurrentPage <= 1}
                    onClick={() => goToPage(safeCurrentPage - 1)}
                    title={prevPageTitle}
                >
                    <IconChevronLeft />
                </button>

                {pageNumbers.map((item) => {
                    if (typeof item === 'string') {
                        return (
                            <span key={item} className="ellipsis">
                                …
                            </span>
                        );
                    }
                    return (
                        <button
                            key={item}
                            type="button"
                            className={`btn ${safeCurrentPage === item ? 'active' : ''}`}
                            onClick={() => goToPage(item)}
                            aria-current={safeCurrentPage === item ? 'page' : undefined}
                        >
                            {item.toLocaleString()}
                        </button>
                    );
                })}

                <button
                    type="button"
                    className="btn nav"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => goToPage(safeCurrentPage + 1)}
                    title={nextPageTitle}
                >
                    <IconChevronRight />
                </button>
                <button
                    type="button"
                    className="btn nav"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => goToPage(totalPages)}
                    title={lastPageTitle}
                >
                    <IconChevronDoubleRight />
                </button>
            </div>
        </div>
    );
};
