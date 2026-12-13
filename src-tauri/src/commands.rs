use crate::PortablePath;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{Builder, Runtime, State};

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub host: Option<String>,
    pub driver: String,
    pub models_path: String,
    /// Список выбранных в интерфейсе директорий с песнями (отсутствует в старых settings.json)
    #[serde(default)]
    pub songs_paths: Vec<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            host: Some("http://localhost:5000".to_string()),
            driver: "".to_string(),
            models_path: "models".to_string(),
            songs_paths: Vec::new(),
        }
    }
}

impl AppSettings {
    /// Создает настройки по умолчанию с явными путями к директориям models и songs
    pub fn default_with_dirs(models_dir: &Path, songs_dir: &Path) -> Self {
        Self {
            models_path: models_dir.to_string_lossy().to_string(),
            songs_paths: vec![songs_dir.to_string_lossy().to_string()],
            ..Self::default()
        }
    }
}

// Структура модели NAM (поля в PascalCase, как в TypeScript интерфейсе)
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "PascalCase")]
pub struct NamModel {
    pub model: String,
    // Если OutputGain == None, поле не будет записано в JSON (соответствует OutputGain?: number)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_gain: Option<f64>,
}

// Используем BTreeMap вместо HashMap, чтобы ключи в JSON-файле были отсортированы по алфавиту
pub type NamConfig = BTreeMap<String, NamModel>;

// Вспомогательная функция для получения (и создания при необходимости) поддиректории конфигов
pub fn get_configs_dir(base_dir: &Path) -> Result<PathBuf, String> {
    let configs_dir = base_dir.join("configs");
    if !configs_dir.exists() {
        fs::create_dir_all(&configs_dir)
            .map_err(|e| format!("Ошибка создания папки configs: {}", e))?;
    }
    Ok(configs_dir)
}

/// Проверяет и при необходимости создает директории models, configs, songs и файл settings.json
pub fn ensure_settings_and_dirs(base_dir: &Path) -> Result<AppSettings, String> {
    if !base_dir.exists() {
        fs::create_dir_all(base_dir)
            .map_err(|e| format!("Ошибка создания portable-директории: {}", e))?;
    }

    let models_dir = base_dir.join("models");
    if !models_dir.exists() {
        fs::create_dir_all(&models_dir)
            .map_err(|e| format!("Ошибка создания папки models: {}", e))?;
    }

    get_configs_dir(base_dir)?;

    let songs_dir = base_dir.join("songs");
    if !songs_dir.exists() {
        fs::create_dir_all(&songs_dir)
            .map_err(|e| format!("Ошибка создания папки songs: {}", e))?;
    }

    let settings_path = base_dir.join("settings.json");
    if !settings_path.exists() {
        let default_settings = AppSettings::default_with_dirs(&models_dir, &songs_dir);
        let json = serde_json::to_string_pretty(&default_settings)
            .map_err(|e| format!("Ошибка сериализации настроек: {}", e))?;

        fs::write(&settings_path, json)
            .map_err(|e| format!("Ошибка создания файла settings.json: {}", e))?;

        return Ok(default_settings);
    }

    let content = fs::read_to_string(&settings_path)
        .map_err(|e| format!("Ошибка чтения файла settings.json: {}", e))?;

    let settings: AppSettings = serde_json::from_str(&content)
        .map_err(|e| format!("Ошибка парсинга settings.json: {}", e))?;

    Ok(settings)
}

#[tauri::command]
pub fn get_portable_path(state: State<'_, PortablePath>) -> String {
    state.0.to_string_lossy().to_string()
}

#[tauri::command]
pub fn load_settings(state: State<'_, PortablePath>) -> Result<AppSettings, String> {
    ensure_settings_and_dirs(&state.0)
}

/// Сохраняет настройки в settings.json в portable-директории
#[tauri::command]
pub fn save_settings(settings: AppSettings, state: State<'_, PortablePath>) -> Result<(), String> {
    let settings_path = state.0.join("settings.json");

    let json = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Ошибка сериализации настроек: {}", e))?;

    fs::write(&settings_path, json)
        .map_err(|e| format!("Ошибка записи файла settings.json: {}", e))?;

    Ok(())
}

/// Загружает NamConfig из указанного файла внутри поддиректории `configs`
#[tauri::command]
pub fn load_nam_config(
    file_name: String,
    state: State<'_, PortablePath>,
) -> Result<NamConfig, String> {
    let configs_dir = get_configs_dir(&state.0)?;
    let file_path = configs_dir.join(&file_name);

    // Если файл еще не создан — возвращаем пустой объект {}
    if !file_path.exists() {
        return Ok(NamConfig::new());
    }

    let content = fs::read_to_string(&file_path)
        .map_err(|e| format!("Ошибка чтения файла {}: {}", file_name, e))?;

    let config: NamConfig = serde_json::from_str(&content)
        .map_err(|e| format!("Ошибка парсинга {}: {}", file_name, e))?;

    Ok(config)
}

/// Сохраняет NamConfig в указанный файл внутри поддиректории `configs`
#[tauri::command]
pub fn save_nam_config(
    file_name: String,
    config: NamConfig,
    state: State<'_, PortablePath>,
) -> Result<(), String> {
    let configs_dir = get_configs_dir(&state.0)?;
    let file_path = configs_dir.join(&file_name);

    let json = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Ошибка сериализации конфига: {}", e))?;

    fs::write(&file_path, json)
        .map_err(|e| format!("Ошибка записи файла {}: {}", file_name, e))?;

    Ok(())
}

/// Список файлов моделей
#[tauri::command]
fn get_files_in_dir(path: String, extensions: Option<Vec<String>>) -> Result<Vec<String>, String> {
    let dir_path = Path::new(&path);

    // Если директория не существует (или это не директория), возвращаем пустой массив
    if !dir_path.is_dir() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(&path)
        .map_err(|e| format!("Не удалось прочитать директорию: {}", e))?;

    // Подготавливаем расширения: приводим к нижнему регистру и убираем точку, если её передали
    let allowed_exts: Option<Vec<String>> = extensions.map(|exts| {
        exts.into_iter()
            .map(|e| e.trim_start_matches('.').to_lowercase())
            .collect()
    });

    let mut file_names = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        
        if path.is_file() {
            // Проверяем расширение, если фильтр задан
            let matches_filter = match &allowed_exts {
                Some(exts) if !exts.is_empty() => {
                    path.extension()
                        .and_then(|ext| ext.to_str())
                        .map(|ext_str| exts.contains(&ext_str.to_lowercase()))
                        .unwrap_or(false)
                }
                // Если фильтр не передан или пуст — берем все файлы
                _ => true,
            };

            if matches_filter {
                if let Some(name) = entry.file_name().to_str() {
                    file_names.push(name.to_string());
                }
            }
        }
    }

    Ok(file_names)
}

/// Функция для регистрации всех команд модуля в билдере Tauri
pub fn register_commands<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        get_portable_path,
        load_settings,
        save_settings,
        load_nam_config,
        save_nam_config,
        get_files_in_dir,
        crate::db::save_search_songs,
        crate::db::get_search_songs,
        crate::db::delete_search_song,
        crate::db::clear_search_songs,
        crate::db::set_song_favorite,
        crate::db::set_song_last_launch,
        crate::db::search_songs,
        crate::db::get_tunings
    ])
}
