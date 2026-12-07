import type { SongMeta } from '../../types';

export interface TauriSettings {
    host: string;
    modelsPath: string;
    songPaths: string[];
}

/// Параметры поискового запроса к локальной БД (фильтрация, сортировка, пагинация)
export interface SearchQueryParams {
    query?: string;
    sortField?: string;
    sortOrder?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
}

/// Страница результатов поиска из локальной БД (элементы — SongMeta из src/types.ts)
export interface SearchPageResult {
    items: SongMeta[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
}