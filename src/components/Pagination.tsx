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

    // Генерация строго 7 слотов при totalPages > 7 и обработка граничных случаев (1, 2, <= 7 страниц)
    const pageNumbers = useMemo(() => {
        const pages: (number | 'ellipsis-left' | 'ellipsis-right')[] = [];

        if (totalPages <= 7) {
            for (let i = 1; i <= totalPages; i++) {
                pages.push(i);
            }
            return pages;
        }

        if (safeCurrentPage <= 4) {
            return [1, 2, 3, 4, 5, 'ellipsis-right', totalPages];
        }

        if (safeCurrentPage >= totalPages - 3) {
            return [
                1,
                'ellipsis-left',
                totalPages - 4,
                totalPages - 3,
                totalPages - 2,
                totalPages - 1,
                totalPages
            ];
        }

        return [
            1,
            'ellipsis-left',
            safeCurrentPage - 1,
            safeCurrentPage,
            safeCurrentPage + 1,
            'ellipsis-right',
            totalPages
        ];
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
