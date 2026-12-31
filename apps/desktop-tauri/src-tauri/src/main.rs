#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod sidecar_job;
#[cfg(all(windows, target_arch = "x86_64"))]
mod webview_runtime;

mod project_history;

use serde::{Deserialize, Deserializer, Serialize};
#[cfg(windows)]
use std::ffi::c_void;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, RunEvent, WindowEvent};
#[cfg(target_os = "macos")]
use tauri_plugin_dialog::DialogExt;

#[cfg(windows)]
use windows::{
    core::{HRESULT, HSTRING, PCWSTR},
    Win32::{
        Foundation::ERROR_CANCELLED,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        },
        UI::Shell::{
            Common::COMDLG_FILTERSPEC, FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM,
            FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
        },
    },
};

const LOOPBACK_HOST: &str = "127.0.0.1";
const CORE_BINARY_NAME: &str = if cfg!(windows) {
    "core-server.exe"
} else {
    "core-server"
};
#[cfg(all(dev, debug_assertions))]
const CORE_BINARY_ENV: &str = "MILFIYU_CORE_SIDECAR_PATH";
const CORE_TOKEN_ENV: &str = "MILFIYU_CORE_TOKEN";
const CORE_MODE_ENV: &str = "MILFIYU_CORE_MODE";
const CORE_HTTP_DIAGNOSTIC_ENV: &str = "MILFIYU_CORE_HTTP_DIAGNOSTIC";
const CORE_INHERIT_STDERR_ENV: &str = "MILFIYU_CORE_INHERIT_STDERR";

#[derive(Default)]
struct CoreSidecarState {
    inner: Mutex<CoreSidecar>,
}

#[derive(Default)]
struct CoreSidecar {
    child: Option<Child>,
    connection: Option<CoreConnectionPayload>,
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
}

