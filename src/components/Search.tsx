import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import { FlyoutContainer } from './FlyoutContainer';
import { HoverCover } from './HoverCover';
import { Pagination } from './Pagination';
import { IconClose, IconMic, IconSearch, IconStar } from '../ui/Icons';
import { DirList } from './DirList';
import { Select } from './Select';
import { IconButton } from './IconButton';

import { useUi } from '../ui/AppContext';
import type { TauriDB } from '../core/tauri/tauriDB';
import type { SearchMeta } from '../types';
import { TuningUtils } from '../core/tuningUtils';
import type { PreviewPlayer } from '../core/previewPlayer';

import '@/css/Search.css';

const formatDuration = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// Позиции строки arrangements в порядке Lead, Rhythm, Bass, Vocals
const ARR_PARTS = [
  { key: 'L', label: 'Lead' },
  { key: 'R', label: 'Rhythm' },
  { key: 'B', label: 'Bass' },
  { key: 'V', label: 'Vocals' },
] as const;

const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString() : '—';

type SortField = 'artist' | 'title' | 'album' | 'year' | 'duration' | 'tuning' | 'updated' | 'lastLaunch';
type SortOrder = 'asc' | 'desc';

const guitarTunings = TuningUtils.guitar().map(t => t.name);

export interface SearchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onSelect'> {
  show?: boolean;
  items?: SearchMeta[];
  initialPageSize?: number;
  pageSizeOptions?: number[];
  initialDirs?: string[];
  db?: TauriDB;
  debounce?: number;
  onShowChange?: (show: boolean) => void;
  onChangeDirs?: (dirs: string[]) => Promise<void>;
  onUpdate?: (path: string) => Promise<void>;
  onSelectSong?: (song: SearchMeta) => void;
  /** Плеер превью (внедряется из композиционного корня). */
  player?: PreviewPlayer;
}

