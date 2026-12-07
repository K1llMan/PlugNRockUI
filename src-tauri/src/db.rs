use rusqlite::{params, types::ToSql, Connection, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use tauri::State;

/// Запись метаданных поиска (карточка песни).
/// Соответствует интерфейсу `SongMeta` из src/types.ts на фронтенде.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SongMeta {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub year: i32,
    pub duration: f64,
    pub pack: String,
    pub cover: bool,
    // В интерфейсе фронтенда поле называется note_offset_ms (snake_case)
    #[serde(rename = "note_offset_ms")]
    pub note_offset_ms: f64,
}

/// Управляемое состояние приложения: соединение с локальной SQLite базой
pub struct DbState(pub Mutex<Connection>);

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS search_songs (
    pack           TEXT PRIMARY KEY NOT NULL,
    title          TEXT NOT NULL,
    artist         TEXT NOT NULL,
    album          TEXT NOT NULL,
    year           INTEGER NOT NULL,
    duration       REAL NOT NULL,
    cover          INTEGER NOT NULL,
    note_offset_ms REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_songs_title ON search_songs(title);
"#;

/// Открывает (при необходимости создавая) локальную базу и инициализирует схему
pub fn init_db(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path)
        .map_err(|e| format!("Не удалось открыть базу данных {}: {}", path.display(), e))?;

    // Авто-миграция: удаляем таблицу старой схемы (предыдущий формат метаданных поиска)
    let table_exists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'search_songs'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Ошибка проверки схемы базы данных: {}", e))?;

    if table_exists > 0 {
        let has_pack: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('search_songs') WHERE name = 'pack'",
                [],
                |row| row.get(0),
            )
            .map_err(|e| format!("Ошибка проверки схемы базы данных: {}", e))?;

        if has_pack == 0 {
            conn.execute_batch("DROP TABLE search_songs;")
                .map_err(|e| format!("Ошибка миграции старой схемы базы данных: {}", e))?;
        }
    }

    conn.execute_batch(SCHEMA)
        .map_err(|e| format!("Ошибка инициализации схемы базы данных: {}", e))?;

    Ok(conn)
}

/// Сохраняет (upsert) список метаданных поиска, сформированных на интерфейсе.
/// Ключом записи выступает поле `pack`.
#[tauri::command]
pub fn save_search_songs(
    songs: Vec<SongMeta>,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let mut conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    let tx = conn
        .transaction()
        .map_err(|e| format!("Ошибка начала транзакции: {}", e))?;

    {
        let mut stmt = tx
            .prepare_cached(
                "INSERT OR REPLACE INTO search_songs
                    (pack, title, artist, album, year, duration, cover, note_offset_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .map_err(|e| format!("Ошибка подготовки запроса: {}", e))?;

        for song in &songs {
            stmt.execute(params![
                song.pack,
                song.title,
                song.artist,
                song.album,
                song.year,
                song.duration,
                song.cover,
                song.note_offset_ms,
            ])
            .map_err(|e| format!("Ошибка записи песни '{}': {}", song.title, e))?;
        }
    }

    tx.commit()
        .map_err(|e| format!("Ошибка фиксации транзакции: {}", e))?;

    Ok(())
}

/// Возвращает все сохранённые метаданные поиска (сортировка по названию)
#[tauri::command]
pub fn get_search_songs(state: State<'_, DbState>) -> Result<Vec<SongMeta>, String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    let mut stmt = conn
        .prepare(
            "SELECT pack, title, artist, album, year, duration, cover, note_offset_ms
             FROM search_songs
             ORDER BY title",
        )
        .map_err(|e| format!("Ошибка подготовки запроса: {}", e))?;

    let songs = stmt
        .query_map([], row_to_song)
        .map_err(|e| format!("Ошибка чтения данных: {}", e))?
        .collect::<Result<Vec<SongMeta>, _>>()
        .map_err(|e| format!("Ошибка маппинга записей: {}", e))?;

    Ok(songs)
}

/// Удаляет одну запись метаданных поиска по идентификатору пакета
#[tauri::command]
pub fn delete_search_song(pack: String, state: State<'_, DbState>) -> Result<(), String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    conn.execute("DELETE FROM search_songs WHERE pack = ?1", params![pack])
        .map_err(|e| format!("Ошибка удаления записи: {}", e))?;

    Ok(())
}

/// Полностью очищает таблицу метаданных поиска
#[tauri::command]
pub fn clear_search_songs(state: State<'_, DbState>) -> Result<(), String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    conn.execute("DELETE FROM search_songs", [])
        .map_err(|e| format!("Ошибка очистки таблицы: {}", e))?;

    Ok(())
}
/// Параметры поиска с пагинацией и сортировкой
#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    /// Строка поиска (исполнитель / название / альбом)
    pub query: Option<String>,
    /// Поле сортировки (artist|title|album|year|duration)
    pub sort_field: Option<String>,
    /// Направление сортировки (asc|desc)
    pub sort_order: Option<String>,
    /// Номер страницы (начиная с 1)
    pub page: Option<u32>,
    /// Размер страницы
    pub page_size: Option<u32>,
}

/// Ответ на поисковый запрос: страница результатов и параметры пагинации
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub items: Vec<SongMeta>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
}