impl Drop for CoreSidecar {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl CoreSidecar {
    fn shutdown(&mut self) {
        let Some(mut child) = self.child.take() else {
            return;
        };

        // Hold the Windows job through graceful shutdown, including the fallback.
        #[cfg(windows)]
        let _job = self.job.take();
        let start = Instant::now();
        let diagnostic = env_flag(CORE_HTTP_DIAGNOSTIC_ENV);
        let trace = |phase: &str| {
            if diagnostic {
                let _ = writeln!(
                    std::io::stderr(),
                    "sidecar_close {phase} {}ms",
                    start.elapsed().as_millis()
                );
            }
        };
        trace("begin");
        if let Some(connection) = self.connection.take() {
            if matches!(child.try_wait(), Ok(None)) {
                if request_core_shutdown(&connection).is_ok() {
                    trace("sent");
                } else {
                    trace("send_failed");
                }
            }
        }
        if wait_for_child_exit(&mut child, Duration::from_secs(3)) {
            trace("exited");
        } else {
            trace("force_stop");
            if terminate_child(&mut child) {
                trace("stopped");
            } else {
                trace("unconfirmed");
            }
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CoreConnectionPayload {
    base_url: String,
    token: String,
    status: String,
    message: String,
    managed_by_tauri: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppPreferences {
    language: UiLanguage,
    appearance: AppearancePreference,
    font_size: FontSizePreference,
    density: DensityPreference,
    #[serde(default)]
    provider_settings: ProviderSettings,
    #[serde(default, deserialize_with = "deserialize_segment_table_preferences")]
    segment_table: SegmentTablePreferences,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum UiLanguage {
    Ja,
    En,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum AppearancePreference {
    Light,
    Dark,
    System,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "lowercase")]
enum FontSizePreference {
    Standard,
    Large,
    Maximum,
}

impl<'de> Deserialize<'de> for FontSizePreference {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = String::deserialize(deserializer)?;
        Ok(match value.as_str() {
            "large" => FontSizePreference::Large,
            "extraLarge" => FontSizePreference::Maximum,
            "maximum" => FontSizePreference::Maximum,
            "standard" => FontSizePreference::Standard,
            _ => FontSizePreference::Standard,
        })
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum DensityPreference {
    Standard,
    Compact,
}

#[derive(Clone, Serialize)]
enum ProviderMode {
    #[serde(rename = "lm_studio")]
    LmStudio,
    #[serde(rename = "ollama")]
    Ollama,
    #[serde(rename = "llama_cpp")]
    LlamaCpp,
    #[serde(rename = "vllm")]
    Vllm,
    #[serde(rename = "custom_openai_compatible")]
    CustomOpenAiCompatible,
    #[serde(rename = "openai")]
    OpenAi,
    #[serde(rename = "anthropic_claude")]
    AnthropicClaude,
}

impl Default for ProviderMode {
    fn default() -> Self {
        ProviderMode::LmStudio
    }
}

impl<'de> Deserialize<'de> for ProviderMode {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = String::deserialize(deserializer)?;
        Ok(match value.as_str() {
            "lm_studio" => ProviderMode::LmStudio,
            "ollama" => ProviderMode::Ollama,
            "llama_cpp" => ProviderMode::LlamaCpp,
            "vllm" => ProviderMode::Vllm,
            "custom_openai_compatible" => ProviderMode::CustomOpenAiCompatible,
            "openai_compatible" => ProviderMode::CustomOpenAiCompatible,
            "openai" => ProviderMode::OpenAi,
            "anthropic_claude" => ProviderMode::AnthropicClaude,
            _ => ProviderMode::LmStudio,
        })
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SegmentTablePreferences {
    #[serde(default, deserialize_with = "deserialize_string_vec")]
    visible_columns: Vec<String>,
    #[serde(
        default = "default_segment_page_size",
        deserialize_with = "deserialize_segment_page_size"
    )]
    page_size: u64,
}

impl Default for SegmentTablePreferences {
    fn default() -> Self {
        default_segment_table_preferences()
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderSettings {
    #[serde(default)]
    selected_provider_mode: ProviderMode,
    #[serde(default)]
    provider_settings_by_mode: ProviderSettingsByMode,
    #[serde(default, skip_serializing)]
    provider_mode: Option<ProviderMode>,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    #[serde(skip_serializing)]
    base_url: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    #[serde(skip_serializing)]
    model: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    #[serde(skip_serializing)]
    temperature: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    #[serde(skip_serializing)]
    timeout_ms: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    #[serde(skip_serializing)]
    context_budget: String,
}

impl Default for ProviderSettings {
    fn default() -> Self {
        default_provider_settings()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum ReasoningEffort {
    Low,
    Medium,
    High,
    Xhigh,
    #[serde(skip)]
    Invalid,
}

// Missing means server default. A malformed field must not discard unrelated
// preferences on load, but an explicit invalid save must fail before writing.
fn deserialize_reasoning_effort<'de, D>(
    deserializer: D,
) -> Result<Option<ReasoningEffort>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Some(
        match serde_json::Value::deserialize(deserializer)?.as_str() {
            Some("low") => ReasoningEffort::Low,
            Some("medium") => ReasoningEffort::Medium,
            Some("high") => ReasoningEffort::High,
            Some("xhigh") => ReasoningEffort::Xhigh,
            _ => ReasoningEffort::Invalid,
        },
    ))
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderModeSettings {
    #[serde(
        default,
        deserialize_with = "deserialize_reasoning_effort",
        skip_serializing_if = "Option::is_none"
    )]
    reasoning_effort: Option<ReasoningEffort>,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    base_url: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    model: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    temperature: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    timeout_ms: String,
    #[serde(default, deserialize_with = "deserialize_string_value")]
    context_budget: String,
}

#[derive(Clone, Deserialize, Serialize)]
struct ProviderSettingsByMode {
    #[serde(default)]
    lm_studio: ProviderModeSettings,
    #[serde(default)]
    ollama: ProviderModeSettings,
    #[serde(default)]
    llama_cpp: ProviderModeSettings,
    #[serde(default)]
    vllm: ProviderModeSettings,
    #[serde(default)]
    custom_openai_compatible: ProviderModeSettings,
    #[serde(default)]
    openai: ProviderModeSettings,
    #[serde(default)]
    anthropic_claude: ProviderModeSettings,
}

impl Default for ProviderSettingsByMode {
    fn default() -> Self {
        default_provider_settings_by_mode()
    }
}

impl Default for ProviderModeSettings {
    fn default() -> Self {
        ProviderModeSettings {
            reasoning_effort: None,
            base_url: String::new(),
            model: String::new(),
            temperature: String::new(),
            timeout_ms: String::new(),
            context_budget: String::new(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppPreferencesResponse {
    preferences: AppPreferences,
    reasoning_effort_reset: bool,
    persistence_available: bool,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfoPayload {
    app_name: String,
    app_version: String,
    build_profile: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LastProjectStateFile {
    last_project_path: String,
    updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LastProjectPathResponse {
    last_project_path: Option<String>,
    updated_at: Option<String>,
}

#[tauri::command]
fn core_connection(state: tauri::State<'_, CoreSidecarState>) -> CoreConnectionPayload {
    state
        .inner
        .lock()
        .ok()
        .and_then(|mut guard| {
            if let Some(child) = guard.child.as_mut() {
                if !matches!(child.try_wait(), Ok(None)) {
                    guard.connection = None;
                }
            }
            guard.connection.clone()
        })
        .unwrap_or_else(|| CoreConnectionPayload {
            base_url: String::new(),
            token: String::new(),
            status: "error".to_string(),
            message: "Tauri Core sidecar is not initialized".to_string(),
            managed_by_tauri: true,
        })
}

#[tauri::command]
fn get_app_preferences(app: tauri::AppHandle) -> AppPreferencesResponse {
    match read_app_preferences(&app) {
        Ok((preferences, reasoning_effort_reset)) => AppPreferencesResponse {
            preferences,
            reasoning_effort_reset,
            persistence_available: true,
            message: "UI設定を読み込みました".to_string(),
        },
        Err(_) => AppPreferencesResponse {
            preferences: default_app_preferences(),
            reasoning_effort_reset: false,
            persistence_available: false,
            message: "UI設定を読み込めなかったため、既定値を使います".to_string(),
        },
    }
}

#[tauri::command]
fn save_app_preferences(
    app: tauri::AppHandle,
    preferences: AppPreferences,
) -> Result<AppPreferencesResponse, String> {
    let normalized_preferences = preferences_for_save(preferences)?;
    write_app_preferences(&app, &normalized_preferences)?;
    Ok(AppPreferencesResponse {
        preferences: normalized_preferences,
        reasoning_effort_reset: false,
        persistence_available: true,
        message: "UI設定を保存しました".to_string(),
    })
}

#[tauri::command]
fn reset_app_preferences(app: tauri::AppHandle) -> Result<AppPreferencesResponse, String> {
    let provider_settings = read_app_preferences(&app)
        .map(|(preferences, _)| preferences.provider_settings)
        .unwrap_or_else(|_| default_provider_settings());
    let preferences = AppPreferences {
        provider_settings,
        ..default_app_preferences()
    };
    write_app_preferences(&app, &preferences)?;
    Ok(AppPreferencesResponse {
        preferences,
        reasoning_effort_reset: false,
        persistence_available: true,
        message: "UI設定を初期化しました".to_string(),
    })
}

#[tauri::command]
fn get_last_project_path(app: tauri::AppHandle) -> Result<LastProjectPathResponse, String> {
    read_last_project_path(&app)
}

#[tauri::command]
fn set_last_project_path(
    app: tauri::AppHandle,
    project_path: String,
) -> Result<LastProjectPathResponse, String> {
    write_last_project_path(&app, project_path)
}

#[tauri::command]
fn clear_last_project_path(app: tauri::AppHandle) -> Result<LastProjectPathResponse, String> {
    clear_last_project_path_file(&app)
}

#[tauri::command]
fn get_app_info(app: tauri::AppHandle) -> AppInfoPayload {
    let package_info = app.package_info();
    AppInfoPayload {
        app_name: package_info.name.to_string(),
        app_version: package_info.version.to_string(),
        build_profile: if cfg!(debug_assertions) {
            "debug".to_string()
        } else {
            "release".to_string()
        },
    }
}

#[tauri::command]
async fn select_project_folder(
    app: tauri::AppHandle,
    purpose: Option<String>,
    language: Option<UiLanguage>,
    initial: Option<PathBuf>,
) -> Result<Option<String>, String> {
    let en = matches!(language, Some(UiLanguage::En));
    let title = match (purpose.as_deref(), en) {
        (Some("open"), true) => "Open project",
        (Some("open"), false) => "プロジェクトを開く",
        (Some("empty"), true) => "Choose an empty folder",
        (Some("backup"), true) => "Choose a backup folder",
        (Some("backup"), false) => "バックアップの世代フォルダーを選択",
        (Some("empty"), false) => "空のフォルダーを選択",
        (_, true) => "Choose a location",
        (_, false) => "保存場所を選択",
    };
    let start = initial.filter(|p| p.is_absolute()).and_then(|p| {
        if p.is_dir() {
            Some(p)
        } else {
            app.path().document_dir().ok().filter(|dir| dir.is_dir())
        }
    });
    select_project_folder_impl(app, title, start).await
}

#[tauri::command]
async fn select_txt_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    select_import_file_impl(app, Some("txt")).await
}

#[tauri::command]
async fn select_import_file(
    app: tauri::AppHandle,
    import_format: Option<String>,
) -> Result<Option<String>, String> {
    select_import_file_impl(app, import_format.as_deref()).await
}

fn main() {
    #[cfg(all(windows, target_arch = "x86_64"))]
    webview_runtime::recover_stale_registration();

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_dialog::init());

    builder
        .manage(CoreSidecarState::default())
        .invoke_handler(tauri::generate_handler![
            core_connection,
            get_app_preferences,
            save_app_preferences,
            reset_app_preferences,
            get_last_project_path,
            set_last_project_path,
            clear_last_project_path,
            get_app_info,
            select_project_folder,
            project_history::project_history,
            select_import_file,
            select_txt_file
        ])
        .setup(|app| {
            let state = app.state::<CoreSidecarState>();
            let mut guard = state
                .inner
                .lock()
                .expect("Core sidecar state is unavailable");

            match launch_core_sidecar() {
                Ok(sidecar) => *guard = sidecar,
                Err(message) => {
                    guard.connection = Some(CoreConnectionPayload {
                        base_url: String::new(),
                        token: String::new(),
                        status: "error".to_string(),
                        message,
                        managed_by_tauri: true,
                    });
                }
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Tauri application")
        .run(|app, event| match event {
            RunEvent::WindowEvent {
                event: WindowEvent::CloseRequested { .. },
                ..
            }
            | RunEvent::ExitRequested { .. }
            | RunEvent::Exit => {
                cleanup_core_sidecar(app);
            }
            _ => {}
        });
}

fn cleanup_core_sidecar(app: &tauri::AppHandle) {
    let state = app.state::<CoreSidecarState>();
    let Ok(mut guard) = state.inner.lock() else {
        return;
    };
    guard.shutdown();
}

fn default_app_preferences() -> AppPreferences {
    AppPreferences {
        language: UiLanguage::Ja,
        appearance: AppearancePreference::System,
        font_size: FontSizePreference::Standard,
        density: DensityPreference::Standard,
        provider_settings: default_provider_settings(),
        segment_table: default_segment_table_preferences(),
    }
}

fn default_provider_settings() -> ProviderSettings {
    ProviderSettings {
        selected_provider_mode: ProviderMode::LmStudio,
        provider_settings_by_mode: default_provider_settings_by_mode(),
        provider_mode: None,
        base_url: String::new(),
        model: String::new(),
        temperature: String::new(),
        timeout_ms: String::new(),
        context_budget: String::new(),
    }
}

fn default_provider_settings_by_mode() -> ProviderSettingsByMode {
    ProviderSettingsByMode {
        lm_studio: default_provider_mode_settings(&ProviderMode::LmStudio),
        ollama: default_provider_mode_settings(&ProviderMode::Ollama),
        llama_cpp: default_provider_mode_settings(&ProviderMode::LlamaCpp),
        vllm: default_provider_mode_settings(&ProviderMode::Vllm),
        custom_openai_compatible: default_provider_mode_settings(
            &ProviderMode::CustomOpenAiCompatible,
        ),
        openai: default_provider_mode_settings(&ProviderMode::OpenAi),
        anthropic_claude: default_provider_mode_settings(&ProviderMode::AnthropicClaude),
    }
}

fn default_provider_mode_settings(provider_mode: &ProviderMode) -> ProviderModeSettings {
    let base_url = match provider_mode {
        ProviderMode::LmStudio => "http://127.0.0.1:1234/v1",
        ProviderMode::Ollama => "http://127.0.0.1:11434/v1",
        ProviderMode::LlamaCpp => "http://127.0.0.1:8080/v1",
        ProviderMode::Vllm => "http://127.0.0.1:8000/v1",
        ProviderMode::CustomOpenAiCompatible => "",
        ProviderMode::OpenAi => "https://api.openai.com/v1",
        ProviderMode::AnthropicClaude => "https://api.anthropic.com",
    };

    ProviderModeSettings {
        base_url: base_url.to_string(),
        reasoning_effort: None,
        model: String::new(),
        temperature: "0.2".to_string(),
        timeout_ms: "300000".to_string(),
        context_budget: "8192".to_string(),
    }
}

fn default_segment_table_preferences() -> SegmentTablePreferences {
    SegmentTablePreferences {
        page_size: default_segment_page_size(),
        visible_columns: vec![
            "chapter".to_string(),
            "scene".to_string(),
            "status".to_string(),
            "speaker".to_string(),
            "listener".to_string(),
            "tags".to_string(),
            "source".to_string(),
            "translation".to_string(),
            "format".to_string(),
        ],
    }
}

fn app_preferences_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join("app-preferences.json"))
        .map_err(|error| format!("UI設定の保存場所を取得できませんでした: {error}"))
}

fn last_project_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join("last-project.json"))
        .map_err(|error| format!("前回のプロジェクト保存場所を取得できませんでした: {error}"))
}

fn read_app_preferences(app: &tauri::AppHandle) -> Result<(AppPreferences, bool), String> {
    read_app_preferences_file(&app_preferences_path(app)?)
}

fn read_app_preferences_file(path: &Path) -> Result<(AppPreferences, bool), String> {
    if !path.exists() {
        return Ok((default_app_preferences(), false));
    }

    let content = fs::read_to_string(path)
        .map_err(|error| format!("UI設定を読み込めませんでした: {error}"))?;
    let mut preferences = serde_json::from_str::<AppPreferences>(&content)
        .map_err(|_| "UI設定の形式が不正です".to_string())?;
    let unsafe_url = clear_unsafe_provider_urls(&mut preferences.provider_settings);
    let reset = clear_invalid_reasoning_efforts(&mut preferences.provider_settings);
    if unsafe_url {
        write_app_preferences_file(path, &preferences)?;
    }
    Ok((normalize_app_preferences(preferences), reset))
}

fn read_last_project_path(app: &tauri::AppHandle) -> Result<LastProjectPathResponse, String> {
    let path = last_project_path(app)?;
    if !path.exists() {
        return Ok(empty_last_project_path_response());
    }

    let content = fs::read_to_string(&path)
        .map_err(|error| format!("前回のプロジェクト保存場所を読み込めませんでした: {error}"))?;
    let state = serde_json::from_str::<LastProjectStateFile>(&content)
        .map_err(|error| format!("前回のプロジェクト保存場所の形式が不正です: {error}"))?;

    Ok(LastProjectPathResponse {
        last_project_path: Some(state.last_project_path),
        updated_at: Some(state.updated_at),
    })
}

fn write_last_project_path(
    app: &tauri::AppHandle,
    project_path: String,
) -> Result<LastProjectPathResponse, String> {
    let trimmed_project_path = project_path.trim();
    if trimmed_project_path.is_empty() || !Path::new(trimmed_project_path).is_absolute() {
        return Err("前回のプロジェクト保存場所には絶対パスを指定してください".to_string());
    }

    let path = last_project_path(app)?;
    let directory = path
        .parent()
        .ok_or_else(|| "前回のプロジェクト保存場所を確認できませんでした".to_string())?;
    fs::create_dir_all(directory).map_err(|error| {
        format!("前回のプロジェクト保存場所フォルダを作成できませんでした: {error}")
    })?;

    let state = LastProjectStateFile {
        last_project_path: trimmed_project_path.to_string(),
        updated_at: current_unix_timestamp().to_string(),
    };
    let content = serde_json::to_string_pretty(&state).map_err(|error| {
        format!("前回のプロジェクト保存場所を保存形式に変換できませんでした: {error}")
    })?;
    fs::write(&path, content)
        .map_err(|error| format!("前回のプロジェクト保存場所を保存できませんでした: {error}"))?;

    Ok(LastProjectPathResponse {
        last_project_path: Some(state.last_project_path),
        updated_at: Some(state.updated_at),
    })
}

fn clear_last_project_path_file(app: &tauri::AppHandle) -> Result<LastProjectPathResponse, String> {
    let path = last_project_path(app)?;
    match fs::remove_file(path) {
        Ok(()) => Ok(empty_last_project_path_response()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(empty_last_project_path_response())
        }
        Err(error) => Err(format!(
            "前回のプロジェクト保存場所をクリアできませんでした: {error}"
        )),
    }
}

fn empty_last_project_path_response() -> LastProjectPathResponse {
    LastProjectPathResponse {
        last_project_path: None,
        updated_at: None,
    }
}

fn current_unix_timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn write_app_preferences(
    app: &tauri::AppHandle,
    preferences: &AppPreferences,
) -> Result<(), String> {
    write_app_preferences_file(&app_preferences_path(app)?, preferences)
}

fn write_app_preferences_file(path: &Path, preferences: &AppPreferences) -> Result<(), String> {
    let directory = path
        .parent()
        .ok_or_else(|| "UI設定の保存場所を確認できませんでした".to_string())?;
    fs::create_dir_all(directory)
        .map_err(|error| format!("UI設定フォルダを作成できませんでした: {error}"))?;
    let mut normalized_preferences = preferences_for_save(preferences.clone())?;
    if clear_unsafe_provider_urls(&mut normalized_preferences.provider_settings) {
        return Err("認証情報やクエリを含むURLは保存できません".into());
    }
    let content = serde_json::to_string_pretty(&normalized_preferences)
        .map_err(|error| format!("UI設定を保存形式に変換できませんでした: {error}"))?;
    fs::write(path, content).map_err(|error| format!("UI設定を保存できませんでした: {error}"))
}

fn preferences_for_save(mut preferences: AppPreferences) -> Result<AppPreferences, String> {
    if clear_invalid_reasoning_efforts(&mut preferences.provider_settings) {
        return Err("推論強度とローカル接続設定を確認してください".into());
    }
    Ok(normalize_app_preferences(preferences))
}

fn clear_invalid_reasoning_efforts(settings: &mut ProviderSettings) -> bool {
    let modes = &mut settings.provider_settings_by_mode;
    let mut reset = false;
    for mode in [
        &mut modes.lm_studio,
        &mut modes.ollama,
        &mut modes.vllm,
        &mut modes.custom_openai_compatible,
        &mut modes.openai,
        &mut modes.anthropic_claude,
    ] {
        reset |= mode.reasoning_effort.take().is_some();
    }
    let local = &mut modes.llama_cpp;
    if let Some(effort) = local.reasoning_effort {
        let eligible = effort != ReasoningEffort::Invalid
            && !local.model.trim().is_empty()
            && tauri::Url::parse(local.base_url.trim()).is_ok_and(|url| {
                matches!(url.scheme(), "http" | "https")
                    && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
            });
        if !eligible {
            local.reasoning_effort = None;
            reset = true;
        }
    }
    reset
}

fn clear_unsafe_provider_urls(settings: &mut ProviderSettings) -> bool {
    let modes = &mut settings.provider_settings_by_mode;
    let mut changed = false;
    for value in [
        &mut settings.base_url,
        &mut modes.lm_studio.base_url,
        &mut modes.ollama.base_url,
        &mut modes.llama_cpp.base_url,
        &mut modes.vllm.base_url,
        &mut modes.custom_openai_compatible.base_url,
        &mut modes.openai.base_url,
        &mut modes.anthropic_claude.base_url,
    ] {
        let raw = value.trim();
        if raw.is_empty() {
            continue;
        }
        let safe = !raw.contains(['?', '#', '\\'])
            && !raw.chars().any(|ch| ch.is_whitespace() || ch.is_control())
            && tauri::Url::parse(raw).is_ok_and(|url| {
                matches!(url.scheme(), "http" | "https")
                    && url.has_host()
                    && url.username().is_empty()
                    && url.password().is_none()
            });
        if !safe {
            value.clear();
            changed = true;
        }
    }
    changed
}

fn normalize_app_preferences(mut preferences: AppPreferences) -> AppPreferences {
    preferences.provider_settings = normalize_provider_settings(preferences.provider_settings);
    preferences.segment_table = normalize_segment_table_preferences(preferences.segment_table);
    preferences
}

fn normalize_provider_settings(mut settings: ProviderSettings) -> ProviderSettings {
    let selected_provider_mode = settings
        .provider_mode
        .clone()
        .unwrap_or_else(|| settings.selected_provider_mode.clone());
    let has_legacy_settings = has_legacy_provider_mode_settings(&settings);
    let mut provider_settings_by_mode =
        normalize_provider_settings_by_mode(settings.provider_settings_by_mode);

    if has_legacy_settings {
        let fallback = default_provider_mode_settings(&selected_provider_mode);
        *provider_mode_settings_mut(&mut provider_settings_by_mode, &selected_provider_mode) =
            normalize_provider_mode_settings(ProviderModeSettings {
                reasoning_effort: None,
                base_url: string_or_fallback(&settings.base_url, &fallback.base_url),
                model: string_or_fallback(&settings.model, &fallback.model),
                temperature: string_or_fallback(&settings.temperature, &fallback.temperature),
                timeout_ms: string_or_fallback(&settings.timeout_ms, &fallback.timeout_ms),
                context_budget: string_or_fallback(
                    &settings.context_budget,
                    &fallback.context_budget,
                ),
            });
    }

    settings.selected_provider_mode = selected_provider_mode;
    settings.provider_settings_by_mode = provider_settings_by_mode;
    settings.provider_mode = None;
    settings.base_url = String::new();
    settings.model = String::new();
    settings.temperature = String::new();
    settings.timeout_ms = String::new();
    settings.context_budget = String::new();
    settings
}

fn normalize_provider_settings_by_mode(
    settings_by_mode: ProviderSettingsByMode,
) -> ProviderSettingsByMode {
    ProviderSettingsByMode {
        lm_studio: normalize_provider_mode_settings_with_fallback(
            settings_by_mode.lm_studio,
            &ProviderMode::LmStudio,
        ),
        ollama: normalize_provider_mode_settings_with_fallback(
            settings_by_mode.ollama,
            &ProviderMode::Ollama,
        ),
        llama_cpp: normalize_provider_mode_settings_with_fallback(
            settings_by_mode.llama_cpp,
            &ProviderMode::LlamaCpp,
        ),
        vllm: normalize_provider_mode_settings_with_fallback(
            settings_by_mode.vllm,
            &ProviderMode::Vllm,
        ),
        custom_openai_compatible: normalize_provider_mode_settings_with_fallback(
            settings_by_mode.custom_openai_compatible,
            &ProviderMode::CustomOpenAiCompatible,
        ),
        openai: normalize_provider_mode_settings_with_fallback(
            settings_by_mode.openai,
            &ProviderMode::OpenAi,
        ),
        anthropic_claude: normalize_provider_mode_settings_with_fallback(
            settings_by_mode.anthropic_claude,
            &ProviderMode::AnthropicClaude,
        ),
    }
}

fn normalize_provider_mode_settings_with_fallback(
    settings: ProviderModeSettings,
    provider_mode: &ProviderMode,
) -> ProviderModeSettings {
    let fallback = default_provider_mode_settings(provider_mode);
    normalize_provider_mode_settings(ProviderModeSettings {
        reasoning_effort: settings.reasoning_effort,
        base_url: string_or_fallback(&settings.base_url, &fallback.base_url),
        model: string_or_fallback(&settings.model, &fallback.model),
        temperature: string_or_fallback(&settings.temperature, &fallback.temperature),
        timeout_ms: string_or_fallback(&settings.timeout_ms, &fallback.timeout_ms),
        context_budget: string_or_fallback(&settings.context_budget, &fallback.context_budget),
    })
}

fn normalize_provider_mode_settings(settings: ProviderModeSettings) -> ProviderModeSettings {
    ProviderModeSettings {
        reasoning_effort: settings.reasoning_effort,
        base_url: settings.base_url.trim().to_string(),
        model: settings.model.trim().to_string(),
        temperature: normalize_decimal_setting(&settings.temperature, "0.2", 0.0, 2.0),
        timeout_ms: normalize_integer_setting(&settings.timeout_ms, "300000", 1_000, 900_000),
        context_budget: normalize_integer_setting(&settings.context_budget, "8192", 1_024, 262_144),
    }
}

fn provider_mode_settings_mut<'a>(
    settings_by_mode: &'a mut ProviderSettingsByMode,
    provider_mode: &ProviderMode,
) -> &'a mut ProviderModeSettings {
    match provider_mode {
        ProviderMode::LmStudio => &mut settings_by_mode.lm_studio,
        ProviderMode::Ollama => &mut settings_by_mode.ollama,
        ProviderMode::LlamaCpp => &mut settings_by_mode.llama_cpp,
        ProviderMode::Vllm => &mut settings_by_mode.vllm,
        ProviderMode::CustomOpenAiCompatible => &mut settings_by_mode.custom_openai_compatible,
        ProviderMode::OpenAi => &mut settings_by_mode.openai,
        ProviderMode::AnthropicClaude => &mut settings_by_mode.anthropic_claude,
    }
}

fn has_legacy_provider_mode_settings(settings: &ProviderSettings) -> bool {
    settings.provider_mode.is_some()
        || !settings.base_url.is_empty()
        || !settings.model.is_empty()
        || !settings.temperature.is_empty()
        || !settings.timeout_ms.is_empty()
        || !settings.context_budget.is_empty()
}

fn string_or_fallback(value: &str, fallback: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

fn normalize_segment_table_preferences(
    settings: SegmentTablePreferences,
) -> SegmentTablePreferences {
    SegmentTablePreferences {
        visible_columns: normalize_segment_table_visible_columns(settings.visible_columns),
        page_size: normalize_segment_page_size(settings.page_size),
    }
}

fn default_segment_page_size() -> u64 {
    100
}

fn normalize_segment_page_size(value: u64) -> u64 {
    match value {
        100 | 200 | 500 => value,
        _ => default_segment_page_size(),
    }
}

fn deserialize_segment_page_size<'de, D>(deserializer: D) -> Result<u64, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(normalize_segment_page_size(
        value.as_u64().unwrap_or_default(),
    ))
}

fn normalize_segment_table_visible_columns(columns: Vec<String>) -> Vec<String> {
    let known_columns = [
        "chapter",
        "scene",
        "status",
        "speaker",
        "listener",
        "tags",
        "source",
        "translation",
        "format",
    ];
    let mut visible_columns: Vec<&str> = Vec::new();
    let mut has_valid_saved_key = false;

    for column in columns.iter().map(|column| column.as_str()) {
        if known_columns.contains(&column) {
            has_valid_saved_key = true;

            if !visible_columns.contains(&column) {
                visible_columns.push(column);
            }
        }
    }

    if !has_valid_saved_key {
        return default_segment_table_preferences().visible_columns;
    }

    for required_column in ["source", "translation"] {
        if !visible_columns.contains(&required_column) {
            visible_columns.push(required_column);
        }
    }

    known_columns
        .iter()
        .filter(|column| visible_columns.contains(column))
        .map(|column| column.to_string())
        .collect()
}

fn normalize_integer_setting(value: &str, fallback: &str, minimum: i64, maximum: i64) -> String {
    match value.trim().parse::<i64>() {
        Ok(parsed) => parsed.clamp(minimum, maximum).to_string(),
        Err(_) => fallback.to_string(),
    }
}

fn normalize_decimal_setting(value: &str, fallback: &str, minimum: f64, maximum: f64) -> String {
    match value.trim().parse::<f64>() {
        Ok(parsed) if parsed.is_finite() => parsed.clamp(minimum, maximum).to_string(),
        _ => fallback.to_string(),
    }
}

fn deserialize_string_vec<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;

    Ok(match value {
        serde_json::Value::Array(values) => values
            .into_iter()
            .filter_map(|value| match value {
                serde_json::Value::String(value) => Some(value),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    })
}

fn deserialize_segment_table_preferences<'de, D>(
    deserializer: D,
) -> Result<SegmentTablePreferences, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;

    Ok(match value {
        serde_json::Value::Object(_) => {
            serde_json::from_value::<SegmentTablePreferences>(value).unwrap_or_default()
        }
        _ => default_segment_table_preferences(),
    })
}

fn deserialize_string_value<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(match value {
        serde_json::Value::String(value) => value,
        serde_json::Value::Number(value) => value.to_string(),
        serde_json::Value::Bool(value) => value.to_string(),
        _ => String::new(),
    })
}

fn launch_core_sidecar() -> Result<CoreSidecar, String> {
    let core_binary = resolve_core_binary_path()?;
    let token = generate_session_token()?;

    let mut command = Command::new(&core_binary);
    command
        .arg("--port")
        .arg("0")
        .env(CORE_TOKEN_ENV, &token)
        .env(CORE_MODE_ENV, "desktop")
        .stdin(Stdio::null())
        .stdout(Stdio::piped());

    if cfg!(debug_assertions)
        || env_flag(CORE_HTTP_DIAGNOSTIC_ENV)
        || env_flag(CORE_INHERIT_STDERR_ENV)
    {
        command.stderr(Stdio::inherit());
    } else {
        command.stderr(Stdio::null());
    }

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = command.spawn().map_err(|error| {
        format!(
            "Core sidecarを起動できませんでした: {} ({error})",
            display_path(&core_binary)
        )
    })?;

    // Restricted hosts may forbid nested jobs. Retain normal authenticated shutdown there.
    #[cfg(windows)]
    let job = sidecar_job::attach(&child)
        .inspect_err(|_| {
            if env_flag(CORE_HTTP_DIAGNOSTIC_ENV) {
                let _ = writeln!(std::io::stderr(), "sidecar_job unavailable");
            }
        })
        .ok();
    let port = wait_for_core_ready(&mut child, &token).map_err(|error| {
        terminate_child(&mut child);
        error
    })?;
    let base_url = format!("http://{LOOPBACK_HOST}:{port}");

    Ok(CoreSidecar {
        child: Some(child),
        #[cfg(windows)]
        job,
        connection: Some(CoreConnectionPayload {
            base_url,
            token,
            status: "connected".to_string(),
            message: "Tauri sidecar Core is ready".to_string(),
            managed_by_tauri: true,
        }),
    })
}

fn env_flag(name: &str) -> bool {
    match env::var(name) {
        Ok(value) => {
            let normalized = value.trim();
            normalized == "1"
                || normalized.eq_ignore_ascii_case("true")
                || normalized.eq_ignore_ascii_case("yes")
        }
        Err(_) => false,
    }
}

fn request_core_shutdown(connection: &CoreConnectionPayload) -> std::io::Result<()> {
    use std::{io, net::Ipv4Addr};

    let port =
        port_from_loopback_base_url(&connection.base_url).ok_or(io::ErrorKind::InvalidInput)?;
    let address = (Ipv4Addr::LOCALHOST, port).into();
    let budget = Duration::from_millis(800);
    let start = Instant::now();
    let mut stream = TcpStream::connect_timeout(&address, budget)?;
    let request = format!(
        "POST /api/desktop/shutdown HTTP/1.1\r\nHost: {LOOPBACK_HOST}:{port}\r\nAuthorization: Bearer {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        connection.token
    );
    let mut remaining = request.as_bytes();
    while !remaining.is_empty() {
        let timeout = budget.saturating_sub(start.elapsed());
        if timeout.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        stream.set_write_timeout(Some(timeout))?;
        match stream.write(remaining) {
            Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
            Ok(n) => remaining = &remaining[n..],
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    // Process exit confirms shutdown. A read timeout applies per read and cannot
    // bound the time to EOF if the peer keeps sending partial responses.
    Ok(())
}

fn port_from_loopback_base_url(base_url: &str) -> Option<u16> {
    let rest = base_url.strip_prefix("http://127.0.0.1:")?;
    let port_text = rest.split('/').next().unwrap_or(rest);
    port_text.parse::<u16>().ok()
}

fn terminate_child(child: &mut Child) -> bool {
    let _ = child.kill();
    #[cfg(windows)]
    {
        wait_for_child_exit(child, Duration::from_secs(1))
    }
    #[cfg(not(windows))]
    {
        child.wait().is_ok()
    }
}

fn wait_for_child_exit(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) => {
                if Instant::now() >= deadline {
                    return false;
                }
                thread::sleep(Duration::from_millis(50));
            }
            Err(_) => return false,
        }
    }
}

#[cfg(windows)]
fn wide_null(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
async fn select_project_folder_impl(_app: tauri::AppHandle, title: &str, start: Option<PathBuf>) -> Result<Option<String>, String> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|error| format!("フォルダ選択を初期化できませんでした: {error}"))?;

        let result = (|| {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).map_err(|error| {
                    format!("フォルダ選択ダイアログを作成できませんでした: {error}")
                })?;
            let options = dialog
                .GetOptions()
                .map_err(|error| format!("フォルダ選択設定を取得できませんでした: {error}"))?;
            dialog
                .SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)
                .map_err(|error| format!("フォルダ選択設定を適用できませんでした: {error}"))?;
            dialog.SetTitle(&HSTRING::from(title))
                .map_err(|_| "folder_title".to_string())?;
            if let Some(start) = &start {
                use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromParsingName};
                let path = wide_null(&start.to_string_lossy());
                if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(PCWSTR(path.as_ptr()), None) {
                    let _ = dialog.SetFolder(&item);
                }
            }

