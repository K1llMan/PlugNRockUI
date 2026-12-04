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
    pub models_path: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            host: None,
            models_path: ".".to_string(),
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
fn get_configs_dir(base_dir: &Path) -> Result<PathBuf, String> {
    let configs_dir = base_dir.join("configs");
    if !configs_dir.exists() {
        fs::create_dir_all(&configs_dir)
            .map_err(|e| format!("Ошибка создания папки configs: {}", e))?;
    }
    Ok(configs_dir)
}

#[tauri::command]
pub fn get_portable_path(state: State<'_, PortablePath>) -> String {
    state.0.to_string_lossy().to_string()
}

#[tauri::command]
pub fn load_settings(state: State<'_, PortablePath>) -> Result<AppSettings, String> {
    let settings_path = state.0.join("settings.json");

    if !settings_path.exists() {
        let default_settings = AppSettings::default();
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

/// Функция для регистрации всех команд модуля в билдере Tauri
pub fn register_commands<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        get_portable_path,
        load_settings,
        load_nam_config,
        save_nam_config,
    ])
}
