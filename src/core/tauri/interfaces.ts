import type { SearchMeta } from '../../types';

export interface TauriSettings {
    host: string;
    driver: string;
    modelsPath: string;
    songsPaths: string[];
}

/// Параметры поискового запроса к локальной БД (фильтрация, сортировка, пагинация)
export interface SearchQueryParams {
    query?: string;
    sortField?: string;
    sortOrder?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
    /// Фильтр по строю (точное совпадение)
    tuning?: string;
    /// Маска включённых партий (Lead, Rhythm, Bass, Vocals)
    arrangements?: string;
    /// Фильтр по флагу «Избранное»
    favorite?: boolean;
}

/// Страница результатов поиска из локальной БД (элементы — SearchMeta из src/types.ts)
export interface SearchPageResult {
    items: SearchMeta[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
}