            match dialog.Show(None) {
                Ok(()) => {}
                Err(error) if error.code() == HRESULT::from_win32(ERROR_CANCELLED.0) => {
                    return Ok(None);
                }
                Err(error) => return Err(format!("フォルダ選択を開けませんでした: {error}")),
            }

            let item = dialog
                .GetResult()
                .map_err(|error| format!("選択したフォルダを取得できませんでした: {error}"))?;
            let path = item.GetDisplayName(SIGDN_FILESYSPATH).map_err(|error| {
                format!("選択したフォルダのパスを取得できませんでした: {error}")
            })?;
            let path_string = path
                .to_string()
                .map_err(|error| format!("選択したフォルダのパスを読めませんでした: {error}"))?;
            CoTaskMemFree(Some(path.0 as *const c_void));

            Ok(Some(path_string))
        })();

        CoUninitialize();
        result
    }
}

#[cfg(target_os = "macos")]
async fn select_project_folder_impl(app: tauri::AppHandle, title: &str, start: Option<PathBuf>) -> Result<Option<String>, String> {
    let mut dialog = app.dialog().file().set_title(title);
    if let Some(folder) = start {
        dialog = dialog.set_directory(folder);
    }
    let path = dialog.blocking_pick_folder();
    path.map(dialog_file_path_to_string).transpose()
}

