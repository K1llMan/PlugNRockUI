import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { FlyoutContainer } from './FlyoutContainer';
import { Pagination } from './Pagination';
import { IconClose, IconSearch } from '../ui/Icons';
import { TauriContext } from '../core/tauri/tauriContext';
import type { SongMeta } from '../types';

import '@/css/Search.css';

// Компактное представление мок-данных: [артист, название, альбом, год, длительность (сек), обложка]
const MOCK_RAW: [string, string, string, number, number, boolean][] = [
    ['Funeral For A Friend', "This Year's Most Open Heartbreak", 'Seven Ways to Scream Your Name', 2000, 174, true],
    ['Der Weg Einer Freiheit', 'Am Rande der Dunkelheit', 'Noktvrn', 2001, 498, false],
    ['Scorpions', 'Pictured Life', 'Virgin Killer', 2010, 203, false],
    ['Machine Head', 'SLAUGHTER THE MARTYR', 'ØF KINGDØM AND CRØWN', 1967, 628, true],
    ['King Gnu', 'SPECIALZ', 'SPECIALZ (Single)', 2000, 239, false],
    ['Weezer', 'Anonymous', 'Everything Will Be Alright In The End', 2000, 199, false],
    ['Deicide', 'Seal The Tomb Below', 'Overtures of Blasphemy', 2000, 177, false],
    ['Nickelback', "Savin' Me", 'All The Right Reasons', 2000, 222, true],
    ['Necrophagist', 'Fermented Offal Discharge', 'Onset of Putrefaction', 2000, 299, false],
    ['Omoi', 'Greenlights Serenade', 'Hatsune Miku Magical Mirai 2018', 2000, 255, true],
    ['Militarie Gun', "Ain't No Flowers", 'All Roads Lead To The Gun', 2000, 123, false],
    ['Dying Wish', 'Lost In The Fall', 'Symptoms Of Survival', 2000, 244, true],
    ['Big Star', 'The Ballad of El Goodo', '#1 Record', 2000, 268, false],
    ['Utsu-P', 'RRRRafflesia', 'HAPPYPILLS', 2000, 194, false],
];

const MOCK_SONGS: SongMeta[] = MOCK_RAW.map(([artist, title, album, year, duration, cover]) => ({
    title,
    artist,
    album,
    year,
    duration,
    cover,
    pack: `${artist} - ${title}`.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''),
    note_offset_ms: 0,
}));

const formatDuration = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

type SortField = 'artist' | 'title' | 'album' | 'year' | 'duration';
type SortOrder = 'asc' | 'desc';

export interface SearchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onSelect'> {
    show?: boolean;
    onShowChange?: (show: boolean) => void;
    items?: SongMeta[];
    initialPageSize?: number;
    pageSizeOptions?: number[];
    onSelectSong?: (song: SongMeta) => void;
}

