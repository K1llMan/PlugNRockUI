use crate::PortablePath;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{Builder, State, Wry};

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

// Дескриптор тона — соответствует объединению типов Tone = NAMDescriptor | VSTDescriptor
// из src/core/websocket/transport.ts. Поле "Type" является дискриминантом: "NAM" или "VST3".
// Поля сериализуются в PascalCase, как в TypeScript-интерфейсах.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(tag = "Type")]
pub enum ToneDescriptor {
    // NAMDescriptor { Type: 'NAM', Model: string, OutputGain?: number }
    #[serde(rename = "NAM")]
    Nam {
        #[serde(rename = "Model")]
        model: String,
        // Если OutputGain == None, поле не будет записано в JSON (соответствует OutputGain?: number)
        #[serde(rename = "OutputGain", skip_serializing_if = "Option::is_none")]
        output_gain: Option<f64>,
    },
    // VSTDescriptor { Type: 'VST3', Name: string, State: string }
    #[serde(rename = "VST3")]
    Vst3 {
        #[serde(rename = "Name")]
        name: String,
        // default — для терпимости: при отсутствии поля в вручную правленом JSON используется пустая строка
        #[serde(rename = "State", default)]
        state: String,
    },
}

// Используем BTreeMap вместо HashMap, чтобы ключи в JSON-файле были отсортированы по алфавиту
pub type NamConfig = BTreeMap<String, ToneDescriptor>;

/// Миграция старого формата конфигов: записи без поля "Type" считаются тонами NAM.
/// Нужна для обратной совместимости с файлами, сохранёнными до введения объединения Tone.
fn migrate_legacy_config(config: &mut serde_json::Value) {
    if let Some(entries) = config.as_object_mut() {
        for entry in entries.values_mut() {
            if let Some(fields) = entry.as_object_mut() {
                if !fields.contains_key("Type") {
                    fields.insert("Type".to_string(), serde_json::Value::String("NAM".to_string()));
                }
            }
        }
    }
}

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

/// Возвращает дескриптор окна (HWND) главного окна приложения.
/// Нужен гитарному хосту при открытии/закрытии редактора VST-тона
/// (openVSTEditor/closeVSTEditor) для встраивания или позиционирования окна.
#[tauri::command]
pub fn get_window_handle(window: tauri::WebviewWindow) -> Result<isize, String> {
    #[cfg(windows)]
    {
        window
            .hwnd()
            .map(|hwnd| hwnd.0 as isize)
            .map_err(|e| format!("Ошибка получения дескриптора окна: {}", e))
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Err("Получение дескриптора окна поддерживается только на Windows".to_string())
    }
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

    // Сначала десериализуем в произвольный Value, чтобы поддержать старые конфиги без поля "Type"
    let mut value: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("Ошибка парсинга {}: {}", file_name, e))?;

    migrate_legacy_config(&mut value);

    let config: NamConfig = serde_json::from_value(value)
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

/// Функция для регистрации всех команд модуля в билдере Tauri.
/// Не обобщена по Runtime: инъекция `WebviewWindow`/`AppHandle` в аргументы команд
/// требует конкретного рантайма (Wry), иначе bound `CommandArg` не выполняется.
pub fn register_commands(builder: Builder<Wry>) -> Builder<Wry> {
    builder.invoke_handler(tauri::generate_handler![
        get_portable_path,
        get_window_handle,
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

#[cfg(test)]
mod tests {
    use super::*;

    /// Конфиг в формате TypeScript-интерфейса Tone должен читаться и записываться без изменений
    #[test]
    fn tone_descriptor_roundtrip_matches_typescript_interface() {
        let json = serde_json::json!({
            "Dist": { "Type": "NAM", "Model": "BOG UU II Gain BAL CAB.nam" },
            "Clean": { "Type": "NAM", "Model": "TL LUSH CLEAN.nam", "OutputGain": 1.5 },
            "Default": { "Type": "VST3", "Name": "Archetype Petrucci X", "State": "" }
        });

        let config: NamConfig = serde_json::from_value(json.clone())
            .expect("Ошибка десериализации конфига нового формата");

        // Ключи BTreeMap сортируются, но сравнение Value не зависит от порядка
        let serialized = serde_json::to_value(&config)
            .expect("Ошибка сериализации конфига");
        assert_eq!(serialized, json);
    }

    /// Старый формат (без поля "Type") должен мигрировать в NAM-тоны
    #[test]
    fn legacy_config_without_type_migrates_to_nam() {
        let legacy = serde_json::json!({
            "Default": { "Model": "Old Model.nam", "OutputGain": 0.8 }
        });

        let mut value = legacy;
        migrate_legacy_config(&mut value);

        let config: NamConfig = serde_json::from_value(value)
            .expect("Ошибка десериализации после миграции");

        match &config["Default"] {
            ToneDescriptor::Nam { model, output_gain } => {
                assert_eq!(model, "Old Model.nam");
                assert_eq!(*output_gain, Some(0.8));
            }
            other => panic!("Ожидался NAM-тон, получен {:?}", other),
        }
    }

    /// VST3-тон без поля State (ручная правка JSON) читается с пустой строкой
    #[test]
    fn vst3_state_defaults_to_empty_string() {
        let json = serde_json::json!({
            "Lead": { "Type": "VST3", "Name": "Plini" }
        });

        let config: NamConfig = serde_json::from_value(json)
            .expect("Ошибка десериализации VST3 без State");

        match &config["Lead"] {
            ToneDescriptor::Vst3 { name, state } => {
                assert_eq!(name, "Plini");
                assert_eq!(state, "");
            }
            other => panic!("Ожидался VST3-тон, получен {:?}", other),
        }
    }
}