#[cfg(windows)]
async fn select_import_file_impl(
    _app: tauri::AppHandle,
    import_format: Option<&str>,
) -> Result<Option<String>, String> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|error| format!("ファイル選択を初期化できませんでした: {error}"))?;

        let result = (|| {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).map_err(|error| {
                    format!("ファイル選択ダイアログを作成できませんでした: {error}")
                })?;
            let options = dialog
                .GetOptions()
                .map_err(|error| format!("ファイル選択設定を取得できませんでした: {error}"))?;
            dialog
                .SetOptions(options | FOS_FORCEFILESYSTEM)
                .map_err(|error| format!("ファイル選択設定を適用できませんでした: {error}"))?;

            let txt_name = wide_null("TXT files (*.txt)");
            let txt_spec = wide_null("*.txt");
            let markdown_name = wide_null("Markdown files (*.md;*.markdown)");
            let markdown_spec = wide_null("*.md;*.markdown");
            let csv_name = wide_null("CSV files (*.csv)");
            let csv_spec = wide_null("*.csv");
            let tsv_name = wide_null("TSV files (*.tsv)");
            let tsv_spec = wide_null("*.tsv");
            let po_name = wide_null("PO/gettext files (*.po)");
            let po_spec = wide_null("*.po");
            let xliff_name = wide_null("XLIFF files (*.xlf;*.xliff)");
            let xliff_spec = wide_null("*.xlf;*.xliff");
            let tbx_name = wide_null("TBX files (*.tbx)");
            let tbx_spec = wide_null("*.tbx");
            let import_name = wide_null(
                "Supported import files (*.txt;*.md;*.markdown;*.csv;*.tsv;*.po;*.xlf;*.xliff;*.tbx)",
            );
            let import_spec =
                wide_null("*.txt;*.md;*.markdown;*.csv;*.tsv;*.po;*.xlf;*.xliff;*.tbx");
            let all_name = wide_null("All files (*.*)");
            let all_spec = wide_null("*.*");
            let txt_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(txt_name.as_ptr()),
                pszSpec: PCWSTR(txt_spec.as_ptr()),
            };
            let markdown_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(markdown_name.as_ptr()),
                pszSpec: PCWSTR(markdown_spec.as_ptr()),
            };
            let csv_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(csv_name.as_ptr()),
                pszSpec: PCWSTR(csv_spec.as_ptr()),
            };
            let tsv_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(tsv_name.as_ptr()),
                pszSpec: PCWSTR(tsv_spec.as_ptr()),
            };
            let po_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(po_name.as_ptr()),
                pszSpec: PCWSTR(po_spec.as_ptr()),
            };
            let xliff_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(xliff_name.as_ptr()),
                pszSpec: PCWSTR(xliff_spec.as_ptr()),
            };
            let tbx_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(tbx_name.as_ptr()),
                pszSpec: PCWSTR(tbx_spec.as_ptr()),
            };
            let import_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(import_name.as_ptr()),
                pszSpec: PCWSTR(import_spec.as_ptr()),
            };
            let all_filter = COMDLG_FILTERSPEC {
                pszName: PCWSTR(all_name.as_ptr()),
                pszSpec: PCWSTR(all_spec.as_ptr()),
            };
            let normalized_format = import_format.unwrap_or("all").trim().to_ascii_lowercase();
            let (filters, title): (Vec<COMDLG_FILTERSPEC>, &str) = match normalized_format.as_str()
            {
                "txt" => (
                    vec![txt_filter, import_filter, all_filter],
                    "TXTファイルを選択",
                ),
                "markdown" => (
                    vec![markdown_filter, import_filter, all_filter],
                    "Markdownファイルを選択",
                ),
                "csv" => (
                    vec![csv_filter, import_filter, all_filter],
                    "CSVファイルを選択",
                ),
                "tsv" => (
                    vec![tsv_filter, import_filter, all_filter],
                    "TSVファイルを選択",
                ),
                "po" => (
                    vec![po_filter, import_filter, all_filter],
                    "PO/gettextファイルを選択",
                ),
                "xliff12" => (
                    vec![xliff_filter, import_filter, all_filter],
                    "XLIFF 1.2ファイルを選択",
                ),
                "xliff20" => (
                    vec![xliff_filter, import_filter, all_filter],
                    "XLIFF 2.0ファイルを選択",
                ),
                "tbx" => (
                    vec![tbx_filter, import_filter, all_filter],
                    "TBXファイルを選択",
                ),
                _ => (
                    vec![
                        import_filter,
                        txt_filter,
                        markdown_filter,
                        csv_filter,
                        tsv_filter,
                        po_filter,
                        xliff_filter,
                        tbx_filter,
                        all_filter,
                    ],
                    "取り込みファイルを選択",
                ),
            };
            dialog.SetFileTypes(&filters).map_err(|error| {
                format!("取り込みファイル選択フィルタを設定できませんでした: {error}")
            })?;
            dialog.SetFileTypeIndex(1).map_err(|error| {
                format!("取り込みファイル選択フィルタを選択できませんでした: {error}")
            })?;
            dialog
                .SetTitle(&HSTRING::from(title))
                .map_err(|error| format!("ファイル選択タイトルを設定できませんでした: {error}"))?;
            dialog
                .SetOkButtonLabel(&HSTRING::from("選択"))
                .map_err(|error| format!("ファイル選択ボタンを設定できませんでした: {error}"))?;

            match dialog.Show(None) {
                Ok(()) => {}
                Err(error) if error.code() == HRESULT::from_win32(ERROR_CANCELLED.0) => {
                    return Ok(None);
                }
                Err(error) => return Err(format!("ファイル選択を開けませんでした: {error}")),
            }

            let item = dialog
                .GetResult()
                .map_err(|error| format!("選択したファイルを取得できませんでした: {error}"))?;
            let path = item.GetDisplayName(SIGDN_FILESYSPATH).map_err(|error| {
                format!("選択したファイルのパスを取得できませんでした: {error}")
            })?;
            let path_string = path
                .to_string()
                .map_err(|error| format!("選択したファイルのパスを読めませんでした: {error}"))?;
            CoTaskMemFree(Some(path.0 as *const c_void));

            Ok(Some(path_string))
        })();

        CoUninitialize();
        result
    }
}