/// Whitelist сортируемых колонок (защита от SQL-инъекций через имя поля)
fn sort_column(field: Option<&str>) -> &'static str {
    match field {
        Some("artist") => "artist",
        Some("title") => "title",
        Some("album") => "album",
        Some("year") => "year",
        Some("duration") => "duration",
        _ => "title",
    }
}

const SELECT_SONGS: &str = "SELECT pack, title, artist, album, year, duration, cover, note_offset_ms
        FROM search_songs";

fn row_to_song(row: &Row<'_>) -> Result<SongMeta, rusqlite::Error> {
    Ok(SongMeta {
        pack: row.get("pack")?,
        title: row.get("title")?,
        artist: row.get("artist")?,
        album: row.get("album")?,
        year: row.get("year")?,
        duration: row.get("duration")?,
        cover: row.get("cover")?,
        note_offset_ms: row.get("note_offset_ms")?,
    })
}

/// Поиск метаданных с фильтрацией, сортировкой и пагинацией на стороне БД
#[tauri::command]
pub fn search_songs(
    params: SearchQuery,
    state: State<'_, DbState>,
) -> Result<SearchPage, String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    let page = params.page.unwrap_or(1).max(1);
    let page_size = params.page_size.unwrap_or(10).clamp(1, 500);

    // Формируем WHERE из параметризованных условий
    let mut conditions: Vec<String> = Vec::new();
    let mut values: Vec<Box<dyn ToSql>> = Vec::new();
    let mut idx = 1usize;

    if let Some(q) = params.query.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        conditions.push(format!(
            "(LOWER(artist) LIKE ?{idx} OR LOWER(title) LIKE ?{idx} OR LOWER(album) LIKE ?{idx})"
        ));
        values.push(Box::new(format!("%{}%", q.to_lowercase())));
        idx += 1;
    }

    let where_sql = if conditions.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", conditions.join(" AND "))
    };

    // Общее количество записей, подходящих под фильтр
    let count_sql = format!("SELECT COUNT(*) FROM search_songs {}", where_sql);
    let param_refs: Vec<&dyn ToSql> = values.iter().map(|v| v.as_ref()).collect();
    let total: i64 = conn
        .prepare(&count_sql)
        .map_err(|e| format!("Ошибка подготовки запроса подсчёта: {}", e))?
        .query_row(
            rusqlite::params_from_iter(param_refs.iter().copied()),
            |row| row.get(0),
        )
        .map_err(|e| format!("Ошибка получения количества записей: {}", e))?;

    let total_pages = if total <= 0 {
        1
    } else {
        ((total + page_size as i64 - 1) / page_size as i64) as u32
    };

    // Страница данных с сортировкой и пагинацией
    let order_col = sort_column(params.sort_field.as_deref());
    let order_dir = match params.sort_order.as_deref() {
        Some("asc") => "ASC",
        _ => "DESC",
    };

    let offset = (page.saturating_sub(1) as i64) * page_size as i64;
    values.push(Box::new(page_size as i64));
    values.push(Box::new(offset));
    let param_refs: Vec<&dyn ToSql> = values.iter().map(|v| v.as_ref()).collect();

    let data_sql = format!(
        "{} {} ORDER BY {} {} LIMIT ?{} OFFSET ?{}",
        SELECT_SONGS, where_sql, order_col, order_dir, idx, idx + 1
    );

    let items = conn
        .prepare(&data_sql)
        .map_err(|e| format!("Ошибка подготовки запроса поиска: {}", e))?
        .query_map(
            rusqlite::params_from_iter(param_refs.iter().copied()),
            row_to_song,
        )
        .map_err(|e| format!("Ошибка чтения данных: {}", e))?
        .collect::<Result<Vec<SongMeta>, _>>()
        .map_err(|e| format!("Ошибка маппинга записей: {}", e))?;

    Ok(SearchPage {
        items,
        total,
        page,
        page_size,
        total_pages,
    })
}