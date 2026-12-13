use rusqlite::{params, types::ToSql, Connection, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use tauri::State;

/// Запись метаданных поиска (карточка песни).
/// Соответствует интерфейсу `SearchMeta` из src/types.ts на фронтенде.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchMeta {
    pub id: String,
    #[serde(rename = "type")]
    pub item_type: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub year: i32,
    pub duration: f64,
    pub path: String,
    pub cover: bool,
    pub cover_image: Option<String>,
    pub tuning: String,
    pub arrangements: String,
    // В интерфейсе фронтенда поле называется note_offset_ms (snake_case)
    #[serde(rename = "note_offset_ms")]
    pub note_offset_ms: f64,
    // Date в JS сериализуется в ISO-строку или null
    pub updated: Option<String>,
    // Флаг «Избранное» для фильтрации (выставляется интерфейсом; по умолчанию false)
    #[serde(default)]
    pub favorite: bool,
    // Время последнего запуска (ISO-строка или null), для сортировки
    pub last_launch: Option<String>,
}

/// Управляемое состояние приложения: соединение с локальной SQLite базой
pub struct DbState(pub Mutex<Connection>);

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS search_songs (
    id             TEXT PRIMARY KEY NOT NULL,
    type           TEXT NOT NULL,
    title          TEXT NOT NULL,
    artist         TEXT NOT NULL,
    album          TEXT NOT NULL,
    year           INTEGER NOT NULL,
    duration       REAL NOT NULL,
    path           TEXT NOT NULL,
    cover          INTEGER NOT NULL,
    cover_image    TEXT,
    tuning         TEXT NOT NULL,
    arrangements   TEXT NOT NULL,
    note_offset_ms REAL NOT NULL,
    updated        TEXT,
    favorite       INTEGER NOT NULL DEFAULT 0,
    last_launch    TEXT
);
CREATE INDEX IF NOT EXISTS idx_search_songs_title ON search_songs(title);
CREATE INDEX IF NOT EXISTS idx_search_songs_artist ON search_songs(artist);
CREATE INDEX IF NOT EXISTS idx_search_songs_type ON search_songs(type);
"#;

/// Открывает (при необходимости создавая) локальную базу и инициализирует схему
pub fn init_db(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path)
        .map_err(|e| format!("Не удалось открыть базу данных {}: {}", path.display(), e))?;

    conn.execute_batch(SCHEMA)
        .map_err(|e| format!("Ошибка инициализации схемы базы данных: {}", e))?;

    Ok(conn)
}

/// Сохраняет (upsert) список метаданных поиска, сформированных на интерфейсе.
/// Ключом записи выступает поле `id`.
/// Запись вставляется если её ещё нет в БД, либо обновляется, только если
/// новое значение `updated` строго больше сохранённого в БД (сравнение ISO-8601 UTC строк,
/// либо при наличии нового `updated` и отсутствии старого).
/// Пользовательские поля `favorite` и `last_launch` при обновлении не перезаписываются —
/// они меняются отдельными командами `set_song_favorite` / `set_song_last_launch`.
#[tauri::command]
pub fn save_search_songs(
    songs: Vec<SearchMeta>,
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
                "INSERT INTO search_songs
                    (id, type, title, artist, album, year, duration, path, cover, cover_image, tuning, arrangements, note_offset_ms, updated, favorite, last_launch)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
                 ON CONFLICT(id) DO UPDATE SET
                    type           = excluded.type,
                    title          = excluded.title,
                    artist         = excluded.artist,
                    album          = excluded.album,
                    year           = excluded.year,
                    duration       = excluded.duration,
                    path           = excluded.path,
                    cover          = excluded.cover,
                    cover_image    = excluded.cover_image,
                    tuning         = excluded.tuning,
                    arrangements   = excluded.arrangements,
                    note_offset_ms = excluded.note_offset_ms,
                    updated        = excluded.updated
                 WHERE excluded.updated IS NOT NULL
                   AND (search_songs.updated IS NULL OR excluded.updated > search_songs.updated)",
            )
            .map_err(|e| format!("Ошибка подготовки запроса: {}", e))?;

        for song in &songs {
            stmt.execute(params![
                song.id,
                song.item_type,
                song.title,
                song.artist,
                song.album,
                song.year,
                song.duration,
                song.path,
                song.cover,
                song.cover_image,
                song.tuning,
                song.arrangements,
                song.note_offset_ms,
                song.updated,
                song.favorite,
                song.last_launch,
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
pub fn get_search_songs(state: State<'_, DbState>) -> Result<Vec<SearchMeta>, String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    let mut stmt = conn
        .prepare(
            "SELECT id, type, title, artist, album, year, duration, path, cover, cover_image, tuning, arrangements, note_offset_ms, updated, favorite, last_launch
             FROM search_songs
             ORDER BY title",
        )
        .map_err(|e| format!("Ошибка подготовки запроса: {}", e))?;

    let songs = stmt
        .query_map([], row_to_song)
        .map_err(|e| format!("Ошибка чтения данных: {}", e))?
        .collect::<Result<Vec<SearchMeta>, _>>()
        .map_err(|e| format!("Ошибка маппинга записей: {}", e))?;

    Ok(songs)
}

/// Удаляет одну запись метаданных поиска по идентификатору `id`
#[tauri::command]
pub fn delete_search_song(id: String, state: State<'_, DbState>) -> Result<(), String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    conn.execute("DELETE FROM search_songs WHERE id = ?1", params![id])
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

/// Устанавливает флаг «Избранное» для песни по идентификатору `id`
#[tauri::command]
pub fn set_song_favorite(id: String, favorite: bool, state: State<'_, DbState>) -> Result<(), String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    conn.execute(
        "UPDATE search_songs SET favorite = ?1 WHERE id = ?2",
        params![favorite, id],
    )
    .map_err(|e| format!("Ошибка установки флага избранного: {}", e))?;

    Ok(())
}

/// Устанавливает время последнего запуска песни по идентификатору `id` (ISO-строка)
#[tauri::command]
pub fn set_song_last_launch(id: String, time: String, state: State<'_, DbState>) -> Result<(), String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    conn.execute(
        "UPDATE search_songs SET last_launch = ?1 WHERE id = ?2",
        params![time, id],
    )
    .map_err(|e| format!("Ошибка установки времени последнего запуска: {}", e))?;

    Ok(())
}

/// Возвращает список уникальных строев, присутствующих в базе
#[tauri::command]
pub fn get_tunings(state: State<'_, DbState>) -> Result<Vec<String>, String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("Ошибка блокировки базы данных: {}", e))?;

    let mut stmt = conn
        .prepare("SELECT DISTINCT tuning FROM search_songs ORDER BY tuning")
        .map_err(|e| format!("Ошибка подготовки запроса: {}", e))?;

    let tunings = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("Ошибка чтения данных: {}", e))?
        .collect::<Result<Vec<String>, _>>()
        .map_err(|e| format!("Ошибка маппинга записей: {}", e))?;

    Ok(tunings)
}

/// Параметры поиска с пагинацией и сортировкой
#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    /// Строка поиска (исполнитель / название / альбом / строй / аранжировки)
    pub query: Option<String>,
    /// Фильтр по типу записи
    #[serde(rename = "type")]
    pub item_type: Option<String>,
    /// Фильтр по строю (точное совпадение)
    pub tuning: Option<String>,
    /// Маска включённых партий (Lead, Rhythm, Bass, Vocals): песня подходит,
    /// если имеет хотя бы одну из включённых партий
    pub arrangements: Option<String>,
    /// Фильтр по флагу «Избранное»
    pub favorite: Option<bool>,
    /// Поле сортировки (artist|title|album|year|duration|type|tuning|updated|lastLaunch)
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
    pub items: Vec<SearchMeta>,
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
        Some("type") => "type",
        Some("tuning") => "tuning",
        Some("updated") => "updated",
        Some("lastLaunch") => "last_launch",
        _ => "title",
    }
}