#[cfg(target_os = "macos")]
async fn select_import_file_impl(
    app: tauri::AppHandle,
    import_format: Option<&str>,
) -> Result<Option<String>, String> {
    let (title, filters) = import_file_dialog_config(import_format);
    let mut dialog = app.dialog().file().set_title(title);

    for (name, extensions) in filters {
        dialog = dialog.add_filter(name, extensions);
    }

    let path = dialog.blocking_pick_file();
    path.map(dialog_file_path_to_string).transpose()
}

#[cfg(all(not(windows), not(target_os = "macos")))]
async fn select_project_folder_impl(_app: tauri::AppHandle, _title: &str, _start: Option<PathBuf>) -> Result<Option<String>, String> {
    Err("この環境ではフォルダ選択に未対応です。保存先を手入力してください。".to_string())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
async fn select_import_file_impl(
    _app: tauri::AppHandle,
    _import_format: Option<&str>,
) -> Result<Option<String>, String> {
    Err(
        "この環境ではファイル選択に未対応です。TXT / Markdown / CSV / TSV / PO / XLIFFファイルパスを手入力してください。"
            .to_string(),
    )
}

#[cfg(target_os = "macos")]
fn dialog_file_path_to_string(path: tauri_plugin_dialog::FilePath) -> Result<String, String> {
    path.into_path()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| format!("選択したパスを読めませんでした: {error}"))
}

