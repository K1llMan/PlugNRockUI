import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { FlyoutContainer } from './FlyoutContainer';
import { Pagination } from './Pagination';
import { Select } from './Select';
import { IconClose, IconSearch } from '../ui/Icons';

import '@/css/Search.css';

export interface SongItem {
    id: string;
    artist: string;
    title: string;
    album: string;
    year: number;
    duration: string;
    durationSec: number;
    tuning: string;
    version: string;
    added: string;
    updated: string;
    arrangements: ('L' | 'R' | 'B' | 'V')[];
    platforms: ('PC' | 'Mac' | 'PS3' | 'Xbox')[];
}

const MOCK_SONGS: SongItem[] = [
    {
        id: '1',
        artist: 'Funeral For A Friend',
        title: "This Year's Most Open Heartbreak",
        album: 'Seven Ways to Scream Your Name',
        year: 2000,
        duration: '2:54',
        durationSec: 174,
        tuning: 'Eb Drop Db',
        version: '1',
        added: '2023-09-03',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '2',
        artist: 'Der Weg Einer Freiheit',
        title: 'Am Rande der Dunkelheit',
        album: 'Noktvrn',
        year: 2001,
        duration: '8:18',
        durationSec: 498,
        tuning: 'Eb Standard',
        version: '1.1',
        added: '2023-08-06',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '3',
        artist: 'Scorpions',
        title: 'Pictured Life',
        album: 'Virgin Killer',
        year: 2010,
        duration: '3:23',
        durationSec: 203,
        tuning: 'E Standard',
        version: '1',
        added: '2023-09-03',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC', 'Mac', 'PS3']
    },
    {
        id: '4',
        artist: 'Machine Head',
        title: 'SLAUGHTER THE MARTYR',
        album: 'ØF KINGDØM AND CRØWN',
        year: 1967,
        duration: '10:28',
        durationSec: 628,
        tuning: 'C# Drop B',
        version: '1.3',
        added: '2023-03-14',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '5',
        artist: 'King Gnu',
        title: 'SPECIALZ',
        album: 'SPECIALZ (Single)',
        year: 2000,
        duration: '3:59',
        durationSec: 239,
        tuning: 'E Standard',
        version: '1',
        added: '2023-09-03',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC']
    },
    {
        id: '6',
        artist: 'Weezer',
        title: 'Anonymous',
        album: 'Everything Will Be Alright In The End',
        year: 2000,
        duration: '3:19',
        durationSec: 199,
        tuning: 'Eb Standard',
        version: '1',
        added: '2023-09-03',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '7',
        artist: 'Deicide',
        title: 'Seal The Tomb Below',
        album: 'Overtures of Blasphemy',
        year: 2000,
        duration: '2:57',
        durationSec: 177,
        tuning: 'C# Standard',
        version: '2',
        added: '2023-03-24',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B'],
        platforms: ['PC']
    },
    {
        id: '8',
        artist: 'Nickelback',
        title: "Savin' Me",
        album: 'All The Right Reasons',
        year: 2000,
        duration: '3:42',
        durationSec: 222,
        tuning: 'C Standard',
        version: '1',
        added: '2023-09-03',
        updated: '2023-09-03',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '9',
        artist: 'Necrophagist',
        title: 'Fermented Offal Discharge',
        album: 'Onset of Putrefaction',
        year: 2000,
        duration: '4:59',
        durationSec: 299,
        tuning: 'D Standard',
        version: '3',
        added: '2023-08-20',
        updated: '2023-09-03',
        arrangements: ['L', 'B'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '10',
        artist: 'Omoi',
        title: 'Greenlights Serenade',
        album: 'Hatsune Miku Magical Mirai 2018',
        year: 2000,
        duration: '4:15',
        durationSec: 255,
        tuning: 'E Standard',
        version: '1.1',
        added: '2023-09-02',
        updated: '2023-09-02',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '11',
        artist: 'Militarie Gun',
        title: "Ain't No Flowers",
        album: 'All Roads Lead To The Gun',
        year: 2000,
        duration: '2:03',
        durationSec: 123,
        tuning: 'E Standard',
        version: '1',
        added: '2023-09-02',
        updated: '2023-09-02',
        arrangements: ['L', 'R', 'B'],
        platforms: ['PC']
    },
    {
        id: '12',
        artist: 'Dying Wish',
        title: 'Lost In The Fall',
        album: 'Symptoms Of Survival',
        year: 2000,
        duration: '4:04',
        durationSec: 244,
        tuning: 'C Drop Bb',
        version: '1',
        added: '2023-09-02',
        updated: '2023-09-02',
        arrangements: ['L', 'R', 'B'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '13',
        artist: 'Big Star',
        title: 'The Ballad of El Goodo',
        album: '#1 Record',
        year: 2000,
        duration: '4:28',
        durationSec: 268,
        tuning: 'E Standard',
        version: '1',
        added: '2023-09-02',
        updated: '2023-09-02',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC', 'Mac']
    },
    {
        id: '14',
        artist: 'Utsu-P',
        title: 'RRRRafflesia',
        album: 'HAPPYPILLS',
        year: 2000,
        duration: '3:14',
        durationSec: 194,
        tuning: 'Eb Standard',
        version: '2',
        added: '2022-10-21',
        updated: '2023-09-02',
        arrangements: ['L', 'R', 'B', 'V'],
        platforms: ['PC']
    }
];

type SortField = 'artist' | 'title' | 'album' | 'year' | 'durationSec' | 'tuning' | 'updated';
type SortOrder = 'asc' | 'desc';

export interface SearchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onSelect'> {
    show?: boolean;
    onShowChange?: (show: boolean) => void;
    items?: SongItem[];
    initialPageSize?: number;
    pageSizeOptions?: number[];
    onSelectSong?: (song: SongItem) => void;
}

export const Search: React.FC<SearchProps> = ({
    show,
    onShowChange,
    items = MOCK_SONGS,
    initialPageSize = 10,
    pageSizeOptions = [10, 25, 50, 100],
    onSelectSong,
    placeholder,
    ...inputProps
}) => {
    const {
        searchPlaceholder, clearTitle, tuningLabel, allTunings,arrangementsLabel,
        allArrangements, foundLabel, colArtist, colTitle, colAlbum, colYear, colDuration,
        colTuning, colUpdated,colArrangements, emptyResults
    } = useIntlayer('search');

    const [internalShow, setInternalShow] = useState(Boolean(show));
    const [query, setQuery] = useState('');
    const [selectedTuning, setSelectedTuning] = useState<string>('ALL');
    const [selectedArr, setSelectedArr] = useState<string>('ALL');

    const [sortField, setSortField] = useState<SortField>('updated');
    const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(initialPageSize);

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

    const availableTunings = useMemo(() => {
        const set = new Set(items.map((item) => item.tuning));
        return ['ALL', ...Array.from(set)];
    }, [items]);

    // Фильтрация и сортировка всего набора данных
    const filteredAndSortedItems = useMemo(() => {
        const lowerQuery = query.trim().toLowerCase();

        const filtered = items.filter((item) => {
            const matchesQuery =
                !lowerQuery ||
                item.artist.toLowerCase().includes(lowerQuery) ||
                item.title.toLowerCase().includes(lowerQuery) ||
                item.album.toLowerCase().includes(lowerQuery);

            const matchesTuning = selectedTuning === 'ALL' || item.tuning === selectedTuning;
            const matchesArr = selectedArr === 'ALL' || item.arrangements.includes(selectedArr as any);

            return matchesQuery && matchesTuning && matchesArr;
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
    }, [items, query, selectedTuning, selectedArr, sortField, sortOrder]);

    // Расчёт параметров пагинации
    const totalItems = filteredAndSortedItems.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safeCurrentPage = Math.min(currentPage, totalPages);

    const paginatedItems = useMemo(() => {
        const startIndex = (safeCurrentPage - 1) * pageSize;
        return filteredAndSortedItems.slice(startIndex, startIndex + pageSize);
    }, [filteredAndSortedItems, safeCurrentPage, pageSize]);

    // Сброс на первую страницу при изменении фильтров
    useEffect(() => {
        setCurrentPage(1);
    }, [query, selectedTuning, selectedArr, pageSize]);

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
            {/* Панель фильтров */}
            <div className="filters">
                <div className="filter-group">
                    <label htmlFor="tuning-select">{tuningLabel}</label>
                    <Select 
                        selectedOption={selectedTuning}
                        options={availableTunings.map((t) => ({
                            value: t,
                            name: t === 'ALL' ? allTunings : t
                        }))}
                        onChange={(value) => setSelectedTuning(value)}
                    />
                </div>

                <div className="filter-group">
                    <label>{arrangementsLabel}</label>
                    <div className="arr-toggles">
                        {(['ALL', 'L', 'R', 'B', 'V'] as const).map((arr) => (
                            <button
                                key={arr}
                                type="button"
                                className={`filter-chip ${selectedArr === arr ? 'selected' : ''}`}
                                onClick={() => setSelectedArr(arr)}
                            >
                                {arr === 'ALL' ? allArrangements : arr}
                            </button>
                        ))}
                    </div>
                </div>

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
                <div className="cell col-duration sortable" onClick={() => handleSort('durationSec')}>
                    {colDuration} {renderSortIndicator('durationSec')}
                </div>
                <div className="cell col-tuning sortable" onClick={() => handleSort('tuning')}>
                    {colTuning} {renderSortIndicator('tuning')}
                </div>
                <div className="cell col-updated sortable" onClick={() => handleSort('updated')}>
                    {colUpdated} {renderSortIndicator('updated')}
                </div>
                <div className="cell col-arr">{colArrangements}</div>
            </div>

            {/* Тело Flex-таблицы */}
            <div ref={tableBodyRef} className="body" role="rowgroup">
                {paginatedItems.length === 0 ? (
                    <div className="empty">{emptyResults}</div>
                ) : (
                    paginatedItems.map((song) => (
                        <div
                            key={song.id}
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
                            <div className="cell col-duration">{song.duration}</div>
                            <div className="cell col-tuning">{song.tuning}</div>

                            <div className="cell col-updated">{song.updated}</div>
                            <div className="cell col-arr">
                                {song.arrangements.map((arr) => (
                                    <span key={arr} className={`arr-badge arr-${arr}`}>
                                        {arr}
                                    </span>
                                ))}
                            </div>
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
