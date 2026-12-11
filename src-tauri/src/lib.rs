mod commands;
mod db;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, RunEvent};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

// Делаем структуру и внутреннее поле публичными для доступа из модуля commands
pub struct PortablePath(pub PathBuf);

// Структура для хранения ссылки на запущенный C# процесс
struct BackendProcess(Mutex<Option<CommandChild>>);

// Функция вычисления portable-директории
fn get_portable_dir() -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let dev_dir = std::env::current_dir()
            .map_err(|e| e.to_string())?
            .join("portable_data");
        if !dev_dir.exists() {
            std::fs::create_dir_all(&dev_dir).map_err(|e| e.to_string())?;
        }
        return Ok(dev_dir);
    }

    #[cfg(not(debug_assertions))]
    {
        let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_dir = exe_path
            .parent()
            .ok_or("Не удалось определить директорию исполняемого файла")?;

        let data_dir = exe_dir.join("data");
        if !data_dir.exists() {
            std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
        }
        Ok(data_dir)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Вычисляем portable-директорию и проверяем/создаём обязательные папки и settings.json до запуска
    let portable_dir = get_portable_dir().expect("Ошибка получения пути portable-директории");
    commands::ensure_settings_and_dirs(&portable_dir)
        .expect("Ошибка инициализации директорий models, configs, songs и файла settings.json");

    let logs_dir = portable_dir.join("logs");
    if !logs_dir.exists() {
        std::fs::create_dir_all(&logs_dir).expect("Ошибка создания директории для логов");
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Folder {
                        path: logs_dir,
                        file_name: Some("app".into()),
                    }),
                    Target::new(TargetKind::Stdout),
                ])
                .level(tauri_plugin_log::log::LevelFilter::Info)
                .max_file_size(50_000) // Rotate when file reaches ~50 KB
                .rotation_strategy(RotationStrategy::KeepAll)
                .timezone_strategy(TimezoneStrategy::UseLocal)
                .build(),
        )
        .setup(move |app| {
            // Сохраняем путь в управляемое состояние (State)
            app.manage(PortablePath(portable_dir.clone()));

            /*
            #[cfg(not(debug_assertions))]
            if let Some(window) = app.get_webview_window("main") {
                window.open_devtools();
            }
            */

            // Инициализируем локальную базу данных метаданных поиска
            let db_path = portable_dir.join("search.db");
            let db_conn = db::init_db(&db_path).expect("Ошибка инициализации локальной базы данных");
            app.manage(db::DbState(Mutex::new(db_conn)));

            // Регистрируем BackendProcess в State
            app.manage(BackendProcess(Mutex::new(None)));

            if cfg!(debug_assertions) {
                return Ok(());
            }

            // 1. Получаем PID текущего Tauri-приложения
            let _parent_pid = std::process::id().to_string();

            // 2. Формируем команду запуска sidecar с рабочей директорией portable_dir
            let sidecar_command = app
                .shell()
                .sidecar("PlugNRockGuitarHost")
                .map_err(|e| {
                    tauri_plugin_log::log::error!("Не найден бинарник PlugNRockGuitarHost: {}", e);
                    e.to_string()
                })?
                .current_dir(&portable_dir);

            // 3. Запускаем процесс в фоне и логируем ошибку при неудаче
            let (mut rx, child) = sidecar_command.spawn().map_err(|e| {
                tauri_plugin_log::log::error!(
                    "Ошибка запуска PlugNRockGuitarHost в директории {:?}: {}",
                    portable_dir,
                    e
                );
                e.to_string()
            })?;

            // Читаем вывод sidecar в фоне, чтобы видеть ошибки самого C# приложения
            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            tauri_plugin_log::log::info!(
                                "[Sidecar STDOUT] {}",
                                String::from_utf8_lossy(&line)
                            );
                        }
                        CommandEvent::Stderr(line) => {
                            tauri_plugin_log::log::error!(
                                "[Sidecar STDERR] {}",
                                String::from_utf8_lossy(&line)
                            );
                        }
                        CommandEvent::Error(err) => {
                            tauri_plugin_log::log::error!("[Sidecar ERROR] {}", err);
                        }
                        CommandEvent::Terminated(payload) => {
                            tauri_plugin_log::log::warn!(
                                "[Sidecar TERMINATED] код: {:?}, сигнал: {:?}",
                                payload.code,
                                payload.signal
                            );
                        }
                        _ => {}
                    }
                }
            });

            // 4. Сохраняем процесс, чтобы убить его при выходе
            let state = app.state::<BackendProcess>();
            *state.0.lock().unwrap() = Some(child);

            Ok(())
        });

    // Регистрируем все команды через функцию из отдельного модуля
    let builder = commands::register_commands(builder);

    builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            // Гарантированно завершаем C# процесс при закрытии приложения
            if let RunEvent::Exit = event {
                let state = app_handle.state::<BackendProcess>();
                if let Some(child) = state.0.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
        });
}