#[cfg(target_os = "macos")]
fn import_file_dialog_config(
    import_format: Option<&str>,
) -> (&'static str, Vec<(&'static str, &'static [&'static str])>) {
    match import_format
        .unwrap_or("all")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "txt" => (
            "TXTファイルを選択",
            vec![
                ("TXT files", &["txt"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        "markdown" => (
            "Markdownファイルを選択",
            vec![
                ("Markdown files", &["md", "markdown"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        "csv" => (
            "CSVファイルを選択",
            vec![
                ("CSV files", &["csv"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        "tsv" => (
            "TSVファイルを選択",
            vec![
                ("TSV files", &["tsv"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        "po" => (
            "PO/gettextファイルを選択",
            vec![
                ("PO/gettext files", &["po"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        "xliff12" => (
            "XLIFF 1.2ファイルを選択",
            vec![
                ("XLIFF files", &["xlf", "xliff"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        "xliff20" => (
            "XLIFF 2.0ファイルを選択",
            vec![
                ("XLIFF files", &["xlf", "xliff"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        "tbx" => (
            "TBXファイルを選択",
            vec![
                ("TBX files", &["tbx"]),
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
            ],
        ),
        _ => (
            "取り込みファイルを選択",
            vec![
                (
                    "Supported import files",
                    &[
                        "txt", "md", "markdown", "csv", "tsv", "po", "xlf", "xliff", "tbx",
                    ],
                ),
                ("TXT files", &["txt"]),
                ("Markdown files", &["md", "markdown"]),
                ("CSV files", &["csv"]),
                ("TSV files", &["tsv"]),
                ("PO/gettext files", &["po"]),
                ("XLIFF files", &["xlf", "xliff"]),
                ("TBX files", &["tbx"]),
            ],
        ),
    }
}

fn generate_session_token() -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    fill_random_bytes(&mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(windows)]
fn fill_random_bytes(bytes: &mut [u8]) -> Result<(), String> {
    #[link(name = "advapi32")]
    extern "system" {
        fn SystemFunction036(random_buffer: *mut u8, random_buffer_length: u32) -> u8;
    }

    let ok = unsafe { SystemFunction036(bytes.as_mut_ptr(), bytes.len() as u32) };
    if ok == 0 {
        Err("Windows OS random source failed for Core sidecar token".to_string())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn fill_random_bytes(bytes: &mut [u8]) -> Result<(), String> {
    std::fs::File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(bytes))
        .map_err(|error| format!("OS random source failed for Core sidecar token: {error}"))
}

// Tauri sets dev only without custom-protocol. A debug bundle and a plain
// release build both use the same restricted resolver.
#[cfg(not(all(dev, debug_assertions)))]
fn resolve_core_binary_path() -> Result<PathBuf, String> {
    let executable = env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|_| "アプリの実行場所を確認できません".to_string())?;
    bundled_core_binary_path(&executable)
}

#[cfg(any(test, not(all(dev, debug_assertions))))]
fn bundled_core_binary_path(executable: &Path) -> Result<PathBuf, String> {
    let missing = || "同梱のCoreを確認できません。アプリを再インストールしてください。".to_string();
    let path = executable
        .parent()
        .filter(|path| path.is_absolute())
        .ok_or_else(missing)?
        .join(CORE_BINARY_NAME);
    let metadata = fs::symlink_metadata(&path).map_err(|_| missing())?;
    if !metadata.is_file() {
        return Err(missing());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(missing());
        }
    }
    Ok(path)
}

#[cfg(all(dev, debug_assertions))]
fn resolve_core_binary_path() -> Result<PathBuf, String> {
    if let Ok(path) = env::var(CORE_BINARY_ENV) {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err(format!("{CORE_BINARY_ENV} is empty"));
        }
        return Ok(PathBuf::from(trimmed));
    }

    let binary_name = CORE_BINARY_NAME;
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .map(Path::to_path_buf);
    let current_exe_dir = env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf));

    let mut candidates = Vec::new();
    if let Some(dir) = current_exe_dir {
        candidates.push(dir.join(binary_name));
        candidates.push(dir.join("sidecars").join(binary_name));
    }
    if let Some(root) = repo_root {
        let staged = if cfg!(windows) {
            "core-server-x86_64-pc-windows-msvc.exe"
        } else if cfg!(target_arch = "aarch64") {
            "core-server-aarch64-apple-darwin"
        } else {
            "core-server-x86_64-apple-darwin"
        };
        candidates.insert(0, manifest_dir.join("binaries").join(staged));
        candidates.push(
            root.join("core")
                .join("target")
                .join("debug")
                .join(binary_name),
        );
        candidates.push(
            root.join("core")
                .join("target")
                .join("release")
                .join(binary_name),
        );
    }

    candidates.into_iter().find(|path| path.is_file()).ok_or_else(|| {
        format!(
            "Core sidecar binaryが見つかりません。{CORE_BINARY_ENV}でcore-serverのパスを指定するか、core-serverをbuildしてください。"
        )
    })
}

fn read_ready_port(reader: impl Read) -> Option<u16> {
    let mut line = String::new();
    BufReader::new(reader.take(64)).read_line(&mut line).ok()?;
    let value = line
        .strip_suffix('\n')?
        .trim_end_matches('\r')
        .strip_prefix("MILFIYU_READY ")?;
    value.parse().ok().filter(|port| *port != 0)
}

fn wait_for_core_ready(child: &mut Child, token: &str) -> Result<u16, String> {
    let stdout = child
        .stdout
        .take()
        .ok_or("Core readiness pipe unavailable")?;
    let (sender, receiver) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let _ = sender.send(read_ready_port(stdout));
    });
    let port = receiver
        .recv_timeout(Duration::from_secs(6))
        .ok()
        .flatten()
        .ok_or("Core did not report its listening port")?;
    if !matches!(child.try_wait(), Ok(None)) {
        return Err("Core exited during startup".into());
    }
    request_health(port, token)?;
    Ok(port)
}

fn request_health(port: u16, token: &str) -> Result<(), String> {
    let mut stream = TcpStream::connect((LOOPBACK_HOST, port))
        .map_err(|error| format!("Core health endpointへ接続できませんでした: {error}"))?;
    let timeout = Some(Duration::from_millis(800));
    stream
        .set_read_timeout(timeout)
        .map_err(|error| format!("Core health read timeoutを設定できませんでした: {error}"))?;
    stream
        .set_write_timeout(timeout)
        .map_err(|error| format!("Core health write timeoutを設定できませんでした: {error}"))?;

    let request = format!(
        "GET /api/health HTTP/1.1\r\nHost: {LOOPBACK_HOST}:{port}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(request.as_bytes())
        .map_err(|error| format!("Core health requestを送信できませんでした: {error}"))?;

    let mut response = String::new();
    stream
        .read_to_string(&mut response)
        .map_err(|error| format!("Core health responseを読めませんでした: {error}"))?;

    if response.starts_with("HTTP/1.1 200") && response.contains("\"status\":\"ok\"") {
        Ok(())
    } else {
        Err("Core health responseがreadyではありません".to_string())
    }
}

fn display_path(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod sidecar_tests {
    use super::*;

    #[test]
    fn shutdown_sends_authenticated_post_without_waiting_for_a_reply() {
        let listener = std::net::TcpListener::bind((LOOPBACK_HOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let mut connection = CoreConnectionPayload {
            base_url: format!("http://{address}"),
            token: "test-only".into(),
            status: "connected".into(),
            message: String::new(),
            managed_by_tauri: true,
        };
        // Deliberately do not accept or respond until the sender has returned.
        request_core_shutdown(&connection).unwrap();
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut request = String::new();
        stream.read_to_string(&mut request).unwrap();
        assert_eq!(
            request,
            format!("POST /api/desktop/shutdown HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer test-only\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        );
        connection.base_url = "http://example.invalid:1234".into();
        assert_eq!(
            request_core_shutdown(&connection).unwrap_err().kind(),
            std::io::ErrorKind::InvalidInput
        );
    }

    #[cfg(windows)]
    #[test]
    fn closing_the_job_handle_stops_the_attached_child() {
        const FIXTURE: &str = "MILFIYU_TEST_JOB_CHILD";
        if env::var_os(FIXTURE).is_some() {
            writeln!(std::io::stdout(), "JOB_CHILD_READY").unwrap();
            std::io::stdout().flush().unwrap();
            thread::sleep(Duration::from_secs(10));
            return;
        }
        let mut child = Command::new(env::current_exe().unwrap())
            .args([
                "--exact",
                "sidecar_tests::closing_the_job_handle_stops_the_attached_child",
            ])
            .env(FIXTURE, "1")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let job = sidecar_job::attach(&child)
            .inspect_err(|_| {
                terminate_child(&mut child);
            })
            .unwrap();
        // The job can terminate a process with exit code zero. Prove that this
        // exact fixture ran and was still alive immediately before close.
        let stdout = child.stdout.take().unwrap();
        assert!(BufReader::new(stdout)
            .lines()
            .map_while(Result::ok)
            .any(|line| line.ends_with("JOB_CHILD_READY")));
        assert!(child.try_wait().unwrap().is_none());
        drop(job);
        if !wait_for_child_exit(&mut child, Duration::from_secs(3)) {
            terminate_child(&mut child);
            panic!("child survived closing its job");
        }
    }

    #[test]
    fn override_is_only_used_in_development() {
        // Keep the process environment of other tests untouched.
        let executable = env::current_exe().unwrap().canonicalize().unwrap();
        if env::var_os("MILFIYU_TEST_SIDECAR_CHILD").is_none() {
            let status = Command::new(&executable)
                .args([
                    "--exact",
                    "sidecar_tests::override_is_only_used_in_development",
                ])
                .env("MILFIYU_TEST_SIDECAR_CHILD", "1")
                .env("MILFIYU_CORE_SIDECAR_PATH", &executable)
                .status()
                .unwrap();
            assert!(status.success());
            return;
        }
        let resolved = resolve_core_binary_path();
        #[cfg(all(dev, debug_assertions))]
        assert_eq!(resolved, Ok(executable));
        #[cfg(not(all(dev, debug_assertions)))]
        assert_eq!(resolved, bundled_core_binary_path(&executable));
    }

    #[test]
    fn bundle_accepts_only_a_regular_sibling() {
        let root = env::temp_dir().join(format!(
            "milfiyu-sidecar-{}",
            generate_session_token().unwrap()
        ));
        fs::create_dir(&root).unwrap();
        let app = root.join("desktop");
        let sibling = root.join(CORE_BINARY_NAME);
        let nested = root.join("sidecars").join(CORE_BINARY_NAME);
        fs::create_dir(root.join("sidecars")).unwrap();
        fs::write(&nested, b"fixture").unwrap();
        let error = bundled_core_binary_path(&app).unwrap_err();
        assert!(!error.contains("MILFIYU_CORE_SIDECAR_PATH"));
        assert!(bundled_core_binary_path(Path::new("relative/desktop")).is_err());
        fs::create_dir(&sibling).unwrap();
        assert!(bundled_core_binary_path(&app).is_err());
        fs::remove_dir(&sibling).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&nested, &sibling).unwrap();
            assert!(bundled_core_binary_path(&app).is_err());
            fs::remove_file(&sibling).unwrap();
        }
        fs::write(&sibling, b"fixture").unwrap();
        assert_eq!(bundled_core_binary_path(&app).unwrap(), sibling);
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod preference_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saved_effort_survives_disk_reload_and_a_bad_field_cannot_overwrite_preferences() {
        let path = env::temp_dir().join(format!(
            "milfiyu-effort-{}.json",
            generate_session_token().unwrap()
        ));
        let mut prefs = default_app_preferences();
        prefs.provider_settings.selected_provider_mode = ProviderMode::LlamaCpp;
        let local = &mut prefs.provider_settings.provider_settings_by_mode.llama_cpp;
        local.model = "local-model".into();
        local.reasoning_effort = Some(ReasoningEffort::Medium);
        write_app_preferences_file(&path, &prefs).unwrap();
        let (mut loaded, reset) = read_app_preferences_file(&path).unwrap();
        assert!(!reset);
        let restored = &mut loaded.provider_settings.provider_settings_by_mode.llama_cpp;
        assert_eq!(restored.reasoning_effort, Some(ReasoningEffort::Medium));
        restored.reasoning_effort = Some(ReasoningEffort::Invalid);
        let good = fs::read_to_string(&path).unwrap();
        assert!(write_app_preferences_file(&path, &loaded).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), good);
        fs::write(&path, good.replace("\"medium\"", "null")).unwrap();
        let (recovered, reset) = read_app_preferences_file(&path).unwrap();
        assert!(reset);
        let local = &recovered
            .provider_settings
            .provider_settings_by_mode
            .llama_cpp;
        assert_eq!(local.reasoning_effort, None);
        assert_eq!(local.model, "local-model");
        write_app_preferences_file(&path, &recovered).unwrap();
        assert!(!fs::read_to_string(&path)
            .unwrap()
            .contains("reasoningEffort"));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn reasoning_effort_round_trips_only_for_local_llama_cpp() {
        let defaults = serde_json::to_value(default_app_preferences()).unwrap();
        assert!(!defaults.to_string().contains("reasoningEffort"));
        for level in ["low", "medium", "high", "xhigh"] {
            let mut input = defaults.clone();
            let local = &mut input["providerSettings"]["providerSettingsByMode"]["llama_cpp"];
            local["model"] = json!("example");
            local["reasoningEffort"] = json!(level);
            local["apiKey"] = json!("never-saved");
            let prefs = preferences_for_save(serde_json::from_value(input).unwrap()).unwrap();
            let encoded = serde_json::to_string(&prefs).unwrap();
            assert!(!encoded.contains("never-saved"));
            assert_eq!(encoded.matches("reasoningEffort").count(), 1);
            let mut restored: AppPreferences = serde_json::from_str(&encoded).unwrap();
            assert!(!clear_invalid_reasoning_efforts(
                &mut restored.provider_settings
            ));
            let saved = serde_json::to_value(normalize_app_preferences(restored)).unwrap();
            assert_eq!(
                saved["providerSettings"]["providerSettingsByMode"]["llama_cpp"]["reasoningEffort"],
                level
            );
        }
    }

    #[test]
    fn invalid_reasoning_effort_is_rejected_on_save_and_recoverable_on_load() {
        for (mode, value, url, model) in [
            ("llama_cpp", json!(null), "http://localhost/v1", "local"),
            ("llama_cpp", json!(32), "http://localhost/v1", "local"),
            (
                "llama_cpp",
                json!({"low":null}),
                "http://localhost/v1",
                "local",
            ),
            ("llama_cpp", json!(" LOW "), "http://localhost/v1", "local"),
            (
                "llama_cpp",
                json!("low"),
                "https://example.invalid/v1",
                "local",
            ),
            ("llama_cpp", json!("high"), "", "local"),
            ("llama_cpp", json!("medium"), "http://[::1]/v1", " "),
            ("lm_studio", json!("medium"), "http://127.0.0.1/v1", "local"),
            (
                "openai",
                json!("xhigh"),
                "https://example.invalid/v1",
                "remote",
            ),
        ] {
            let mut input = serde_json::to_value(default_app_preferences()).unwrap();
            let item = &mut input["providerSettings"]["providerSettingsByMode"][mode];
            item["reasoningEffort"] = value;
            item["baseUrl"] = json!(url);
            item["model"] = json!(model);
            item["temperature"] = json!("0.7");
            let mut prefs: AppPreferences = serde_json::from_value(input).unwrap();
            assert!(preferences_for_save(prefs.clone()).is_err());
            assert!(clear_invalid_reasoning_efforts(
                &mut prefs.provider_settings
            ));
            let recovered = serde_json::to_value(normalize_app_preferences(prefs)).unwrap();
            assert!(!recovered.to_string().contains("reasoningEffort"));
            assert_eq!(
                recovered["providerSettings"]["providerSettingsByMode"][mode]["temperature"],
                "0.7"
            );
        }
    }

    #[test]
    fn provider_urls_are_checked_for_legacy_and_inactive_modes() {
        let mut prefs = default_provider_settings();
        prefs.base_url = "https://fixture@example.test".into();
        prefs.provider_settings_by_mode.ollama.base_url =
            "https://example.test/?temporary=fixture".into();
        let original = prefs.provider_settings_by_mode.openai.base_url.clone();
        assert!(clear_unsafe_provider_urls(&mut prefs));
        assert!(prefs.base_url.is_empty());
        assert!(prefs.provider_settings_by_mode.ollama.base_url.is_empty());
        assert_eq!(prefs.provider_settings_by_mode.openai.base_url, original);
        assert!(!clear_unsafe_provider_urls(&mut prefs));
    }

    #[test]
    fn ready_port_requires_the_child_protocol() {
        assert_eq!(read_ready_port(&b"MILFIYU_READY 4517\n"[..]), Some(4517));
        for line in [
            "",
            "4517\n",
            "MILFIYU_READY 0\n",
            "MILFIYU_READY 65536\n",
            "MILFIYU_READY 4517",
        ] {
            assert_eq!(read_ready_port(line.as_bytes()), None);
        }
    }

    #[test]
    fn legacy_preferences_keep_columns_and_provider_with_default_page_size() {
        let mut value = serde_json::to_value(default_app_preferences()).unwrap();
        value["segmentTable"] =
            serde_json::json!({"visibleColumns": ["speaker", "source", "translation"]});
        value["providerSettings"]["providerSettingsByMode"]["lm_studio"]["model"] =
            serde_json::json!("fixture-model");
        let preferences = normalize_app_preferences(serde_json::from_value(value).unwrap());
        assert_eq!(preferences.segment_table.page_size, 100);
        assert_eq!(
            preferences.segment_table.visible_columns,
            ["speaker", "source", "translation"]
        );
        assert_eq!(
            preferences
                .provider_settings
                .provider_settings_by_mode
                .lm_studio
                .model,
            "fixture-model"
        );
    }

    #[test]
    fn supported_page_sizes_survive_preference_round_trip() {
        for size in [100, 200, 500] {
            let mut preferences = default_app_preferences();
            preferences.segment_table.page_size = size;
            let json = serde_json::to_string(&preferences).unwrap();
            let restored = normalize_app_preferences(serde_json::from_str(&json).unwrap());
            assert_eq!(restored.segment_table.page_size, size);
        }
    }

    #[test]
    fn invalid_page_size_falls_back_without_losing_column_preferences() {
        for size in [
            serde_json::json!(0),
            serde_json::json!(501),
            serde_json::json!(-1),
            serde_json::json!(100.5),
            serde_json::json!("500"),
            serde_json::Value::Null,
        ] {
            let value = serde_json::json!({"visibleColumns": ["speaker", "source", "translation"], "pageSize": size});
            let preferences =
                normalize_segment_table_preferences(serde_json::from_value(value).unwrap());
            assert_eq!(preferences.page_size, 100);
            assert_eq!(
                preferences.visible_columns,
                ["speaker", "source", "translation"]
            );
        }
    }
}