export const Search: React.FC<SearchProps> = ({
    show,
    onShowChange,
    items: itemsProp,
    initialPageSize = 10,
    pageSizeOptions = [10, 25, 50, 100],
    onSelectSong,
    placeholder,
    ...inputProps
}) => {
    const {
        searchPlaceholder, clearTitle, foundLabel,
        colArtist, colTitle, colAlbum, colYear, colDuration, emptyResults
    } = useIntlayer('search');

    const [internalShow, setInternalShow] = useState(Boolean(show));
    const [query, setQuery] = useState('');

    const [sortField, setSortField] = useState<SortField>('title');
    const [sortOrder, setSortOrder] = useState<SortOrder>('asc');

    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(initialPageSize);

    // Режим БД: null — загрузка, true — данные из БД, false — fallback на моки
    const [dbMode, setDbMode] = useState<boolean | null>(null);
    const [dbResult, setDbResult] = useState<{ items: SongMeta[]; total: number }>({ items: [], total: 0 });

    // При монтировании проверяем, есть ли данные в локальной БД
    useEffect(() => {
        if (itemsProp !== undefined) return;
        let cancelled = false;
        TauriContext.searchSongs({ page: 1, pageSize: 1, sortField: 'title', sortOrder: 'asc' })
            .then((res) => {
                if (cancelled) return;
                // Если база пуста — используем моковые данные как fallback
                setDbMode(res.total > 0);
            })
            .catch((err) => {
                console.warn('Не удалось загрузить метаданные поиска из БД:', err);
                if (!cancelled) setDbMode(false);
            });
        return () => { cancelled = true; };
    }, [itemsProp]);

    const dbActive = dbMode === true;

    // Локальный источник данных (проп или моки) — используется, когда БД недоступна или пуста
    const localItems = itemsProp ?? MOCK_SONGS;

    const tableBodyRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const isOpen = show !== undefined ? show : internalShow;

    const handleShowChange = (nextShow: boolean) => {
        if (show === undefined) {
            setInternalShow(nextShow);
        }
        onShowChange?.(nextShow);
    };

    const handleSort = (field: SortField) => {
        if (sortField === field) {
            setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
        } else {
            setSortField(field);
            setSortOrder('asc');
        }
        setCurrentPage(1);
    };

    // Фильтрация и сортировка локального набора данных (fallback-режим)
    const filteredAndSortedItems = useMemo(() => {
        const lowerQuery = query.trim().toLowerCase();

        const filtered = localItems.filter((item) => {
            const matchesQuery =
                !lowerQuery ||
                item.artist.toLowerCase().includes(lowerQuery) ||
                item.title.toLowerCase().includes(lowerQuery) ||
                item.album.toLowerCase().includes(lowerQuery);

            return matchesQuery;
        });

        return [...filtered].sort((a, b) => {
            const valA = a[sortField];
            const valB = b[sortField];

            if (typeof valA === 'number' && typeof valB === 'number') {
                return sortOrder === 'asc' ? valA - valB : valB - valA;
            }
            return sortOrder === 'asc'
                ? String(valA).localeCompare(String(valB))
                : String(valB).localeCompare(String(valA));
        });
    }, [localItems, query, sortField, sortOrder]);

    // Расчёт параметров пагинации
    const totalItems = dbActive ? dbResult.total : filteredAndSortedItems.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safeCurrentPage = Math.min(currentPage, totalPages);

    // Поиск с пагинацией на стороне БД (режим БД), с debounce 250 мс
    useEffect(() => {
        if (!dbActive) return;
        let cancelled = false;
        const timer = setTimeout(() => {
            TauriContext.searchSongs({
                query: query.trim() || undefined,
                sortField,
                sortOrder,
                page: safeCurrentPage,
                pageSize,
            })
                .then((res) => {
                    if (cancelled) return;
                    setDbResult({ items: res.items, total: res.total });
                })
                .catch((err) => console.warn('Ошибка поиска:', err));
        }, 250);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [dbActive, query, sortField, sortOrder, safeCurrentPage, pageSize]);

    const paginatedItems = useMemo(() => {
        if (dbActive) return dbResult.items;
        const startIndex = (safeCurrentPage - 1) * pageSize;
        return filteredAndSortedItems.slice(startIndex, startIndex + pageSize);
    }, [dbActive, dbResult.items, filteredAndSortedItems, safeCurrentPage, pageSize]);

    // Сброс на первую страницу при изменении фильтров
    useEffect(() => {
        setCurrentPage(1);
    }, [query, pageSize]);

    // Прокрутка тела таблицы вверх при переключении страницы
    const handlePageChange = (page: number) => {
        setCurrentPage(page);
        if (tableBodyRef.current) {
            tableBodyRef.current.scrollTop = 0;
        }
    };

    useEffect(() => {
        if (show)
            inputRef.current?.focus();
    }, [show])

    const renderSortIndicator = (field: SortField) => {
        if (sortField !== field) return <span className="sort-icon inactive">⇅</span>;
        return <span className="sort-icon active">{sortOrder === 'asc' ? '▲' : '▼'}</span>;
    };

    const searchInput = (
        <div
            className="input-wrapper"
            onClick={(e) => {
                if (isOpen) e.stopPropagation();
            }}
        >
            <span className="search-icon" aria-hidden="true">
                <IconSearch />
            </span>
            <input
                ref={inputRef}
                type="text"
                className="search-input"
                value={query}
                placeholder={placeholder ?? searchPlaceholder}
                onFocus={() => handleShowChange(true)}
                onChange={(e) => {
                    setQuery(e.target.value);
                    if (!isOpen) handleShowChange(true);
                }}
                {...inputProps}
            />
            {query && (
                <button
                    type="button"
                    className="search-clear-btn"
                    onClick={() => setQuery('')}
                    title={clearTitle}
                >
                    <IconClose />
                </button>
            )}
        </div>
    );

    const searchFlyout = (
        <div className="container">
            {/* Панель результатов */}
            <div className="filters">
                <div className="results-count">
                    {foundLabel} <strong>{totalItems.toLocaleString()}</strong>
                </div>
            </div>

            {/* Шапка Flex-таблицы */}
            <div className="header" role="row">
                <div className="cell col-artist sortable" onClick={() => handleSort('artist')}>
                    {colArtist} {renderSortIndicator('artist')}
                </div>
                <div className="cell col-title sortable" onClick={() => handleSort('title')}>
                    {colTitle} {renderSortIndicator('title')}
                </div>
                <div className="cell col-album sortable" onClick={() => handleSort('album')}>
                    {colAlbum} {renderSortIndicator('album')}
                </div>
                <div className="cell col-year sortable" onClick={() => handleSort('year')}>
                    {colYear} {renderSortIndicator('year')}
                </div>                
                <div className="cell col-duration sortable" onClick={() => handleSort('duration')}>
                    {colDuration} {renderSortIndicator('duration')}
                </div>
            </div>

            {/* Тело Flex-таблицы */}
            <div ref={tableBodyRef} className="body" role="rowgroup">
                {paginatedItems.length === 0 ? (
                    <div className="empty">{emptyResults}</div>
                ) : (
                    paginatedItems.map((song) => (
                        <div
                            key={song.pack}
                            className="row"
                            role="row"
                            onClick={() => {
                                onSelectSong?.(song);
                                handleShowChange(false);
                            }}
                        >
                            <div className="cell col-artist" title={song.artist}>
                                {song.artist}
                            </div>
                            <div className="cell col-title" title={song.title}>
                                {song.title}
                            </div>
                            <div className="cell col-album" title={song.album}>
                                {song.album}
                            </div>
                            <div className="cell col-year" title={song.year.toString()}>
                                {song.year}
                            </div>                            
                            <div className="cell col-duration">{formatDuration(song.duration)}</div>
                        </div>
                    ))
                )}
            </div>

            <Pagination
                currentPage={safeCurrentPage}
                pageSize={pageSize}
                totalItems={totalItems}
                pageSizeOptions={pageSizeOptions}
                onPageChange={handlePageChange}
                onPageSizeChange={setPageSize}
            />
        </div>
    );

    return (
        <div className="Search">
            <FlyoutContainer
                show={isOpen}
                align='center'
                component={searchInput}
                flyout={searchFlyout}
                onShowChange={handleShowChange}
            />
        </div>
    );
};