export const Search: React.FC<SearchProps> = ({
  show,
  items: itemsProp,
  initialPageSize = 10,
  pageSizeOptions = [10, 25, 50, 100],
  initialDirs,
  db,
  debounce = 250,
  onShowChange,
  onChangeDirs,
  onUpdate,
  onSelectSong,
  player,
  placeholder,
  ...inputProps
}) => {
  const {
    titleRefresh, searchPlaceholder, clearTitle, foundLabel,
    colArtist, colTitle, colAlbum, colYear, colDuration,
    colTuning, colArrangements, colUpdated, colLastLaunch,
    emptyResults, tuningLabel, allTunings, arrangementsLabel,
    favoriteOnlyLabel, favAddTitle, favRemoveTitle
  } = useIntlayer('search');

  const [internalShow, setInternalShow] = useState(Boolean(show));
  const [query, setQuery] = useState('');

  const [sortField, setSortField] = useState<SortField>('title');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(initialPageSize);

  // Режим БД: null — загрузка, true — данные из БД, false — fallback на моки
  const [dbMode, setDbMode] = useState<boolean | null>(null);
  const [dbResult, setDbResult] = useState<{ items: SearchMeta[]; total: number }>({ items: [], total: 0 });

  // Триггер обновления таблицы при вызове обновления из директорий
  const [refreshKey, setRefreshKey] = useState(0);
  const triggerDbRefresh = () => setRefreshKey((k) => k + 1);

  // Прогресс извлечения метаданных (устанавливается TopMenu через стор)
  const extractProgress = useUi((s) => s.extractProgress);

  // Пока идёт извлечение: периодически обновляем таблицу (троттлинг),
  // чтобы новые песни появлялись по мере сохранения в БД.
  const lastRefreshAt = useRef(0);
  const wasExtracting = useRef(false);
  useEffect(() => {
    if (extractProgress) {
      wasExtracting.current = true;
      const now = Date.now();
      if (now - lastRefreshAt.current >= 700) {
        lastRefreshAt.current = now;
        triggerDbRefresh();
      }
    } else if (wasExtracting.current) {
      // Извлечение завершилось — финальное обновление таблицы
      wasExtracting.current = false;
      triggerDbRefresh();
    }
  }, [extractProgress]);

  // При монтировании проверяем, есть ли данные в локальной БД
  useEffect(() => {
    if (itemsProp !== undefined) return;
    let cancelled = false;
    db?.searchSongs({ page: 1, pageSize: 1, sortField: 'title', sortOrder: 'asc' })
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
  }, [itemsProp, db, refreshKey]);

  const dbActive = dbMode === true;

  // Локальный источник данных (проп или моки) — используется, когда БД недоступна или пуста
  const localItems = itemsProp || [];

  // Фильтры:строй и включённые партии (маска в порядке Lead, Rhythm, Bass, Vocals)
  const [tunings, setTunings] = useState<string[]>([]);
  const [tuningFilter, setTuningFilter] = useState<string>('');
  const [arrMask, setArrMask] = useState<string>('1111');
  // Фильтр «только избранные» и локальные (несохранённые в БД) изменения флага избранного
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [localFavorites, setLocalFavorites] = useState<Record<string, boolean>>({});

  // Список уникальных строев загружаем из локальной БД
  useEffect(() => {
    let cancelled = false;
    db?.getTunings()
      .then((list) => { if (!cancelled) setTunings(list); })
      .catch((err) => console.warn('Не удалось загрузить список строев:', err));
    return () => { cancelled = true; };
  }, [db, refreshKey]);

  // Варианты строев: из БД в режиме БД, из локальных данных в fallback-режиме
  const tuningOptions = useMemo(() => {
    let source = dbActive ? tunings : localItems.map((item) => item.tuning);
    source = guitarTunings.filter(n => source.includes(n))

    return source;
  }, [dbActive, tunings, localItems]);

  const tableBodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isOpen = show !== undefined ? show : internalShow;

  const handleShowChange = (nextShow: boolean) => {
    // При закрытии flyout останавливаем превью при наведении
    if (!nextShow) player?.cancel();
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

  // Флаг «Избранное» с учётом локальных (несохранённых в БД) изменений
  const isFavorite = (song: SearchMeta) => localFavorites[song.id] ?? Boolean(song.favorite);

  // Оптимистичное обновление одной песни в результатах БД без повторного запроса
  const patchDbItem = (id: string, patch: Partial<SearchMeta>) => {
    setDbResult((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    }));
  };

  // Переключение флага «Избранное»: обновление отображения и сохранение в БД
  const toggleFavorite = (song: SearchMeta) => {
    const next = !isFavorite(song);
    setLocalFavorites((prev) => ({ ...prev, [song.id]: next }));
    patchDbItem(song.id, { favorite: next });
    if (!db) return;
    db.setSongFavorite(song.id, next)
      .catch((err) => console.warn('Не удалось обновить флаг избранного:', err));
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

      const matchesTuning = !tuningFilter || item.tuning === tuningFilter;
      // Песня подходит, если имеет хотя бы одну из включённых партий
      const matchesArrangements =
        ARR_PARTS.some((_, i) => arrMask[i] === '1' && item.arrangements[i] === '1');
      const matchesFavorite = !favoriteOnly || (localFavorites[item.id] ?? Boolean(item.favorite));

      return matchesQuery && matchesTuning && matchesArrangements && matchesFavorite;
    });

    return [...filtered].sort((a, b) => {
      // null/undefined (например, lastLaunch) считаем пустой строкой
      const valA = a[sortField] ?? '';
      const valB = b[sortField] ?? '';

      if (typeof valA === 'number' && typeof valB === 'number') {
        return sortOrder === 'asc' ? valA - valB : valB - valA;
      }
      return sortOrder === 'asc'
        ? String(valA).localeCompare(String(valB))
        : String(valB).localeCompare(String(valA));
    });
  }, [localItems, query, sortField, sortOrder, tuningFilter, arrMask, favoriteOnly, localFavorites]);

  // Расчёт параметров пагинации
  const totalItems = dbActive ? dbResult.total : filteredAndSortedItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  // Поиск с пагинацией на стороне БД (режим БД), с debounce
  useEffect(() => {
    if (!dbActive) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      db?.searchSongs({
        query: query.trim() || undefined,
        sortField,
        sortOrder,
        page: safeCurrentPage,
        pageSize,
        tuning: tuningFilter || undefined,
        arrangements: arrMask,
        favorite: favoriteOnly ? true : undefined,
      })
        .then((res) => {
          if (cancelled) return;
          setDbResult({ items: res.items, total: res.total });
        })
        .catch((err) => console.warn('Ошибка поиска:', err));
    }, debounce);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [dbActive, db, refreshKey, query, sortField, sortOrder, safeCurrentPage, pageSize, tuningFilter, arrMask, favoriteOnly]);

  const paginatedItems = useMemo(() => {
    if (dbActive) return dbResult.items;
    const startIndex = (safeCurrentPage - 1) * pageSize;
    return filteredAndSortedItems.slice(startIndex, startIndex + pageSize);
  }, [dbActive, dbResult.items, filteredAndSortedItems, safeCurrentPage, pageSize]);

  // Сброс на первую страницу при изменении фильтров
  useEffect(() => {
    setCurrentPage(1);
  }, [query, pageSize, tuningFilter, arrMask, favoriteOnly]);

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

  const [dirs, setDirs] = useState<string[]>(initialDirs || []);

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

  const setSearch = (e: React.MouseEvent<HTMLDivElement, MouseEvent>, str: string) => {
    e.stopPropagation();
    setQuery(str);
  }

  const searchFlyout = (
    <div className="container">
      {/* Панель результатов */}
      <div className="filters">
        <DirList
          paths={dirs}
          onChange={d => {
            setDirs(d);
            onChangeDirs?.(d);
          }}
          applyAllTitle={titleRefresh}
          itemActionTitle={titleRefresh}
          onItemAction={async (p) => {
            if (!onUpdate)
              return;

            await onUpdate(p);
            triggerDbRefresh();
          }}
          onApplyAll={async (paths) => {
            if (!onUpdate)
              return;

            await Promise.all(paths.map((p) => onUpdate(p)));
            triggerDbRefresh();
          }}
        />
        <div className="filter-group">
          <label htmlFor="search-tuning-filter">{tuningLabel}</label>
          <Select
            selectedOption={tuningFilter}
            options={[{ name: allTunings, value: '' }]
              .concat(tuningOptions.map((t) => ({ name: t, value: t })))
            }
            onChange={(v) => setTuningFilter(v)}
          />
        </div>
        <div className='favorites-filter'>
          <IconButton title={favoriteOnlyLabel} on={favoriteOnly} onClick={() => setFavoriteOnly((v) => !v)}>
            <IconStar />
          </IconButton>
        </div>
        <div className="filter-group">
          <label>{arrangementsLabel}</label>
          <div className="arr-toggles" role="group" aria-label={colArrangements}>
            {ARR_PARTS.map((part, i) => {
              const on = arrMask[i] === '1';
              return (
                <button
                  key={part.key}
                  type="button"
                  className={`arr-toggle${on ? ` on arr-${part.key}` : ''}`}
                  aria-pressed={on}
                  title={part.label}
                  onClick={() =>
                    setArrMask((mask) =>
                      mask.slice(0, i) + (on ? '0' : '1') + mask.slice(i + 1)
                    )
                  }
                >
                  {part.key === 'V' ? <IconMic /> : part.key}
                </button>
              );
            })}
          </div>
        </div>
        <div className="results-count">
          {foundLabel} <strong>{totalItems.toLocaleString()}</strong>
        </div>
        {extractProgress && (
          <div
            className="extract-progress"
            title={`${extractProgress.done} / ${extractProgress.total}`}
          >
            <div className="extract-progress-bar">
              <div
                className="extract-progress-fill"
                style={{
                  width: `${extractProgress.total > 0
                    ? Math.round((extractProgress.done / extractProgress.total) * 100)
                    : 0}%`,
                }}
              />
            </div>
            <span className="extract-progress-text">
              {extractProgress.done} / {extractProgress.total}
            </span>
          </div>
        )}
      </div>

      {/* Шапка Flex-таблицы */}
      <div className="header" role="row">
        <div className="cell col-fav">
        </div>
        <div className="cell col-cover">
        </div>
        <div className="cell col-artist sortable" onClick={() => handleSort('artist')} title={colArtist}>
          {renderSortIndicator('artist')} {colArtist}
        </div>
        <div className="cell col-title sortable" onClick={() => handleSort('title')} title={colTitle}>
          {renderSortIndicator('title')} {colTitle}
        </div>
        <div className="cell col-album sortable" onClick={() => handleSort('album')} title={colAlbum}>
          {renderSortIndicator('album')} {colAlbum}
        </div>
        <div className="cell col-year sortable" onClick={() => handleSort('year')} title={colYear}>
          {renderSortIndicator('year')} {colYear} 
        </div>
        <div className="cell col-duration sortable" onClick={() => handleSort('duration')} title={colDuration}>
          {renderSortIndicator('duration')} {colDuration}
        </div>
        <div className="cell col-tuning sortable" onClick={() => handleSort('tuning')} title={colTuning}>
          {renderSortIndicator('tuning')} {colTuning}
        </div>
        <div className="cell col-arr">
          {colArrangements}
        </div>
        <div className="cell col-updated sortable" onClick={() => handleSort('updated')} title={colUpdated}>
          {renderSortIndicator('updated')} {colUpdated}
        </div>
        <div className="cell col-launch sortable" onClick={() => handleSort('lastLaunch')} title={colLastLaunch}>
          {renderSortIndicator('lastLaunch')} {colLastLaunch}
        </div>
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
              onMouseEnter={() => player?.schedule(song.path)}
              onMouseLeave={() => player?.cancel()}
              onClick={() => {
                // Фиксируем время запуска песни (используется для сортировки по последнему запуску)
                if (db) {
                  const now = new Date().toISOString();
                  patchDbItem(song.id, { lastLaunch: now });
                  db.setSongLastLaunch(song.id, now)
                    .catch((err) => console.warn('Не удалось записать время запуска:', err));
                }
                onSelectSong?.(song);
                handleShowChange(false);
              }}
            >
              <div className="cell col-fav">
                <button
                  type="button"
                  className={`fav-star${isFavorite(song) ? ' on' : ''}`}
                  aria-pressed={isFavorite(song)}
                  title={isFavorite(song) ? favRemoveTitle : favAddTitle}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFavorite(song);
                  }}
                >
                  <IconStar />
                </button>
              </div>
              <div className="cell col-cover">
                <div className='cover-container'>
                  <HoverCover src={song.cover && song.coverImage ? song.coverImage : undefined} />
                </div>
              </div>
              <div className="cell col-artist" title={song.artist} onClick={(e) => setSearch(e, song.artist)}>
                {song.artist}
              </div>
              <div className="cell col-title" title={song.title}>
                {song.title}
              </div>
              <div className="cell col-album" title={song.album} onClick={(e) => setSearch(e, song.album)}>
                {song.album}
              </div>
              <div className="cell col-year" title={song.year.toString()}>
                {song.year}
              </div>
              <div className="cell col-duration">{formatDuration(song.duration)}</div>
              <div className="cell col-tuning" title={song.tuning} onClick={(e) => {
                e.stopPropagation();
                setTuningFilter(song.tuning);
              }}>
                {song.tuning}
              </div>
              <div className="cell col-arr" title={song.arrangements}>
                {ARR_PARTS.map((part, i) =>
                  song.arrangements[i] === '1' ? (
                    <span key={part.key} className={`arr-badge arr-${part.key}`} title={part.label}>
                      {part.key === 'V' ? <IconMic /> : part.key}
                    </span>
                  ) : null
                )}
              </div>
              <div className="cell col-updated" title={formatDate(song.updated)}>
                {formatDate(song.updated)}
              </div>
              <div className="cell col-launch" title={formatDate(song.lastLaunch)}>
                {formatDate(song.lastLaunch)}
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
