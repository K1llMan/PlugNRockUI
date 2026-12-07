mod commands;
mod db;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::CommandChild;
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
        std::fs::create_dir_all(&dev_dir).map_err(|e| e.to_string())?;
        return Ok(dev_dir);
    }

    #[cfg(not(debug_assertions))]
    {
        let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_dir = exe_path
            .parent()
            .ok_or("Не удалось определить директорию исполняемого файла")?;

        let data_dir = exe_dir.join("data");
        std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
        Ok(data_dir)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            // Вычисляем путь один раз при старте
            let portable_dir = get_portable_dir().expect("Ошибка получения пути");

            // Сохраняем путь в управляемое состояние (State)
            app.manage(PortablePath(portable_dir.clone()));

            // Инициализируем локальную базу данных метаданных поиска
            let db_path = portable_dir.join("search.db");
            let db_conn = db::init_db(&db_path).expect("Ошибка инициализации локальной базы данных");
            app.manage(db::DbState(Mutex::new(db_conn)));

            // Важно: не забудьте зарегистрировать BackendProcess в State,
            // так как он используется ниже при спавне и при выходе
            app.manage(BackendProcess(Mutex::new(None)));

            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;

                return Ok(());
            }

            // 1. Получаем PID текущего Tauri-приложения
            let parent_pid = std::process::id().to_string();

            // 2. Формируем команду запуска sidecar
            let sidecar_command = app
                .shell()
                .sidecar("PlugNRockGuitarHost")
                .expect("Не найден бинарник PlugNRockGuitarHost")
                .args(["--port", "5000", "--parent-pid", &parent_pid]);

            // 3. Запускаем процесс в фоне
            let (mut _rx, child) = sidecar_command
                .spawn()
                .expect("Не удалось запустить C# сервер");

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