const SELECT_SONGS: &str = "SELECT id, type, title, artist, album, year, duration, path, cover, cover_image, tuning, arrangements, note_offset_ms, updated, favorite, last_launch
        FROM search_songs";

fn row_to_song(row: &Row<'_>) -> Result<SearchMeta, rusqlite::Error> {
    Ok(SearchMeta {
        id: row.get("id")?,
        item_type: row.get("type")?,
        title: row.get("title")?,
        artist: row.get("artist")?,
        album: row.get("album")?,
        year: row.get("year")?,
        duration: row.get("duration")?,
        path: row.get("path")?,
        cover: row.get("cover")?,
        cover_image: row.get("cover_image")?,
        tuning: row.get("tuning")?,
        arrangements: row.get("arrangements")?,
        note_offset_ms: row.get("note_offset_ms")?,
        updated: row.get("updated")?,
        favorite: row.get("favorite")?,
        last_launch: row.get("last_launch")?,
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
            "(LOWER(artist) LIKE ?{idx} OR LOWER(title) LIKE ?{idx} OR LOWER(album) LIKE ?{idx} OR LOWER(tuning) LIKE ?{idx} OR LOWER(arrangements) LIKE ?{idx})"
        ));
        values.push(Box::new(format!("%{}%", q.to_lowercase())));
        idx += 1;
    }

    if let Some(t) = params.item_type.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        conditions.push(format!("type = ?{idx}"));
        values.push(Box::new(t.to_string()));
        idx += 1;
    }

    if let Some(t) = params.tuning.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        conditions.push(format!("tuning = ?{idx}"));
        values.push(Box::new(t.to_string()));
        idx += 1;
    }

    // Маска партий: песня подходит, если имеет хотя бы одну включённую партию
    if let Some(mask) = params.arrangements.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
        let enabled: Vec<usize> = mask
            .chars()
            .enumerate()
            .filter(|(_, c)| *c == '1')
            .map(|(i, _)| i)
            .collect();
        if enabled.is_empty() {
            // Ни одна партия не включена — совпадений нет
            conditions.push("0 = 1".to_string());
        } else if enabled.len() < 4 {
            let parts: Vec<String> = enabled
                .iter()
                .map(|i| format!("substr(arrangements, {}, 1) = '1'", i + 1))
                .collect();
            conditions.push(format!("({})", parts.join(" OR ")));
        }
    }

    // Фильтр по флагу «Избранное»
    if let Some(fav) = params.favorite {
        conditions.push(format!("favorite = ?{idx}"));
        values.push(Box::new(fav));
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
        .collect::<Result<Vec<SearchMeta>, _>>()
        .map_err(|e| format!("Ошибка маппинга записей: {}", e))?;

    Ok(SearchPage {
        items,
        total,
        page,
        page_size,
        total_pages,
    })
}
