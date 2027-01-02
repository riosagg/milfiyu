use rusqlite::{params, Connection, Error as SqliteError, ErrorCode, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Component, PathBuf};
use std::process;
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    Arc,
};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

mod backup;
mod folder_creation;
mod layers;
mod projects;
mod storage;
use layers::qa::{check_current, CurrentQaRequest, QaRules};

use layers::characters::{
    create_character, delete_character, is_allowed_character_status, list_characters,
    normalized_aliases, update_character, CharacterCreateRequest, CharacterDeleteRequest,
    CharacterDeleteResponse, CharacterListRequest, CharacterListResponse, CharacterRecord,
    CharacterUpdateRequest,
};
use layers::context_preview::{
    build_context_preview, ContextPreviewRequest, ContextPreviewResponse,
};
use layers::export::{
    default_export_format, default_export_readiness, default_tabular_preset, delete_export_preset,
    list_export_presets, preview_export, save_export_preset, write_export,
    ExportPresetDeleteRequest, ExportPresetDeleteResponse, ExportPresetListRequest,
    ExportPresetListResponse, ExportPresetSaveRequest, ExportPresetSaveResponse,
    ExportPreviewRequest, ExportPreviewResponse, ExportWriteRequest, ExportWriteResponse,
};
use layers::glossary::{
    create_glossary_term, delete_glossary_term, is_allowed_glossary_status, list_glossary_terms,
    update_glossary_term, GlossaryCreateRequest, GlossaryDeleteRequest, GlossaryDeleteResponse,
    GlossaryListRequest, GlossaryListResponse, GlossaryTermRecord, GlossaryUpdateRequest,
};
#[cfg(test)]
use layers::imports::UTF8_BOM;
use layers::imports::{
    import_markdown, import_po, import_tabular, import_tbx, import_txt, import_xliff12,
    import_xliff20, list_import_jobs, preview_tabular_import, ImportJobListRequest,
    ImportJobListResponse, MarkdownImportRequest, MarkdownImportResponse, PoImportRequest,
    PoImportResponse, TabularColumnMapping, TabularColumnSelector, TabularFormat,
    TabularImportPreviewRequest, TabularImportPreviewResponse, TabularImportRequest,
    TabularImportResponse, TbxImportRequest, TbxImportResponse, TxtImportRequest,
    TxtImportResponse, Xliff12ImportRequest, Xliff12ImportResponse, Xliff20ImportRequest,
    Xliff20ImportResponse,
};
use layers::relations::{
    create_relation, delete_relation, is_allowed_relation_status, list_relations, update_relation,
    RelationCreateRequest, RelationDeleteRequest, RelationDeleteResponse, RelationListRequest,
    RelationListResponse, RelationRecord, RelationUpdateRequest,
};
use layers::segments::{
    clear_segment_source_correction, list_segments, reorder_segments, update_segment,
    update_segment_source_correction, SegmentListFilters, SegmentListItem, SegmentListRequest,
    SegmentListResponse, SegmentReorderRequest, SegmentReorderResponse,
    SegmentSourceCorrectionClearRequest, SegmentSourceCorrectionUpdateRequest,
    SegmentUpdateRequest,
};
#[cfg(test)]
use layers::translation::validate_provider_translation_content;
use layers::translation::{
    estimate_translation_context, execute_translation_run, is_allowed_translation_status,
    list_translations, preview_translation_run_plan, run_mock_translation,
    run_provider_translation_preview, run_provider_translation_preview_batch, update_translation,
    EstimateBudgetSource, MockTranslationRequest, MockTranslationResponse, MockTranslationStyle,
    OpenAiCompatibleProviderConfig, ProviderKind, ProviderTranslationPreviewBatchRequest,
    ProviderTranslationPreviewBatchResponse, ProviderTranslationPreviewRequest,
    ProviderTranslationPreviewResponse, ReasoningEffort, TranslationContextEstimateRequest,
    TranslationContextEstimateResponse, TranslationListRequest, TranslationListResponse,
    TranslationProfile, TranslationRecord, TranslationRunExecuteRequest,
    TranslationRunExecuteResponse, TranslationRunPlanPreviewRequest,
    TranslationRunPlanPreviewResponse, TranslationRunPlanTarget, TranslationUpdateRequest,
    DEFAULT_CONTEXT_TOKEN_BUDGET, DEFAULT_TRANSLATION_LIST_LIMIT, MAX_CONTEXT_TOKEN_BUDGET,
    MAX_TRANSLATION_LIST_LIMIT,
};
use layers::work_contexts::{
    create_work_context, delete_work_context, is_allowed_work_context_scope_type,
    is_allowed_work_context_status, list_work_contexts, update_work_context,
    WorkContextCreateRequest, WorkContextDeleteRequest, WorkContextDeleteResponse,
    WorkContextListRequest, WorkContextListResponse, WorkContextRecord, WorkContextUpdateRequest,
};
#[cfg(test)]
use projects::REQUIRED_PROJECT_DIRS;
use projects::{
    create_project, open_project, CreateProjectRequest, OpenProjectRequest, ProjectRecord,
};
#[cfg(test)]
use storage::{
    CHARACTERS_TABLE, CHARACTER_RELATIONS_TABLE, DB_APP_NAME, DB_INFO_TABLE, GLOSSARY_TERMS_TABLE,
    IMPORT_JOBS_TABLE, PROJECT_SCHEMA_VERSION, SEGMENTS_TABLE, WORK_CONTEXTS_TABLE,
};

const LOOPBACK_HOST: &str = "127.0.0.1";
const DEFAULT_PORT: u16 = 0;
const TOKEN_ENV: &str = "MILFIYU_CORE_TOKEN";
const MODE_ENV: &str = "MILFIYU_CORE_MODE";
const HTTP_DIAGNOSTIC_ENV: &str = "MILFIYU_CORE_HTTP_DIAGNOSTIC";
const MAX_ACTIVE_CONNECTIONS: usize = 16;
const MAX_OVERLOAD_RESPONDERS: usize = 2;
const MAX_ACTIVE_HTTP_REQUESTS: usize = 16;
const MAX_ACTIVE_WRITE_REQUESTS: usize = 1;
// Inside the Desktop shell's three-second grace period, not an extra wait.
const SHUTDOWN_WRITE_GRACE: Duration = Duration::from_secs(2);
const HTTP_READ_TIMEOUT: Duration = Duration::from_secs(30);
const HTTP_WRITE_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_HTTP_HEADER_BYTES: usize = 64 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 8 * 1024 * 1024;
const DEFAULT_IMPORT_LIST_LIMIT: i64 = 20;
const MAX_IMPORT_LIST_LIMIT: i64 = 100;
const DEFAULT_SEGMENT_LIST_LIMIT: i64 = 100;
const MAX_SEGMENT_LIST_LIMIT: i64 = 500;
const MAX_SEGMENT_TEXT_SEARCH_LEN: usize = 200;
const DEFAULT_SURROUNDING_SEGMENT_COUNT: usize = 1;
const MAX_SURROUNDING_SEGMENT_COUNT: usize = 3;
const MAX_MOCK_TRANSLATION_SEGMENT_IDS: usize = 20;
const DEFAULT_PROVIDER_TIMEOUT_MS: u64 = 300_000;
const MIN_PROVIDER_TIMEOUT_MS: u64 = 1_000;
const MAX_PROVIDER_TIMEOUT_MS: u64 = 3_600_000;
const DEFAULT_PROVIDER_TEMPERATURE: f64 = 0.2;

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct CreateProjectPayload {
    display_name: Option<String>,
    project_path: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct OpenProjectPayload {
    project_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DashboardSummaryPayload {
    project_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct LastProjectSetPayload {
    project_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct LastProjectStateFile {
    last_project_path: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct LastProjectResponse {
    last_project_path: Option<String>,
    updated_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct TxtImportPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
    skip_empty_lines: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct MarkdownImportPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct PoImportPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Xliff12ImportPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Xliff20ImportPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct TbxImportPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct TabularImportPreviewPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    format: Option<String>,
    has_header: Option<bool>,
    delimiter: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct TabularImportPayload {
    project_path: Option<String>,
    source_file_path: Option<String>,
    source_file_name: Option<String>,
    format: Option<String>,
    has_header: Option<bool>,
    delimiter: Option<String>,
    column_mapping: Option<TabularColumnMappingPayload>,
    source_language: Option<String>,
    target_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct TabularColumnMappingPayload {
    source_text: Option<serde_json::Value>,
    translated_text: Option<serde_json::Value>,
    external_id: Option<serde_json::Value>,
    speaker: Option<serde_json::Value>,
    listener: Option<serde_json::Value>,
    context: Option<serde_json::Value>,
    segment_type: Option<serde_json::Value>,
    status: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ExportPresetListPayload {
    project_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ExportPresetSavePayload {
    project_path: Option<String>,
    preset_id: Option<String>,
    display_name: Option<String>,
    base_preset: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ExportPresetDeletePayload {
    project_path: Option<String>,
    preset_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ImportJobListPayload {
    project_path: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SegmentListPayload {
    project_path: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
    filters: Option<SegmentListFiltersPayload>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SegmentListFiltersPayload {
    translation_status: Option<String>,
    segment_type: Option<String>,
    speaker_id: Option<String>,
    speaker_unset: Option<bool>,
    listener_id: Option<String>,
    listener_unset: Option<bool>,
    source_format: Option<String>,
    text_search: Option<String>,
    chapter_context_id: Option<String>,
    chapter_unset: Option<bool>,
    scene_context_id: Option<String>,
    scene_unset: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SegmentSourceCorrectionClearPayload {
    project_path: Option<String>,
    segment_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct TranslationListPayload {
    project_path: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
    status: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct CharacterDeletePayload {
    project_path: Option<String>,
    character_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct GlossaryDeletePayload {
    project_path: Option<String>,
    glossary_term_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct RelationDeletePayload {
    project_path: Option<String>,
    relation_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct WorkContextDeletePayload {
    project_path: Option<String>,
    work_context_id: Option<String>,
    id: Option<String>,
}

#[derive(Debug, Serialize)]
struct ProjectResponse<'a> {
    project: &'a ProjectRecord,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardSummaryResponse {
    segment_count: i64,
    translation_status_counts: DashboardTranslationStatusCounts,
    character_count: i64,
    relation_count: i64,
    glossary_count: i64,
    work_context_count: i64,
    import_count: i64,
    latest_import_name: Option<String>,
    latest_import_segments: Option<i64>,
    trace: DashboardSummaryTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardTranslationStatusCounts {
    untranslated: i64,
    #[serde(rename = "machine_translated")]
    machine_translated: i64,
    #[serde(rename = "needs_review")]
    needs_review: i64,
    reviewed: i64,
    #[serde(rename = "manual_fixed")]
    manual_fixed: i64,
    error: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardSummaryTrace {
    provider_called: bool,
    persisted: bool,
}

#[derive(Debug, Serialize)]
struct SegmentResponse {
    segment: SegmentListItem,
}

#[derive(Debug, Serialize)]
struct TranslationResponse {
    translation: TranslationRecord,
}

#[derive(Debug, Serialize)]
struct CharacterResponse {
    character: CharacterRecord,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GlossaryTermResponse {
    glossary_term: GlossaryTermRecord,
}

#[derive(Debug, Serialize)]
struct RelationResponse {
    relation: RelationRecord,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkContextResponse {
    work_context: WorkContextRecord,
}

#[derive(Debug, Serialize)]
struct ApiErrorBody<'a> {
    error: &'a str,
    message: &'a str,
}

#[derive(Debug, Serialize)]
struct HealthResponse<'a> {
    status: &'static str,
    version: &'static str,
    mode: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ServerConfig {
    port: u16,
    token: String,
    mode: String,
}

struct ServerState {
    config: ServerConfig,
    project_qa: layers::qa::project::sessions::Sessions,
    provider_call_active: AtomicBool,
    shutdown_requested: AtomicBool,
    active_connections: Arc<AtomicUsize>,
    active_overload_connections: Arc<AtomicUsize>,
    active_http_requests: AtomicUsize,
    active_write_requests: AtomicUsize,
    next_request_id: AtomicUsize,
}

impl ServerState {
    fn new(config: ServerConfig) -> Self {
        Self {
            config,
            project_qa: Default::default(),
            provider_call_active: AtomicBool::new(false),
            shutdown_requested: AtomicBool::new(false),
            active_connections: Arc::new(AtomicUsize::new(0)),
            active_overload_connections: Arc::new(AtomicUsize::new(0)),
            active_http_requests: AtomicUsize::new(0),
            active_write_requests: AtomicUsize::new(0),
            next_request_id: AtomicUsize::new(0),
        }
    }
}

struct ActiveRequestPermit<'a> {
    counter: &'a AtomicUsize,
}

impl Drop for ActiveRequestPermit<'_> {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
    }
}

struct ActiveConnectionPermit {
    counter: Arc<AtomicUsize>,
}

impl Drop for ActiveConnectionPermit {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
    }
}

fn acquire_active_request_permit(
    counter: &AtomicUsize,
    limit: usize,
) -> Option<ActiveRequestPermit<'_>> {
    let mut current = counter.load(Ordering::Acquire);

    loop {
        if current >= limit {
            return None;
        }

        match counter.compare_exchange_weak(
            current,
            current + 1,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) => return Some(ActiveRequestPermit { counter }),
            Err(next_current) => current = next_current,
        }
    }
}

fn acquire_active_connection_permit(
    counter: &Arc<AtomicUsize>,
    limit: usize,
) -> Option<ActiveConnectionPermit> {
    let mut current = counter.load(Ordering::Acquire);

    loop {
        if current >= limit {
            return None;
        }

        match counter.compare_exchange_weak(
            current,
            current + 1,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) => {
                return Some(ActiveConnectionPermit {
                    counter: Arc::clone(counter),
                })
            }
            Err(next_current) => current = next_current,
        }
    }
}

struct ProviderCallPermit<'a> {
    active: &'a AtomicBool,
}

impl Drop for ProviderCallPermit<'_> {
    fn drop(&mut self) {
        self.active.store(false, Ordering::Release);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct HttpRequest {
    request_line: String,
    headers: Vec<HttpHeader>,
    body: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct HttpHeader {
    name: String,
    value: String,
}

fn main() {
    let config = match load_config(env::args().skip(1)) {
        Ok(config) => config,
        Err(message) => {
            eprintln!("{message}");
            process::exit(2);
        }
    };

    if let Err(error) = run(config) {
        eprintln!("core-server failed: {error}");
        process::exit(1);
    }
}

fn run(config: ServerConfig) -> std::io::Result<()> {
    let listener = TcpListener::bind((LOOPBACK_HOST, config.port))?;
    listener.set_nonblocking(true)?;
    let address = listener.local_addr()?;
    let state = Arc::new(ServerState::new(config));

    if state.config.mode == "desktop" && state.config.port == 0 {
        let mut ready = std::io::stdout().lock();
        writeln!(ready, "MILFIYU_READY {}", address.port())?;
        ready.flush()?;
    } else {
        println!("core-server listening on http://{address}");
        println!("authorization required via Authorization: Bearer <launch-token>");
    }

    // Keep at most one accepted socket waiting when all bounded response slots are busy.
    let mut pending_connection = None;
    let mut last_qa_cleanup = Instant::now();
    while !state.shutdown_requested.load(Ordering::Acquire) {
        if last_qa_cleanup.elapsed() >= Duration::from_secs(1) {
            state.project_qa.expire(Instant::now());
            last_qa_cleanup = Instant::now();
        }
        if let Some((stream, request_id)) = pending_connection.take() {
            if let Err(stream) = handle_accepted_stream(stream, Arc::clone(&state), request_id) {
                pending_connection = Some((stream, request_id));
                thread::sleep(Duration::from_millis(10));
            }
            continue;
        }
        match listener.accept() {
            Ok((stream, _)) => {
                let request_id = state.next_request_id.fetch_add(1, Ordering::AcqRel) + 1;
                log_http_stage(request_id, "accepted", None, None, None, false);
                if let Err(stream) = handle_accepted_stream(stream, Arc::clone(&state), request_id)
                {
                    pending_connection = Some((stream, request_id));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(50));
            }
            Err(error) => eprintln!("connection failed: {error}"),
        }
    }

    Ok(())
}

fn handle_accepted_stream(
    stream: TcpStream,
    state: Arc<ServerState>,
    request_id: usize,
) -> Result<(), TcpStream> {
    let Some(connection_permit) =
        acquire_active_connection_permit(&state.active_connections, MAX_ACTIVE_CONNECTIONS)
    else {
        let Some(overload_permit) = acquire_active_connection_permit(
            &state.active_overload_connections,
            MAX_OVERLOAD_RESPONDERS,
        ) else {
            return Err(stream);
        };
        let spawn_result = thread::Builder::new()
            .name(format!("milfiyu-core-overload-{request_id}"))
            .spawn(move || {
                let _overload_permit = overload_permit;
                if let Err(error) = handle_overloaded_connection(stream, request_id) {
                    log_http_stage(
                        request_id,
                        "connection_overload_response_failed",
                        None,
                        None,
                        Some(error.to_string()),
                        true,
                    );
                }
            });
        if let Err(error) = spawn_result {
            log_http_stage(
                request_id,
                "thread_spawn_failed",
                None,
                None,
                Some(error.to_string()),
                true,
            );
        }
        return Ok(());
    };

    let state_for_thread = Arc::clone(&state);
    let spawn_result = thread::Builder::new()
        .name(format!("milfiyu-core-http-{request_id}"))
        .spawn(move || {
            let _connection_permit = connection_permit;
            log_http_stage(request_id, "thread_started", None, None, None, false);

            if let Err(error) = handle_connection(stream, state_for_thread, request_id) {
                log_http_stage(
                    request_id,
                    "connection_failed",
                    None,
                    None,
                    Some(error.to_string()),
                    true,
                );
            }
        });

    if let Err(error) = spawn_result {
        log_http_stage(
            request_id,
            "thread_spawn_failed",
            None,
            None,
            Some(error.to_string()),
            true,
        );
    }
    Ok(())
}

fn load_config<I>(args: I) -> Result<ServerConfig, String>
where
    I: IntoIterator<Item = String>,
{
    let mut port = DEFAULT_PORT;
    let mut args = args.into_iter();

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" => {
                let raw_port = args
                    .next()
                    .ok_or_else(|| "--port requires a numeric value".to_string())?;
                port = raw_port
                    .parse::<u16>()
                    .map_err(|_| format!("invalid --port value: {raw_port}"))?;
            }
            "--help" | "-h" => {
                return Err("usage: core-server [--port <port>]\nset MILFIYU_CORE_TOKEN to the per-launch token".to_string());
            }
            _ => return Err(format!("unknown argument: {arg}")),
        }
    }

    let token = env::var(TOKEN_ENV).map_err(|_| {
        format!("{TOKEN_ENV} is required. Tauri should provide a per-launch random token.")
    })?;

    if token.trim().is_empty() {
        return Err(format!("{TOKEN_ENV} must not be empty"));
    }
    if matches!(token.trim(), "example-dev-token" | "dev-token") {
        return Err(format!("{TOKEN_ENV} requires a fresh per-launch token"));
    }

    let mode = env::var(MODE_ENV).unwrap_or_else(|_| "development".to_string());

    Ok(ServerConfig { port, token, mode })
}

fn handle_connection(
    stream: TcpStream,
    state: Arc<ServerState>,
    request_id: usize,
) -> std::io::Result<()> {
    handle_connection_with_read_timeout(stream, state, request_id, HTTP_READ_TIMEOUT)
}

fn prepare_http_worker(stream: &TcpStream, write_timeout: Duration) -> std::io::Result<()> {
    // Windows can propagate the nonblocking listener mode to accepted sockets.
    // Worker reads need to wait for the remaining deadline between packets.
    stream.set_nonblocking(false)?;
    stream.set_write_timeout(Some(write_timeout))
}

fn handle_connection_with_read_timeout(
    mut stream: TcpStream,
    state: Arc<ServerState>,
    request_id: usize,
    read_timeout: Duration,
) -> std::io::Result<()> {
    prepare_http_worker(&stream, HTTP_WRITE_TIMEOUT)?;
    let request_bytes = match read_http_request_bytes_with_timeout(&mut stream, read_timeout) {
        Ok(bytes) => bytes,
        Err(error) => {
            log_http_stage(
                request_id,
                "request_read_failed",
                None,
                Some(error.status_code),
                Some(error.code.to_string()),
                true,
            );
            let response = response_with_request_cors(
                json_response(
                    error.status_code,
                    &serde_json::json!({ "error": error.code }).to_string(),
                ),
                &error.request_bytes,
            );
            return write_http_response(&mut stream, request_id, "(unread-request)", &response);
        }
    };

    if request_bytes.is_empty() {
        return Ok(());
    }

    let method_path = safe_request_method_path(&request_bytes);
    log_http_stage(
        request_id,
        "request_read",
        Some(&method_path),
        None,
        None,
        false,
    );
    log_http_stage(
        request_id,
        "handler_started",
        Some(&method_path),
        None,
        None,
        false,
    );

    let response = match catch_unwind(AssertUnwindSafe(|| {
        route_request_bytes(&request_bytes, &state)
    })) {
        Ok(response) => response,
        Err(_) => {
            eprintln!(
                "[milfiyu:core-http] request_id={request_id} stage=request_panic method_path={} returning structured error",
                safe_log_value(&method_path)
            );
            json_response(
                500,
                &ApiError::internal_with_code("request_panic", "request handling failed").body(),
            )
        }
    };
    let status = response_status_code(&response);
    log_http_stage(
        request_id,
        "handler_finished",
        Some(&method_path),
        status,
        None,
        false,
    );

    write_http_response(&mut stream, request_id, &method_path, &response)
}

fn write_http_response(
    stream: &mut TcpStream,
    request_id: usize,
    method_path: &str,
    response: &str,
) -> std::io::Result<()> {
    let status = response_status_code(response);

    if let Err(error) = stream.write_all(response.as_bytes()) {
        log_http_stage(
            request_id,
            "response_write_failed",
            Some(method_path),
            status,
            Some(error.to_string()),
            true,
        );
        return Err(error);
    }

    if let Err(error) = stream.flush() {
        log_http_stage(
            request_id,
            "response_flush_failed",
            Some(method_path),
            status,
            Some(error.to_string()),
            true,
        );
        return Err(error);
    }

    log_http_stage(
        request_id,
        "response_flushed",
        Some(method_path),
        status,
        None,
        false,
    );
    Ok(())
}

fn handle_overloaded_connection(mut stream: TcpStream, request_id: usize) -> std::io::Result<()> {
    let timeout = Duration::from_millis(500);
    prepare_http_worker(&stream, timeout)?;
    let request_bytes = read_http_request_bytes_with_timeout(&mut stream, timeout)
        .unwrap_or_else(|error| error.request_bytes);
    let method_path = if request_bytes.is_empty() {
        None
    } else {
        Some(safe_request_method_path(&request_bytes))
    };
    let response = overloaded_response_with_request_cors(&request_bytes);
    let status = response_status_code(&response);

    log_http_stage(
        request_id,
        "connection_overloaded",
        method_path.as_deref(),
        status,
        None,
        true,
    );
    stream.write_all(response.as_bytes())?;
    stream.flush()
}

fn safe_request_method_path(request: &[u8]) -> String {
    let Ok(text) = std::str::from_utf8(request) else {
        return "(invalid-request)".to_string();
    };
    let Some(line) = text.lines().next() else {
        return "(empty-request)".to_string();
    };
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("(missing-method)");
    let path = parts
        .next()
        .unwrap_or("(missing-path)")
        .split(['?', '#'])
        .next()
        .unwrap_or("(missing-path)");
    format!("{method} {path}")
}

fn overloaded_response_with_request_cors(request: &[u8]) -> String {
    response_with_request_cors(json_response(503, &core_busy_error().body()), request)
}

fn response_with_request_cors(response: String, request: &[u8]) -> String {
    let allowed_origin = parse_http_request(request)
        .ok()
        .and_then(|request| request_origin(&request.headers).and_then(allowed_cors_origin));
    with_cors_headers(response, allowed_origin.as_deref())
}

fn response_status_code(response: &str) -> Option<u16> {
    response
        .strip_prefix("HTTP/1.1 ")?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}

fn log_http_stage(
    request_id: usize,
    stage: &str,
    method_path: Option<&str>,
    status: Option<u16>,
    error: Option<String>,
    always: bool,
) {
    if !always && !http_stage_diagnostics_enabled() {
        return;
    }

    let method_path = method_path
        .map(safe_log_value)
        .unwrap_or_else(|| "-".to_string());
    let status = status
        .map(|value| value.to_string())
        .unwrap_or_else(|| "-".to_string());
    let error = error
        .map(|value| safe_log_value(&value))
        .unwrap_or_else(|| "-".to_string());

    eprintln!(
        "[milfiyu:core-http] request_id={request_id} stage={} method_path={} status={} error={}",
        safe_log_value(stage),
        method_path,
        status,
        error
    );
}

fn http_stage_diagnostics_enabled() -> bool {
    match env::var(HTTP_DIAGNOSTIC_ENV) {
        Ok(value) => {
            let normalized = value.trim();
            normalized == "1"
                || normalized.eq_ignore_ascii_case("true")
                || normalized.eq_ignore_ascii_case("yes")
        }
        Err(_) => false,
    }
}

fn safe_log_value(value: &str) -> String {
    let mut output = String::new();
    let mut truncated = false;

    for (index, character) in value.chars().enumerate() {
        if index >= 160 {
            truncated = true;
            break;
        }

        if character.is_control() || character.is_whitespace() {
            output.push('_');
        } else {
            output.push(character);
        }
    }

    if truncated {
        output.push_str("...");
    }

    output
}

#[derive(Debug)]
struct HttpRequestReadError {
    status_code: u16,
    code: &'static str,
    request_bytes: Vec<u8>,
}

fn http_read_error(
    status_code: u16,
    code: &'static str,
    mut request_bytes: Vec<u8>,
) -> HttpRequestReadError {
    request_bytes.truncate(MAX_HTTP_HEADER_BYTES);
    HttpRequestReadError {
        status_code,
        code,
        request_bytes,
    }
}

fn read_http_request_bytes_with_timeout(
    stream: &mut TcpStream,
    timeout: Duration,
) -> Result<Vec<u8>, HttpRequestReadError> {
    let deadline = Instant::now() + timeout;
    let mut buffer = Vec::new();
    let mut chunk = [0; 4096];
    let mut expected_length = None;

    loop {
        if expected_length.is_none() {
            if let Some(body_start) = find_header_end(&buffer) {
                if body_start > MAX_HTTP_HEADER_BYTES {
                    return Err(http_read_error(431, "headers_too_large", buffer));
                }
                let (_, content_length) = match http_body_start_and_length(&buffer) {
                    Ok(Some(lengths)) => lengths,
                    _ => return Err(http_read_error(400, "bad_request", buffer)),
                };
                if content_length > MAX_HTTP_BODY_BYTES {
                    return Err(http_read_error(413, "request_too_large", buffer));
                }
                expected_length = Some(body_start + content_length);
            } else if buffer.len() >= MAX_HTTP_HEADER_BYTES {
                return Err(http_read_error(431, "headers_too_large", buffer));
            }
        }
        if let Some(length) = expected_length.filter(|length| buffer.len() >= *length) {
            buffer.truncate(length);
            return Ok(buffer);
        }

        // Bound the entire receive phase, not just the idle time between bytes.
        let Some(remaining) = deadline
            .checked_duration_since(Instant::now())
            .filter(|time| !time.is_zero())
        else {
            return Err(http_read_error(408, "request_timeout", buffer));
        };
        if stream.set_read_timeout(Some(remaining)).is_err() {
            return Err(http_read_error(400, "request_read_failed", buffer));
        }
        let bytes_read = match stream.read(&mut chunk) {
            Ok(0) if buffer.is_empty() => return Ok(buffer),
            Ok(0) => return Err(http_read_error(400, "incomplete_request", buffer)),
            Ok(count) => count,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                ) =>
            {
                return Err(http_read_error(408, "request_timeout", buffer));
            }
            Err(_) => return Err(http_read_error(400, "request_read_failed", buffer)),
        };
        buffer.extend_from_slice(&chunk[..bytes_read]);
    }
}

fn http_body_start_and_length(buffer: &[u8]) -> Result<Option<(usize, usize)>, ()> {
    let Some(header_end) = find_header_end(buffer) else {
        return Ok(None);
    };
    let headers = String::from_utf8_lossy(&buffer[..header_end]);
    let mut content_length = None;
    for line in headers
        .lines()
        .skip(1)
        .filter(|line| !line.trim().is_empty())
    {
        let (name, value) = line.split_once(':').ok_or(())?;
        if name.trim().eq_ignore_ascii_case("transfer-encoding") {
            return Err(());
        }
        if name.trim().eq_ignore_ascii_case("content-length") {
            if content_length.is_some()
                || value.trim().is_empty()
                || !value.trim().bytes().all(|byte| byte.is_ascii_digit())
            {
                return Err(());
            }
            content_length = Some(value.trim().parse::<usize>().map_err(|_| ())?);
        }
    }
    Ok(Some((header_end, content_length.unwrap_or(0))))
}

fn find_header_end(buffer: &[u8]) -> Option<usize> {
    buffer
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .map(|position| position + 4)
        .or_else(|| {
            buffer
                .windows(2)
                .position(|window| window == b"\n\n")
                .map(|position| position + 2)
        })
}

fn route_request_bytes(request: &[u8], state: &ServerState) -> String {
    match parse_http_request(request) {
        Ok(request) => route_request(&request, state),
        Err(_) => json_response(400, r#"{"error":"bad_request"}"#),
    }
}

fn parse_http_request(request: &[u8]) -> Result<HttpRequest, String> {
    let body_start =
        find_header_end(request).ok_or_else(|| "missing header separator".to_string())?;
    let header_bytes = &request[..body_start];
    let header_text =
        std::str::from_utf8(header_bytes).map_err(|_| "headers must be valid utf-8".to_string())?;
    let mut lines = header_text.lines();
    let request_line = lines
        .next()
        .ok_or_else(|| "missing request line".to_string())?
        .to_string();
    let headers = lines
        .take_while(|line| !line.trim().is_empty())
        .filter_map(|line| {
            let (name, value) = line.split_once(':')?;
            Some(HttpHeader {
                name: name.trim().to_string(),
                value: value.trim().to_string(),
            })
        })
        .collect();

    Ok(HttpRequest {
        request_line,
        headers,
        body: request[body_start..].to_vec(),
    })
}

fn route_request(request: &HttpRequest, state: &ServerState) -> String {
    let allowed_cors_origin =
        request_origin(&request.headers).and_then(|origin| allowed_cors_origin(origin));

    if request.request_line.trim().is_empty() {
        return with_cors_headers(
            json_response(400, r#"{"error":"bad_request"}"#),
            allowed_cors_origin.as_deref(),
        );
    };

    let mut parts = request.request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let path = parts.next().unwrap_or_default();

    if method == "OPTIONS" {
        return with_cors_headers(json_response(204, ""), allowed_cors_origin.as_deref());
    }

    if !is_authorized(&request.headers, &state.config.token) {
        return with_cors_headers(
            json_response(401, r#"{"error":"unauthorized"}"#),
            allowed_cors_origin.as_deref(),
        );
    }

    let Some(_active_request_permit) =
        acquire_active_request_permit(&state.active_http_requests, MAX_ACTIVE_HTTP_REQUESTS)
    else {
        return with_cors_headers(
            json_response(503, &core_busy_error().body()),
            allowed_cors_origin.as_deref(),
        );
    };

    let active_write_permit = if is_write_request(method, path) {
        match acquire_write_permit(state, path) {
            Some(permit) => Some(permit),
            None => {
                return with_cors_headers(
                    json_response(503, &core_busy_error().body()),
                    allowed_cors_origin.as_deref(),
                );
            }
        }
    } else {
        None
    };

    let response = match (method, path) {
        ("GET", "/api/health") => json_response(200, &health_body(&state.config.mode)),
        ("POST", "/api/desktop/shutdown") => handle_desktop_shutdown(state),
        (_, "/api/desktop/shutdown") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/dev/last-project/get") => handle_dev_last_project_get(),
        (_, "/api/dev/last-project/get") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/dev/last-project/set") => handle_dev_last_project_set(&request.body),
        (_, "/api/dev/last-project/set") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/dev/last-project/clear") => handle_dev_last_project_clear(),
        (_, "/api/dev/last-project/clear") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/backups/create") => {
            backup::handle_create(&request.body, || drop(active_write_permit))
        }
        ("POST", "/api/projects/backups/list") => backup::handle_list(&request.body),
        ("POST", "/api/projects/backups/automatic/status") => {
            backup::automatic::status(&request.body)
        }
        ("POST", "/api/projects/backups/automatic/configure") => {
            backup::automatic::configure(&request.body)
        }
        ("POST", "/api/projects/backups/automatic/check") => {
            backup::automatic::check(&request.body, state)
        }
        ("POST", "/api/projects/backups/verify") => backup::handle_verify(&request.body),
        ("POST", "/api/projects/backups/inspect-folder") => {
            backup::restore::inspect_folder(&request.body)
        }
        ("POST", "/api/projects/backups/restore") => backup::restore::handle_restore(&request.body),
        (
            _,
            "/api/projects/backups/create"
            | "/api/projects/backups/automatic/status"
            | "/api/projects/backups/automatic/configure"
            | "/api/projects/backups/automatic/check"
            | "/api/projects/backups/list"
            | "/api/projects/backups/verify"
            | "/api/projects/backups/inspect-folder"
            | "/api/projects/backups/restore",
        ) => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/projects/dashboard/summary") => handle_dashboard_summary(&request.body),
        (_, "/api/projects/dashboard/summary") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translations/history") => {
            handle_translation_history(&request.body, false)
        }
        ("POST", "/api/projects/translations/restore") => {
            handle_translation_history(&request.body, true)
        }
        (_, "/api/projects/translations/history" | "/api/projects/translations/restore") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translations/update") => handle_translation_update(&request.body),
        (_, "/api/projects/translations/update") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translations/search") => {
            match layers::translation::search::search(&request.body) {
                Ok(response) => json_response(
                    200,
                    &serde_json::to_string(&response).expect("serialize search results"),
                ),
                Err(error) => json_response(error.status_code, &error.body()),
            }
        }
        ("POST", "/api/projects/translations/list") => handle_translation_list(&request.body),
        (_, "/api/projects/translations/list" | "/api/projects/translations/search") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/export/preview") => handle_export_preview(&request.body),
        (_, "/api/projects/export/preview") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/export/write") => handle_export_write(&request.body),
        (_, "/api/projects/export/write") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/export-presets/list") => handle_export_preset_list(&request.body),
        (_, "/api/projects/export-presets/list") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/export-presets/save") => handle_export_preset_save(&request.body),
        (_, "/api/projects/export-presets/save") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/export-presets/delete") => {
            handle_export_preset_delete(&request.body)
        }
        (_, "/api/projects/export-presets/delete") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translation/mock") => handle_mock_translation(&request.body),
        (_, "/api/projects/translation/mock") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translation/provider-preview") => {
            handle_provider_translation_preview_guarded(&request.body, state)
        }
        (_, "/api/projects/translation/provider-preview") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translation/provider-preview-batch") => {
            handle_provider_translation_preview_batch_guarded(&request.body, state)
        }
        (_, "/api/projects/translation/provider-preview-batch") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("GET", "/api/translation/qa/capabilities") => json_response(
            200,
            &serde_json::json!({"checkers": layers::qa::engine::catalog()}).to_string(),
        ),
        (_, "/api/translation/qa/capabilities") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translation/qa") => handle_translation_qa(&request.body),
        ("POST", "/api/projects/translation/qa/project/start") => {
            project_qa_response(state.project_qa.start(&request.body))
        }
        ("POST", "/api/projects/translation/qa/project/step") => {
            project_qa_response(state.project_qa.step(&request.body))
        }
        ("POST", "/api/projects/translation/qa/project/close") => {
            project_qa_response(state.project_qa.close(&request.body))
        }
        (
            _,
            "/api/projects/translation/qa"
            | "/api/projects/translation/qa/project/start"
            | "/api/projects/translation/qa/project/step"
            | "/api/projects/translation/qa/project/close",
        ) => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/projects/translation/context-estimate") => {
            handle_translation_context_estimate(&request.body)
        }
        (_, "/api/projects/translation/context-estimate") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translation/run-plan/preview") => {
            handle_translation_run_plan_preview(&request.body)
        }
        (_, "/api/projects/translation/run-plan/preview") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translation/run/recovery") => handle_run_recovery(&request.body),
        (_, "/api/projects/translation/run/recovery") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/translation/run/execute") => {
            handle_translation_run_execute_guarded(&request.body, state)
        }
        (_, "/api/projects/translation/run/execute") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/context/preview") => handle_context_preview(&request.body),
        (_, "/api/projects/context/preview") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/work-contexts/update") => handle_work_context_update(&request.body),
        (_, "/api/projects/work-contexts/update") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/work-contexts/delete") => handle_work_context_delete(&request.body),
        (_, "/api/projects/work-contexts/delete") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/work-contexts/list") => handle_work_context_list(&request.body),
        (_, "/api/projects/work-contexts/list") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/work-contexts/create") => handle_work_context_create(&request.body),
        (_, "/api/projects/work-contexts/create") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/relations/update") => handle_relation_update(&request.body),
        (_, "/api/projects/relations/update") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/relations/delete") => handle_relation_delete(&request.body),
        (_, "/api/projects/relations/delete") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/relations/list") => handle_relation_list(&request.body),
        (_, "/api/projects/relations/list") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/relations/create") => handle_relation_create(&request.body),
        (_, "/api/projects/relations/create") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/glossary/update") => handle_glossary_update(&request.body),
        (_, "/api/projects/glossary/update") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/glossary/delete") => handle_glossary_delete(&request.body),
        (_, "/api/projects/glossary/delete") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/glossary/list") => handle_glossary_list(&request.body),
        (_, "/api/projects/glossary/list") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/glossary/create") => handle_glossary_create(&request.body),
        (_, "/api/projects/glossary/create") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/characters/update") => handle_character_update(&request.body),
        (_, "/api/projects/characters/update") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/characters/delete") => handle_character_delete(&request.body),
        (_, "/api/projects/characters/delete") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/characters/list") => handle_character_list(&request.body),
        (_, "/api/projects/characters/list") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/characters/create") => handle_character_create(&request.body),
        (_, "/api/projects/characters/create") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/segments/source-correction/update") => {
            handle_segment_source_correction_update(&request.body)
        }
        (_, "/api/projects/segments/source-correction/update") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/segments/source-correction/clear") => {
            handle_segment_source_correction_clear(&request.body)
        }
        (_, "/api/projects/segments/source-correction/clear") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/segments/reorder") => handle_segment_reorder(&request.body),
        (_, "/api/projects/segments/reorder") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/segments/save") => handle_segment_save(&request.body),
        (_, "/api/projects/segments/save") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/segments/update") => handle_segment_update(&request.body),
        (_, "/api/projects/segments/update") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/segments/list") => handle_segment_list(&request.body),
        (_, "/api/projects/segments/list") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/imports/list") => handle_import_jobs_list(&request.body),
        (_, "/api/projects/imports/list") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/import/txt") => handle_txt_import(&request.body),
        (_, "/api/projects/import/txt") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/projects/import/markdown") => handle_markdown_import(&request.body),
        (_, "/api/projects/import/markdown") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/import/po") => handle_po_import(&request.body),
        (_, "/api/projects/import/po") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/projects/import/xliff12") => handle_xliff12_import(&request.body),
        (_, "/api/projects/import/xliff12") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/import/xliff20") => handle_xliff20_import(&request.body),
        (_, "/api/projects/import/xliff20") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/import/tbx") => handle_tbx_import(&request.body),
        (_, "/api/projects/import/tbx") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/projects/import/tabular/preview") => {
            handle_tabular_import_preview(&request.body)
        }
        (_, "/api/projects/import/tabular/preview") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/import/tabular") => handle_tabular_import(&request.body),
        (_, "/api/projects/import/tabular") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        ("POST", "/api/projects/open") => handle_open_project(&request.body),
        (_, "/api/projects/open") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        ("POST", "/api/projects") => handle_create_project(&request.body),
        ("POST", "/api/projects/create-in-folder") => folder_creation::handle(&request.body),
        (_, "/api/projects/create-in-folder") => {
            json_response(405, r#"{"error":"method_not_allowed"}"#)
        }
        (_, "/api/projects") => json_response(405, r#"{"error":"method_not_allowed"}"#),
        _ => json_response(404, r#"{"error":"not_found"}"#),
    };

    with_cors_headers(response, allowed_cors_origin.as_deref())
}

fn acquire_write_permit<'a>(state: &'a ServerState, path: &str) -> Option<ActiveRequestPermit<'a>> {
    let acquire =
        || acquire_active_request_permit(&state.active_write_requests, MAX_ACTIVE_WRITE_REQUESTS);
    let permit = acquire();
    if permit.is_some() || path != "/api/desktop/shutdown" || state.config.mode != "desktop" {
        return permit;
    }
    // The shell sends one authenticated shutdown request. A transiently busy
    // writer must finish before shutdown, without making other writes queue.
    let deadline = Instant::now() + SHUTDOWN_WRITE_GRACE;
    loop {
        thread::sleep(
            deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(20)),
        );
        if Instant::now() >= deadline {
            return None;
        }
        if let Some(permit) = acquire() {
            return Some(permit);
        }
    }
}

fn handle_desktop_shutdown(state: &ServerState) -> String {
    if state.config.mode != "desktop" {
        let error = ApiError::not_found("not_found", "desktop shutdown is unavailable");
        return json_response(error.status_code, &error.body());
    }

    state.shutdown_requested.store(true, Ordering::Release);
    json_response(200, r#"{"status":"shutting_down"}"#)
}

fn is_write_request(method: &str, path: &str) -> bool {
    if method != "POST" {
        return false;
    }

    matches!(
        path,
        "/api/dev/last-project/set"
            | "/api/dev/last-project/clear"
            | "/api/desktop/shutdown"
            | "/api/projects"
            | "/api/projects/create-in-folder"
            | "/api/projects/open"
            | "/api/projects/backups/create"
            | "/api/projects/backups/automatic/configure"
            | "/api/projects/backups/restore"
            | "/api/projects/characters/create"
            | "/api/projects/characters/update"
            | "/api/projects/characters/delete"
            | "/api/projects/glossary/create"
            | "/api/projects/glossary/update"
            | "/api/projects/glossary/delete"
            | "/api/projects/relations/create"
            | "/api/projects/relations/update"
            | "/api/projects/relations/delete"
            | "/api/projects/work-contexts/create"
            | "/api/projects/work-contexts/update"
            | "/api/projects/work-contexts/delete"
            | "/api/projects/segments/update"
            | "/api/projects/segments/save"
            | "/api/projects/segments/source-correction/update"
            | "/api/projects/segments/source-correction/clear"
            | "/api/projects/segments/reorder"
            | "/api/projects/translations/update"
            | "/api/projects/translations/restore"
            | "/api/projects/translation/run/execute"
            | "/api/projects/import/txt"
            | "/api/projects/import/markdown"
            | "/api/projects/import/po"
            | "/api/projects/import/xliff12"
            | "/api/projects/import/xliff20"
            | "/api/projects/import/tbx"
            | "/api/projects/import/tabular"
            | "/api/projects/export/write"
            | "/api/projects/export-presets/save"
            | "/api/projects/export-presets/delete"
    )
}

fn request_origin(headers: &[HttpHeader]) -> Option<&str> {
    headers
        .iter()
        .find(|header| header.name.eq_ignore_ascii_case("origin"))
        .map(|header| header.value.as_str())
}

fn allowed_cors_origin(origin: &str) -> Option<String> {
    if origin
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return None;
    }

    if origin == "tauri://localhost"
        || origin == "http://tauri.localhost"
        || origin == "https://tauri.localhost"
    {
        return Some(origin.to_string());
    }

    for prefix in ["http://127.0.0.1", "http://localhost", "http://[::1]"] {
        if let Some(rest) = origin.strip_prefix(prefix) {
            if rest.is_empty()
                || rest.strip_prefix(':').is_some_and(|port| {
                    !port.is_empty() && port.chars().all(|ch| ch.is_ascii_digit())
                })
            {
                return Some(origin.to_string());
            }
        }
    }

    None
}

fn with_cors_headers(response: String, allowed_origin: Option<&str>) -> String {
    let Some(origin) = allowed_origin else {
        return response;
    };
    let Some(header_end) = response.find("\r\n") else {
        return response;
    };

    let cors_headers = format!(
        "Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\n"
    );
    let mut output = String::with_capacity(response.len() + cors_headers.len());
    output.push_str(&response[..header_end + 2]);
    output.push_str(&cors_headers);
    output.push_str(&response[header_end + 2..]);
    output
}

fn is_authorized(headers: &[HttpHeader], token: &str) -> bool {
    header_value(headers, "authorization").is_some_and(|value| {
        let mut parts = value.split_whitespace();
        let Some(scheme) = parts.next() else {
            return false;
        };
        let Some(provided_token) = parts.next() else {
            return false;
        };

        scheme.eq_ignore_ascii_case("bearer") && provided_token == token && parts.next().is_none()
    })
}

fn header_value<'a>(headers: &'a [HttpHeader], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|header| header.name.eq_ignore_ascii_case(name))
        .map(|header| header.value.as_str())
}

fn health_body(mode: &str) -> String {
    serde_json::to_string(&HealthResponse {
        status: "ok",
        version: env!("CARGO_PKG_VERSION"),
        mode,
    })
    .expect("health response should serialize")
}

fn handle_create_project(body: &[u8]) -> String {
    match parse_create_project_request(body).and_then(create_project) {
        Ok(project) => json_response(201, &project_response_body(&project)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_open_project(body: &[u8]) -> String {
    match parse_open_project_request(body).and_then(open_project) {
        Ok(project) => json_response(200, &project_response_body(&project)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_dashboard_summary(body: &[u8]) -> String {
    match parse_dashboard_summary_request(body).and_then(build_dashboard_summary) {
        Ok(response) => json_response(200, &dashboard_summary_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_dev_last_project_get() -> String {
    handle_dev_last_project_get_at(default_dev_last_project_state_path())
}

fn handle_dev_last_project_get_at(state_path: PathBuf) -> String {
    match read_last_project_state(&state_path) {
        Ok(response) => json_response(200, &last_project_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_dev_last_project_set(body: &[u8]) -> String {
    handle_dev_last_project_set_at(body, default_dev_last_project_state_path())
}

fn handle_dev_last_project_set_at(body: &[u8], state_path: PathBuf) -> String {
    match parse_last_project_set_request(body)
        .and_then(|project_path| write_last_project_state(&state_path, project_path))
    {
        Ok(response) => json_response(200, &last_project_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_dev_last_project_clear() -> String {
    handle_dev_last_project_clear_at(default_dev_last_project_state_path())
}

fn handle_dev_last_project_clear_at(state_path: PathBuf) -> String {
    match clear_last_project_state(&state_path) {
        Ok(response) => json_response(200, &last_project_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_txt_import(body: &[u8]) -> String {
    match parse_txt_import_request(body).and_then(import_txt) {
        Ok(response) => json_response(201, &txt_import_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_markdown_import(body: &[u8]) -> String {
    match parse_markdown_import_request(body).and_then(import_markdown) {
        Ok(response) => json_response(201, &markdown_import_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_po_import(body: &[u8]) -> String {
    match parse_po_import_request(body).and_then(import_po) {
        Ok(response) => json_response(201, &po_import_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_xliff12_import(body: &[u8]) -> String {
    match parse_xliff12_import_request(body).and_then(import_xliff12) {
        Ok(response) => json_response(201, &xliff12_import_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_xliff20_import(body: &[u8]) -> String {
    match parse_xliff20_import_request(body).and_then(import_xliff20) {
        Ok(response) => json_response(201, &xliff20_import_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_tbx_import(body: &[u8]) -> String {
    match parse_tbx_import_request(body).and_then(import_tbx) {
        Ok(response) => json_response(201, &tbx_import_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_tabular_import_preview(body: &[u8]) -> String {
    match parse_tabular_import_preview_request(body).and_then(preview_tabular_import) {
        Ok(response) => json_response(200, &tabular_import_preview_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_tabular_import(body: &[u8]) -> String {
    match parse_tabular_import_request(body).and_then(import_tabular) {
        Ok(response) => json_response(201, &tabular_import_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_import_jobs_list(body: &[u8]) -> String {
    match parse_import_jobs_list_request(body).and_then(list_import_jobs) {
        Ok(response) => json_response(200, &import_jobs_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_segment_list(body: &[u8]) -> String {
    match parse_segment_list_request(body).and_then(list_segments) {
        Ok(response) => json_response(200, &segment_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_segment_save(body: &[u8]) -> String {
    use layers::segments::{save_segment, SegmentEdit};
    let result = (|| {
        let value: serde_json::Value = serde_json::from_slice(body).map_err(|_| {
            ApiError::bad_request("invalid_json", "request body must be valid JSON")
        })?;
        let invalid = || ApiError::bad_request("validation_error", "invalid segment edit");
        let fields = value.as_object().ok_or_else(invalid)?;
        if fields.keys().any(|k| {
            !matches!(
                k.as_str(),
                "projectPath"
                    | "segmentId"
                    | "expectedRevision"
                    | "expectedInputRevision"
                    | "segmentType"
                    | "speakerId"
                    | "listenerId"
                    | "mappingStatus"
                    | "correctedSourceText"
                    | "translatedText"
                    | "translationStatus"
            )
        }) {
            return Err(invalid());
        }
        let request = parse_segment_fields(fields)?;
        let correction = match fields.get("correctedSourceText") {
            None => None,
            Some(serde_json::Value::Null) => Some(None),
            Some(_) => Some(Some(required_source_correction_text_field(
                fields,
                "correctedSourceText",
            )?)),
        };
        let translation = match (
            fields.contains_key("translatedText"),
            fields.contains_key("translationStatus"),
        ) {
            (true, true) => {
                let r = parse_translation_fields(fields)?;
                if r.translation_status.is_none() {
                    return Err(invalid());
                }
                Some(r)
            }
            (false, false) => None,
            _ => return Err(invalid()),
        };
        let edit = SegmentEdit {
            expected_input: Some(
                revision_field(fields, "expectedInputRevision", 0)?.ok_or_else(invalid)?,
            ),
            expected_translation: Some(
                revision_field(fields, "expectedRevision", 0)?.ok_or_else(invalid)?,
            ),
            correction,
            translation,
        };
        save_segment(request, edit)
    })();
    match result {
        Ok(segment) => json_response(200, &segment_response_body(segment)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_segment_update(body: &[u8]) -> String {
    match parse_segment_update_request(body).and_then(update_segment) {
        Ok(segment) => json_response(200, &segment_response_body(segment)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_segment_source_correction_update(body: &[u8]) -> String {
    match parse_segment_source_correction_update_request(body)
        .and_then(update_segment_source_correction)
    {
        Ok(segment) => json_response(200, &segment_response_body(segment)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_segment_source_correction_clear(body: &[u8]) -> String {
    match parse_segment_source_correction_clear_request(body)
        .and_then(clear_segment_source_correction)
    {
        Ok(segment) => json_response(200, &segment_response_body(segment)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_segment_reorder(body: &[u8]) -> String {
    match parse_segment_reorder_request(body).and_then(reorder_segments) {
        Ok(response) => json_response(200, &segment_reorder_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_translation_list(body: &[u8]) -> String {
    match parse_translation_list_request(body).and_then(list_translations) {
        Ok(response) => json_response(200, &translation_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn revision_field(
    object: &serde_json::Map<String, serde_json::Value>,
    field: &str,
    min: i64,
) -> Result<Option<i64>, ApiError> {
    object
        .get(field)
        .map(|v| {
            v.as_i64()
                .filter(|n| (min..=9_007_199_254_740_991).contains(n))
                .ok_or_else(|| {
                    ApiError::bad_request("validation_error", "invalid translation revision")
                })
        })
        .transpose()
}

fn handle_translation_history(body: &[u8], restore: bool) -> String {
    use layers::translation::history;
    let result = (|| -> Result<String, ApiError> {
        let value: serde_json::Value = serde_json::from_slice(body).map_err(|_| {
            ApiError::bad_request("invalid_json", "request body must be valid JSON")
        })?;
        let object = value.as_object().ok_or_else(|| {
            ApiError::bad_request("validation_error", "request body must be a JSON object")
        })?;
        reject_translation_provider_fields(object)?;
        let path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
        let segment = required_field(json_string_field(object, "segmentId")?, "segmentId")?;
        if restore {
            let id = revision_field(object, "historyId", 1)?.ok_or_else(|| {
                ApiError::bad_request("validation_error", "historyId is required")
            })?;
            let expected = revision_field(object, "expectedRevision", 0)?.ok_or_else(|| {
                ApiError::bad_request("validation_error", "expectedRevision is required")
            })?;
            let row = history::save_checked(
                history::Change::Restore {
                    path,
                    segment,
                    id,
                    expected,
                },
                revision_field(object, "expectedInputRevision", 0)?,
                None,
            )?;
            Ok(translation_response_body(row))
        } else {
            let page = history::list(path, segment, revision_field(object, "beforeId", 1)?)?;
            Ok(serde_json::to_string(&page).expect("translation history should serialize"))
        }
    })();
    match result {
        Ok(body) => json_response(200, &body),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_translation_update(body: &[u8]) -> String {
    use layers::translation::history;
    match parse_checked_translation(body).and_then(|(request, expected, resolve)| {
        if let Some(run) = resolve {
            return history::save_checked(
                history::Change::ConfirmPreview(request, run),
                expected,
                None,
            );
        }
        if expected.is_none() {
            return update_translation(request);
        }
        history::save_checked(history::Change::Edit(request), expected, None)
    }) {
        Ok(translation) => json_response(200, &translation_response_body(translation)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_export_preview(body: &[u8]) -> String {
    match parse_export_preview_request(body).and_then(preview_export) {
        Ok(response) => json_response(200, &export_preview_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_export_write(body: &[u8]) -> String {
    match parse_export_write_request(body).and_then(write_export) {
        Ok(response) => json_response(200, &export_write_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_export_preset_list(body: &[u8]) -> String {
    match parse_export_preset_list_request(body).and_then(list_export_presets) {
        Ok(response) => json_response(200, &export_preset_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_export_preset_save(body: &[u8]) -> String {
    match parse_export_preset_save_request(body).and_then(save_export_preset) {
        Ok(response) => json_response(200, &export_preset_save_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_export_preset_delete(body: &[u8]) -> String {
    match parse_export_preset_delete_request(body).and_then(delete_export_preset) {
        Ok(response) => json_response(200, &export_preset_delete_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_character_create(body: &[u8]) -> String {
    match parse_character_create_request(body).and_then(create_character) {
        Ok(character) => json_response(201, &character_response_body(character)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_character_list(body: &[u8]) -> String {
    match parse_character_list_request(body).and_then(list_characters) {
        Ok(response) => json_response(200, &character_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_character_update(body: &[u8]) -> String {
    match parse_character_update_request(body).and_then(update_character) {
        Ok(character) => json_response(200, &character_response_body(character)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_character_delete(body: &[u8]) -> String {
    match parse_character_delete_request(body).and_then(delete_character) {
        Ok(response) => json_response(200, &character_delete_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_glossary_create(body: &[u8]) -> String {
    match parse_glossary_create_request(body).and_then(create_glossary_term) {
        Ok(glossary_term) => json_response(201, &glossary_term_response_body(glossary_term)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_glossary_list(body: &[u8]) -> String {
    match parse_glossary_list_request(body).and_then(list_glossary_terms) {
        Ok(response) => json_response(200, &glossary_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_glossary_update(body: &[u8]) -> String {
    match parse_glossary_update_request(body).and_then(update_glossary_term) {
        Ok(glossary_term) => json_response(200, &glossary_term_response_body(glossary_term)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_glossary_delete(body: &[u8]) -> String {
    match parse_glossary_delete_request(body).and_then(delete_glossary_term) {
        Ok(response) => json_response(200, &glossary_delete_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_relation_create(body: &[u8]) -> String {
    match parse_relation_create_request(body).and_then(create_relation) {
        Ok(relation) => json_response(201, &relation_response_body(relation)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_relation_list(body: &[u8]) -> String {
    match parse_relation_list_request(body).and_then(list_relations) {
        Ok(response) => json_response(200, &relation_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_relation_update(body: &[u8]) -> String {
    match parse_relation_update_request(body).and_then(update_relation) {
        Ok(relation) => json_response(200, &relation_response_body(relation)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_relation_delete(body: &[u8]) -> String {
    match parse_relation_delete_request(body).and_then(delete_relation) {
        Ok(response) => json_response(200, &relation_delete_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_work_context_create(body: &[u8]) -> String {
    match parse_work_context_create_request(body).and_then(create_work_context) {
        Ok(work_context) => json_response(201, &work_context_response_body(work_context)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_work_context_list(body: &[u8]) -> String {
    match parse_work_context_list_request(body).and_then(list_work_contexts) {
        Ok(response) => json_response(200, &work_context_list_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_work_context_update(body: &[u8]) -> String {
    match parse_work_context_update_request(body).and_then(update_work_context) {
        Ok(work_context) => json_response(200, &work_context_response_body(work_context)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_work_context_delete(body: &[u8]) -> String {
    match parse_work_context_delete_request(body).and_then(delete_work_context) {
        Ok(response) => json_response(200, &work_context_delete_response_body(&response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_context_preview(body: &[u8]) -> String {
    match parse_context_preview_request(body).and_then(build_context_preview) {
        Ok(response) => json_response(200, &context_preview_response_body(response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_mock_translation(body: &[u8]) -> String {
    match parse_mock_translation_request(body).and_then(run_mock_translation) {
        Ok(response) => json_response(200, &mock_translation_response_body(response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_provider_translation_preview_guarded(body: &[u8], state: &ServerState) -> String {
    let Ok(_permit) = acquire_provider_call_permit(state) else {
        return json_response(409, &provider_busy_error().body());
    };

    handle_provider_translation_preview(body)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PreviewVersions {
    inputs: std::collections::BTreeMap<String, i64>,
    translations: std::collections::BTreeMap<String, i64>,
}

fn preview_versions(body: &[u8], ids: &[String]) -> Result<Option<PreviewVersions>, ApiError> {
    #[derive(serde::Deserialize)]
    struct Envelope {
        versions: Option<PreviewVersions>,
    }
    let invalid = || ApiError::bad_request("validation_error", "invalid preview versions");
    let request: Envelope = serde_json::from_slice(body).map_err(|_| invalid())?;
    if let Some(v) = &request.versions {
        if v.inputs.len() != ids.len()
            || !v.inputs.keys().eq(v.translations.keys())
            || !ids.iter().all(|id| v.inputs.contains_key(id))
        {
            return Err(invalid());
        }
    }
    Ok(request.versions)
}

fn handle_provider_translation_preview(body: &[u8]) -> String {
    match parse_provider_translation_preview_request(body).and_then(|r| {
        let Some(v) = preview_versions(body, &r.segment_ids)? else {
            return run_provider_translation_preview(r);
        };
        let path = r.project_path.clone();
        let ids = r.segment_ids.clone();
        let verify =
            || layers::translation::progress::verify(&path, &ids, &v.inputs, &v.translations);
        verify()?;
        layers::translation::run_provider_translation_preview_checked(r, verify)
    }) {
        Ok(response) => json_response(200, &provider_translation_preview_response_body(response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_provider_translation_preview_batch_guarded(body: &[u8], state: &ServerState) -> String {
    let Ok(_permit) = acquire_provider_call_permit(state) else {
        return json_response(409, &provider_busy_error().body());
    };

    handle_provider_translation_preview_batch(body)
}

fn handle_provider_translation_preview_batch(body: &[u8]) -> String {
    match parse_provider_translation_preview_batch_request(body).and_then(|r| {
        let Some(v) = preview_versions(body, &r.segment_ids)? else {
            return run_provider_translation_preview_batch(r);
        };
        let path = r.project_path.clone();
        let ids = r.segment_ids.clone();
        let verify =
            || layers::translation::progress::verify(&path, &ids, &v.inputs, &v.translations);
        verify()?;
        layers::translation::run_provider_translation_preview_batch_checked(r, verify)
    }) {
        Ok(response) => json_response(
            200,
            &provider_translation_preview_batch_response_body(response),
        ),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn acquire_provider_call_permit(state: &ServerState) -> Result<ProviderCallPermit<'_>, ApiError> {
    state
        .provider_call_active
        .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
        .map(|_| ProviderCallPermit {
            active: &state.provider_call_active,
        })
        .map_err(|_| provider_busy_error())
}

fn provider_busy_error() -> ApiError {
    ApiError::conflict(
        "provider_busy",
        "another provider preview is already running; wait for it to finish before starting another provider request",
    )
}

fn core_busy_error() -> ApiError {
    ApiError::service_unavailable("core_busy", "Core is busy. Please retry shortly.")
}

fn handle_translation_context_estimate(body: &[u8]) -> String {
    match parse_translation_context_estimate_request(body).and_then(estimate_translation_context) {
        Ok(response) => json_response(200, &translation_context_estimate_response_body(response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn project_qa_response(result: Result<String, ApiError>) -> String {
    match result {
        Ok(body) => json_response(200, &body),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_translation_qa(body: &[u8]) -> String {
    let parsed = serde_json::from_slice::<CurrentQaRequest>(body).map_err(|_| {
        ApiError::bad_request("validation_error", "invalid current QA request or rules")
    });
    match parsed.and_then(check_current) {
        Ok(report) => json_response(
            200,
            &serde_json::to_string(&report).expect("QA report serializes"),
        ),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn parse_qa_configuration(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<Option<layers::qa::QaConfiguration>, ApiError> {
    if object.contains_key("qaConfig") && object.contains_key("qaRules") {
        return Err(ApiError::bad_request(
            "validation_error",
            "choose qaConfig or qaRules, not both",
        ));
    }
    object
        .get("qaConfig")
        .map(|value| {
            let config: layers::qa::QaConfiguration = serde_json::from_value(value.clone())
                .map_err(|_| ApiError::bad_request("validation_error", "invalid qaConfig"))?;
            config.validate()?;
            Ok(config)
        })
        .transpose()
}

fn parse_qa_rules(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<QaRules, ApiError> {
    match object.get("qaRules") {
        None => Ok(QaRules::default()),
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| {
            ApiError::bad_request(
                "validation_error",
                "qaRules must contain only boolean forbidKanji/checkMandatoryTerms fields",
            )
        }),
    }
}

fn handle_translation_run_plan_preview(body: &[u8]) -> String {
    match parse_translation_run_plan_preview_request(body).and_then(preview_translation_run_plan) {
        Ok(response) => json_response(200, &translation_run_plan_preview_response_body(response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_run_recovery(body: &[u8]) -> String {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct RecoveryRequest {
        project_path: String,
    }
    let result = serde_json::from_slice::<RecoveryRequest>(body)
        .map_err(|_| ApiError::bad_request("validation_error", "projectPath is required"))
        .and_then(|r| layers::translation::progress::read(&r.project_path));
    match result {
        Ok(data) => json_response(
            200,
            &serde_json::to_string(&data).expect("serialize run recovery"),
        ),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn handle_translation_run_execute_guarded(body: &[u8], state: &ServerState) -> String {
    let Ok(_permit) = acquire_provider_call_permit(state) else {
        return json_response(409, &provider_busy_error().body());
    };

    handle_translation_run_execute(body)
}

fn handle_translation_run_execute(body: &[u8]) -> String {
    match parse_translation_run_execute_request(body).and_then(execute_translation_run) {
        Ok(response) => json_response(200, &translation_run_execute_response_body(response)),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn parse_create_project_request(body: &[u8]) -> Result<CreateProjectRequest, ApiError> {
    let payload: CreateProjectPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let display_name = required_field(payload.display_name, "displayName")?;
    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_language = required_field(payload.source_language, "sourceLanguage")?;
    let target_language = required_field(payload.target_language, "targetLanguage")?;

    Ok(CreateProjectRequest {
        display_name,
        project_path,
        source_language,
        target_language,
    })
}

fn parse_open_project_request(body: &[u8]) -> Result<OpenProjectRequest, ApiError> {
    let payload: OpenProjectPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;

    Ok(OpenProjectRequest { project_path })
}

fn parse_dashboard_summary_request(body: &[u8]) -> Result<String, ApiError> {
    let payload: DashboardSummaryPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    required_field(payload.project_path, "projectPath")
}

fn parse_last_project_set_request(body: &[u8]) -> Result<String, ApiError> {
    let payload: LastProjectSetPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let raw_path = required_field(payload.project_path, "projectPath")?;
    let project_path = validated_storable_project_path(&raw_path)?;

    Ok(project_path.display().to_string())
}

fn parse_txt_import_request(body: &[u8]) -> Result<TxtImportRequest, ApiError> {
    let payload: TxtImportPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let source_language = optional_trimmed_field(payload.source_language);
    let target_language = optional_trimmed_field(payload.target_language);
    let skip_empty_lines = payload.skip_empty_lines.unwrap_or(true);

    Ok(TxtImportRequest {
        project_path,
        source_file_path,
        source_file_name,
        source_language,
        target_language,
        skip_empty_lines,
    })
}

fn parse_markdown_import_request(body: &[u8]) -> Result<MarkdownImportRequest, ApiError> {
    let payload: MarkdownImportPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let source_language = optional_trimmed_field(payload.source_language);
    let target_language = optional_trimmed_field(payload.target_language);

    Ok(MarkdownImportRequest {
        project_path,
        source_file_path,
        source_file_name,
        source_language,
        target_language,
    })
}

fn parse_po_import_request(body: &[u8]) -> Result<PoImportRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;
    let payload: PoImportPayload = serde_json::from_value(value)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let source_language = optional_trimmed_field(payload.source_language);
    let target_language = optional_trimmed_field(payload.target_language);

    Ok(PoImportRequest {
        project_path,
        source_file_path,
        source_file_name,
        source_language,
        target_language,
    })
}

fn parse_xliff12_import_request(body: &[u8]) -> Result<Xliff12ImportRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;
    let payload: Xliff12ImportPayload = serde_json::from_value(value)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let source_language = optional_trimmed_field(payload.source_language);
    let target_language = optional_trimmed_field(payload.target_language);

    Ok(Xliff12ImportRequest {
        project_path,
        source_file_path,
        source_file_name,
        source_language,
        target_language,
    })
}

fn parse_xliff20_import_request(body: &[u8]) -> Result<Xliff20ImportRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;
    let payload: Xliff20ImportPayload = serde_json::from_value(value)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let source_language = optional_trimmed_field(payload.source_language);
    let target_language = optional_trimmed_field(payload.target_language);

    Ok(Xliff20ImportRequest {
        project_path,
        source_file_path,
        source_file_name,
        source_language,
        target_language,
    })
}

fn parse_tbx_import_request(body: &[u8]) -> Result<TbxImportRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;
    let payload: TbxImportPayload = serde_json::from_value(value)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let source_language = optional_trimmed_field(payload.source_language);
    let target_language = optional_trimmed_field(payload.target_language);

    Ok(TbxImportRequest {
        project_path,
        source_file_path,
        source_file_name,
        source_language,
        target_language,
    })
}

fn parse_tabular_import_preview_request(
    body: &[u8],
) -> Result<TabularImportPreviewRequest, ApiError> {
    let payload: TabularImportPreviewPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let format = parse_tabular_format(payload.format)?;
    let has_header = payload.has_header.unwrap_or(true);
    let delimiter = parse_tabular_delimiter(payload.delimiter)?;

    Ok(TabularImportPreviewRequest {
        project_path,
        source_file_path,
        source_file_name,
        format,
        has_header,
        delimiter,
    })
}

fn parse_tabular_import_request(body: &[u8]) -> Result<TabularImportRequest, ApiError> {
    let payload: TabularImportPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let source_file_path = required_field(payload.source_file_path, "sourceFilePath")?;
    let source_file_name = optional_trimmed_field(payload.source_file_name);
    let format = parse_tabular_format(payload.format)?;
    let has_header = payload.has_header.unwrap_or(true);
    let delimiter = parse_tabular_delimiter(payload.delimiter)?;
    let column_mapping = parse_tabular_column_mapping(payload.column_mapping)?;
    let source_language = optional_trimmed_field(payload.source_language);
    let target_language = optional_trimmed_field(payload.target_language);

    Ok(TabularImportRequest {
        project_path,
        source_file_path,
        source_file_name,
        format,
        has_header,
        delimiter,
        column_mapping,
        source_language,
        target_language,
    })
}

fn parse_tabular_format(value: Option<String>) -> Result<TabularFormat, ApiError> {
    let format = required_field(value, "format")?.trim().to_ascii_lowercase();

    match format.as_str() {
        "csv" => Ok(TabularFormat::Csv),
        "tsv" => Ok(TabularFormat::Tsv),
        _ => Err(ApiError::bad_request(
            "validation_error",
            "format must be csv or tsv",
        )),
    }
}

fn parse_tabular_delimiter(value: Option<String>) -> Result<Option<char>, ApiError> {
    let Some(value) = optional_trimmed_field(value) else {
        return Ok(None);
    };

    let mut characters = value.chars();
    let Some(delimiter) = characters.next() else {
        return Ok(None);
    };

    if characters.next().is_some() {
        return Err(ApiError::bad_request(
            "validation_error",
            "delimiter must be a single character",
        ));
    }

    Ok(Some(delimiter))
}

fn parse_tabular_column_mapping(
    value: Option<TabularColumnMappingPayload>,
) -> Result<TabularColumnMapping, ApiError> {
    let Some(value) = value else {
        return Err(ApiError::bad_request(
            "validation_error",
            "columnMapping is required",
        ));
    };

    Ok(TabularColumnMapping {
        source_text: parse_required_column_selector(value.source_text, "columnMapping.sourceText")?,
        translated_text: parse_optional_column_selector(
            value.translated_text,
            "columnMapping.translatedText",
        )?,
        external_id: parse_optional_column_selector(value.external_id, "columnMapping.externalId")?,
        speaker: parse_optional_column_selector(value.speaker, "columnMapping.speaker")?,
        listener: parse_optional_column_selector(value.listener, "columnMapping.listener")?,
        context: parse_optional_column_selector(value.context, "columnMapping.context")?,
        segment_type: parse_optional_column_selector(
            value.segment_type,
            "columnMapping.segmentType",
        )?,
        status: parse_optional_column_selector(value.status, "columnMapping.status")?,
    })
}

fn parse_required_column_selector(
    value: Option<serde_json::Value>,
    name: &str,
) -> Result<TabularColumnSelector, ApiError> {
    parse_optional_column_selector(value, name)?
        .ok_or_else(|| ApiError::bad_request("validation_error", &format!("{name} is required")))
}

fn parse_optional_column_selector(
    value: Option<serde_json::Value>,
    name: &str,
) -> Result<Option<TabularColumnSelector>, ApiError> {
    let Some(value) = value else {
        return Ok(None);
    };

    if value.is_null() {
        return Ok(None);
    }

    if let Some(text) = value.as_str() {
        let text = text.trim();
        if text.is_empty() {
            return Ok(None);
        }
        return Ok(Some(TabularColumnSelector::Name(text.to_string())));
    }

    if let Some(index) = value.as_u64() {
        let index = usize::try_from(index).map_err(|_| {
            ApiError::bad_request("validation_error", &format!("{name} index is too large"))
        })?;
        return Ok(Some(TabularColumnSelector::Index(index)));
    }

    Err(ApiError::bad_request(
        "validation_error",
        &format!("{name} must be a column name or zero-based column index"),
    ))
}

fn parse_import_jobs_list_request(body: &[u8]) -> Result<ImportJobListRequest, ApiError> {
    let payload: ImportJobListPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let limit = payload.limit.unwrap_or(DEFAULT_IMPORT_LIST_LIMIT);
    let offset = payload.offset.unwrap_or(0);

    if limit < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "limit must not be negative",
        ));
    }

    if limit > MAX_IMPORT_LIST_LIMIT {
        return Err(ApiError::bad_request(
            "validation_error",
            "limit must be less than or equal to 100",
        ));
    }

    if offset < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "offset must not be negative",
        ));
    }

    Ok(ImportJobListRequest {
        project_path,
        limit,
        offset,
    })
}

fn parse_segment_list_request(body: &[u8]) -> Result<SegmentListRequest, ApiError> {
    let payload: SegmentListPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let limit = payload.limit.unwrap_or(DEFAULT_SEGMENT_LIST_LIMIT);
    let offset = payload.offset.unwrap_or(0);

    if limit < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "limit must not be negative",
        ));
    }

    if limit > MAX_SEGMENT_LIST_LIMIT {
        return Err(ApiError::bad_request(
            "validation_error",
            "limit must be less than or equal to 500",
        ));
    }

    if offset < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "offset must not be negative",
        ));
    }

    Ok(SegmentListRequest {
        project_path,
        limit,
        offset,
        filters: parse_segment_list_filters(payload.filters)?,
    })
}

fn parse_segment_list_filters(
    payload: Option<SegmentListFiltersPayload>,
) -> Result<Option<SegmentListFilters>, ApiError> {
    let Some(payload) = payload else {
        return Ok(None);
    };

    let speaker_id = optional_trimmed_field(payload.speaker_id);
    let speaker_unset = payload.speaker_unset.unwrap_or(false);
    if speaker_id.is_some() && speaker_unset {
        return Err(ApiError::bad_request(
            "validation_error",
            "speakerId and speakerUnset cannot both be set",
        ));
    }

    let listener_id = optional_trimmed_field(payload.listener_id);
    let listener_unset = payload.listener_unset.unwrap_or(false);
    if listener_id.is_some() && listener_unset {
        return Err(ApiError::bad_request(
            "validation_error",
            "listenerId and listenerUnset cannot both be set",
        ));
    }

    let chapter_context_id = optional_trimmed_field(payload.chapter_context_id);
    let chapter_unset = payload.chapter_unset.unwrap_or(false);
    if chapter_context_id.is_some() && chapter_unset {
        return Err(ApiError::bad_request(
            "validation_error",
            "chapterContextId and chapterUnset cannot both be set",
        ));
    }

    let scene_context_id = optional_trimmed_field(payload.scene_context_id);
    let scene_unset = payload.scene_unset.unwrap_or(false);
    if scene_context_id.is_some() && scene_unset {
        return Err(ApiError::bad_request(
            "validation_error",
            "sceneContextId and sceneUnset cannot both be set",
        ));
    }

    let text_search = optional_trimmed_field(payload.text_search);
    if text_search
        .as_deref()
        .is_some_and(|value| value.chars().count() > MAX_SEGMENT_TEXT_SEARCH_LEN)
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "textSearch must be 200 characters or fewer",
        ));
    }

    Ok(Some(SegmentListFilters {
        translation_status: optional_translation_status(payload.translation_status)?,
        segment_type: optional_validated_segment_type(payload.segment_type)?,
        speaker_id,
        speaker_unset,
        listener_id,
        listener_unset,
        source_format: optional_segment_source_format(payload.source_format)?,
        text_search,
        chapter_context_id,
        chapter_unset,
        scene_context_id,
        scene_unset,
    }))
}

fn parse_segment_update_request(body: &[u8]) -> Result<SegmentUpdateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_segment_source_correction_fields(object)?;
    parse_segment_fields(object)
}

fn parse_segment_fields(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<SegmentUpdateRequest, ApiError> {
    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_id = required_field(json_string_field(object, "segmentId")?, "segmentId")?;
    let segment_type = optional_validated_segment_type(json_string_field(object, "segmentType")?)?;
    let mapping_status =
        optional_validated_mapping_status(json_string_field(object, "mappingStatus")?)?;
    let speaker_id = optional_nullable_json_string_field(object, "speakerId")?;
    let listener_id = optional_nullable_json_string_field(object, "listenerId")?;

    Ok(SegmentUpdateRequest {
        project_path,
        segment_id,
        segment_type,
        speaker_id,
        listener_id,
        mapping_status,
    })
}

fn parse_segment_source_correction_update_request(
    body: &[u8],
) -> Result<SegmentSourceCorrectionUpdateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_id = required_field(json_string_field(object, "segmentId")?, "segmentId")?;
    let corrected_source_text =
        required_source_correction_text_field(object, "correctedSourceText")?;

    Ok(SegmentSourceCorrectionUpdateRequest {
        project_path,
        segment_id,
        corrected_source_text,
    })
}

fn parse_segment_source_correction_clear_request(
    body: &[u8],
) -> Result<SegmentSourceCorrectionClearRequest, ApiError> {
    let payload: SegmentSourceCorrectionClearPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let segment_id = required_field(payload.segment_id, "segmentId")?;

    Ok(SegmentSourceCorrectionClearRequest {
        project_path,
        segment_id,
    })
}

fn parse_segment_reorder_request(body: &[u8]) -> Result<SegmentReorderRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_ids = required_string_array_field(object, "segmentIds")?;
    if segment_ids.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not be empty",
        ));
    }

    let mut seen = HashSet::new();
    for segment_id in &segment_ids {
        if !seen.insert(segment_id.as_str()) {
            return Err(ApiError::bad_request(
                "validation_error",
                "segmentIds must not contain duplicates",
            ));
        }
    }

    let action = required_field(json_string_field(object, "action")?, "action")?
        .trim()
        .to_string();
    if action != "move_up" && action != "move_down" {
        return Err(ApiError::bad_request(
            "validation_error",
            "action must be one of move_up, move_down",
        ));
    }

    Ok(SegmentReorderRequest {
        project_path,
        segment_ids,
        action,
    })
}

fn parse_translation_list_request(body: &[u8]) -> Result<TranslationListRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;
    let payload: TranslationListPayload = serde_json::from_value(value)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    let project_path = required_field(payload.project_path, "projectPath")?;
    let limit = payload.limit.unwrap_or(DEFAULT_TRANSLATION_LIST_LIMIT);
    let offset = payload.offset.unwrap_or(0);
    let status = optional_translation_status(payload.status)?;

    if limit < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "limit must not be negative",
        ));
    }

    if limit > MAX_TRANSLATION_LIST_LIMIT {
        return Err(ApiError::bad_request(
            "validation_error",
            "limit must be less than or equal to 200",
        ));
    }

    if offset < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "offset must not be negative",
        ));
    }

    Ok(TranslationListRequest {
        project_path,
        limit,
        offset,
        status,
    })
}

fn parse_checked_translation(
    body: &[u8],
) -> Result<(TranslationUpdateRequest, Option<i64>, Option<String>), ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;
    let request = parse_translation_fields(object)?;
    let expected = revision_field(object, "expectedInputRevision", 0)?;
    let resolve = if let Some(value) = object.get("resolveUnknownRunId") {
        let invalid =
            || ApiError::bad_request("validation_error", "invalid single preview confirmation");
        let run = value.as_str().ok_or_else(invalid)?;
        if run.len() != 32
            || !run.bytes().all(|c| c.is_ascii_hexdigit())
            || expected.is_none()
            || request.expected_revision.is_none()
            || request.translation_status.as_deref() != Some("machine_translated")
            || !matches!(request.translated_text, Some(Some(_)))
        {
            return Err(invalid());
        }
        Some(run.to_owned())
    } else {
        None
    };
    Ok((request, expected, resolve))
}

fn parse_translation_fields(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<TranslationUpdateRequest, ApiError> {
    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_id = required_field(json_string_field(object, "segmentId")?, "segmentId")?;
    let translated_text = optional_nullable_json_string_field(object, "translatedText")?;
    let translation_status = optional_translation_status_field(object, "translationStatus")?;

    Ok(TranslationUpdateRequest {
        expected_revision: revision_field(object, "expectedRevision", 0)?,
        project_path,
        segment_id,
        translated_text,
        translation_status,
    })
}

fn parse_export_preview_request(body: &[u8]) -> Result<ExportPreviewRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let format = json_string_field(object, "format")?;
    let readiness = json_string_field(object, "readiness")?;
    let external_tool_mode = optional_bool_field(object, "externalToolMode")?.unwrap_or(false);
    let include_source_path = optional_bool_field(object, "includeSourcePath")?.unwrap_or(false);
    let tabular_preset = json_string_field(object, "tabularPreset")?;
    let column_name_overrides = optional_string_map_field(object, "columnNameOverrides")?;

    Ok(ExportPreviewRequest {
        project_path,
        format: default_export_format(format),
        readiness: default_export_readiness(readiness),
        external_tool_mode,
        include_source_path,
        tabular_preset: default_tabular_preset(tabular_preset),
        column_name_overrides,
    })
}

fn parse_export_write_request(body: &[u8]) -> Result<ExportWriteRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;

    if object.contains_key("fileName") || object.contains_key("filename") {
        return Err(ApiError::bad_request(
            "validation_error",
            "fileName is not accepted for MVP export",
        ));
    }

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let format = json_string_field(object, "format")?;
    let readiness = json_string_field(object, "readiness")?;
    let external_tool_mode = optional_bool_field(object, "externalToolMode")?.unwrap_or(false);
    let include_source_path = optional_bool_field(object, "includeSourcePath")?.unwrap_or(false);
    let tabular_preset = json_string_field(object, "tabularPreset")?;
    let column_name_overrides = optional_string_map_field(object, "columnNameOverrides")?;

    Ok(ExportWriteRequest {
        project_path,
        format: default_export_format(format),
        readiness: default_export_readiness(readiness),
        external_tool_mode,
        include_source_path,
        tabular_preset: default_tabular_preset(tabular_preset),
        column_name_overrides,
    })
}

fn parse_export_preset_list_request(body: &[u8]) -> Result<ExportPresetListRequest, ApiError> {
    let payload: ExportPresetListPayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    Ok(ExportPresetListRequest {
        project_path: required_field(payload.project_path, "projectPath")?,
    })
}

fn parse_export_preset_save_request(body: &[u8]) -> Result<ExportPresetSaveRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;

    let payload: ExportPresetSavePayload = serde_json::from_value(value.clone())
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let column_name_overrides = optional_string_map_field(object, "columnNameOverrides")?;

    Ok(ExportPresetSaveRequest {
        project_path: required_field(payload.project_path, "projectPath")?,
        preset_id: optional_trimmed_field(payload.preset_id),
        display_name: required_field(payload.display_name, "displayName")?,
        base_preset: required_field(payload.base_preset, "basePreset")?,
        column_name_overrides,
    })
}

fn parse_export_preset_delete_request(body: &[u8]) -> Result<ExportPresetDeleteRequest, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;
    reject_translation_provider_fields(object)?;
    let payload: ExportPresetDeletePayload = serde_json::from_value(value)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    Ok(ExportPresetDeleteRequest {
        project_path: required_field(payload.project_path, "projectPath")?,
        preset_id: required_field(payload.preset_id, "presetId")?,
    })
}

fn parse_character_create_request(body: &[u8]) -> Result<CharacterCreateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let display_name = optional_required_json_string_field(object, "displayName")?
        .ok_or_else(|| ApiError::bad_request("validation_error", "displayName is required"))?;
    let target_name = optional_blank_nullable_json_string_field(object, "targetName")?.flatten();
    let aliases = optional_aliases_field(object, "aliases")?.unwrap_or_default();
    let role = optional_nullable_json_string_field(object, "role")?.flatten();
    let profile = optional_nullable_json_string_field(object, "profile")?.flatten();
    let speech_style = optional_nullable_json_string_field(object, "speechStyle")?.flatten();
    let first_person = optional_nullable_json_string_field(object, "firstPerson")?.flatten();
    let second_person = optional_nullable_json_string_field(object, "secondPerson")?.flatten();
    let status = required_character_status(json_string_field(object, "status")?)?;

    Ok(CharacterCreateRequest {
        project_path,
        display_name,
        target_name,
        aliases,
        role,
        profile,
        speech_style,
        first_person,
        second_person,
        status,
    })
}

fn parse_character_list_request(body: &[u8]) -> Result<CharacterListRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;

    Ok(CharacterListRequest { project_path })
}

fn parse_character_update_request(body: &[u8]) -> Result<CharacterUpdateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let character_id = required_field(json_string_field(object, "characterId")?, "characterId")?;
    let display_name = optional_required_json_string_field(object, "displayName")?;
    let target_name = optional_blank_nullable_json_string_field(object, "targetName")?;
    let aliases = optional_aliases_field(object, "aliases")?;
    let role = optional_nullable_json_string_field(object, "role")?;
    let profile = optional_nullable_json_string_field(object, "profile")?;
    let speech_style = optional_nullable_json_string_field(object, "speechStyle")?;
    let first_person = optional_nullable_json_string_field(object, "firstPerson")?;
    let second_person = optional_nullable_json_string_field(object, "secondPerson")?;
    let status = optional_character_status(object, "status")?;

    Ok(CharacterUpdateRequest {
        project_path,
        character_id,
        display_name,
        target_name,
        aliases,
        role,
        profile,
        speech_style,
        first_person,
        second_person,
        status,
    })
}

fn parse_character_delete_request(body: &[u8]) -> Result<CharacterDeleteRequest, ApiError> {
    let payload: CharacterDeletePayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    Ok(CharacterDeleteRequest {
        project_path: required_field(payload.project_path, "projectPath")?,
        character_id: required_field(payload.character_id, "characterId")?,
    })
}

fn parse_glossary_create_request(body: &[u8]) -> Result<GlossaryCreateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let source_term = optional_required_json_string_field(object, "sourceTerm")?
        .ok_or_else(|| ApiError::bad_request("validation_error", "sourceTerm is required"))?;
    let target_term = optional_blank_nullable_json_string_field(object, "targetTerm")?.flatten();
    let category = optional_blank_nullable_json_string_field(object, "category")?.flatten();
    let note = optional_blank_nullable_json_string_field(object, "note")?.flatten();
    let status = required_glossary_status(json_string_field(object, "status")?)?;

    Ok(GlossaryCreateRequest {
        project_path,
        source_term,
        target_term,
        category,
        note,
        status,
    })
}

fn parse_glossary_list_request(body: &[u8]) -> Result<GlossaryListRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;

    Ok(GlossaryListRequest { project_path })
}

fn parse_glossary_update_request(body: &[u8]) -> Result<GlossaryUpdateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let glossary_term_id = required_field(
        json_string_field(object, "glossaryTermId")?,
        "glossaryTermId",
    )?;
    let source_term = optional_required_json_string_field(object, "sourceTerm")?;
    let target_term = optional_blank_nullable_json_string_field(object, "targetTerm")?;
    let category = optional_blank_nullable_json_string_field(object, "category")?;
    let note = optional_blank_nullable_json_string_field(object, "note")?;
    let status = optional_glossary_status(object, "status")?;

    Ok(GlossaryUpdateRequest {
        project_path,
        glossary_term_id,
        source_term,
        target_term,
        category,
        note,
        status,
    })
}

fn parse_glossary_delete_request(body: &[u8]) -> Result<GlossaryDeleteRequest, ApiError> {
    let payload: GlossaryDeletePayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    Ok(GlossaryDeleteRequest {
        project_path: required_field(payload.project_path, "projectPath")?,
        glossary_term_id: required_field(payload.glossary_term_id, "glossaryTermId")?,
    })
}

fn parse_relation_create_request(body: &[u8]) -> Result<RelationCreateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let speaker_character_id = optional_required_json_string_field(object, "speakerCharacterId")?
        .ok_or_else(|| {
        ApiError::bad_request("validation_error", "speakerCharacterId is required")
    })?;
    let listener_character_id = optional_required_json_string_field(object, "listenerCharacterId")?
        .ok_or_else(|| {
            ApiError::bad_request("validation_error", "listenerCharacterId is required")
        })?;
    let relation_label =
        optional_blank_nullable_json_string_field(object, "relationLabel")?.flatten();
    let addressing = optional_blank_nullable_json_string_field(object, "addressing")?.flatten();
    let tone_note = optional_blank_nullable_json_string_field(object, "toneNote")?.flatten();
    let translation_note =
        optional_blank_nullable_json_string_field(object, "translationNote")?.flatten();
    let status = required_relation_status(json_string_field(object, "status")?)?;

    Ok(RelationCreateRequest {
        project_path,
        speaker_character_id,
        listener_character_id,
        relation_label,
        addressing,
        tone_note,
        translation_note,
        status,
    })
}

fn parse_relation_list_request(body: &[u8]) -> Result<RelationListRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;

    Ok(RelationListRequest { project_path })
}

fn parse_relation_update_request(body: &[u8]) -> Result<RelationUpdateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let relation_id = required_field(json_string_field(object, "relationId")?, "relationId")?;
    let speaker_character_id = optional_required_json_string_field(object, "speakerCharacterId")?;
    let listener_character_id = optional_required_json_string_field(object, "listenerCharacterId")?;
    let relation_label = optional_blank_nullable_json_string_field(object, "relationLabel")?;
    let addressing = optional_blank_nullable_json_string_field(object, "addressing")?;
    let tone_note = optional_blank_nullable_json_string_field(object, "toneNote")?;
    let translation_note = optional_blank_nullable_json_string_field(object, "translationNote")?;
    let status = optional_relation_status(object, "status")?;

    Ok(RelationUpdateRequest {
        project_path,
        relation_id,
        speaker_character_id,
        listener_character_id,
        relation_label,
        addressing,
        tone_note,
        translation_note,
        status,
    })
}

fn parse_relation_delete_request(body: &[u8]) -> Result<RelationDeleteRequest, ApiError> {
    let payload: RelationDeletePayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;

    Ok(RelationDeleteRequest {
        project_path: required_field(payload.project_path, "projectPath")?,
        relation_id: required_field(payload.relation_id, "relationId")?,
    })
}

fn parse_work_context_create_request(body: &[u8]) -> Result<WorkContextCreateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let scope_type = required_work_context_scope_type(json_string_field(object, "scopeType")?)?;
    let name = optional_required_json_string_field(object, "name")?
        .ok_or_else(|| ApiError::bad_request("validation_error", "name is required"))?;
    let summary = optional_blank_nullable_json_string_field(object, "summary")?.flatten();
    let tone_note = optional_blank_nullable_json_string_field(object, "toneNote")?.flatten();
    let narration_note =
        optional_blank_nullable_json_string_field(object, "narrationNote")?.flatten();
    let translation_note =
        optional_blank_nullable_json_string_field(object, "translationNote")?.flatten();
    let status = required_work_context_status(json_string_field(object, "status")?)?;
    let start_segment_id =
        optional_blank_nullable_json_string_field(object, "startSegmentId")?.flatten();
    let end_segment_id =
        optional_blank_nullable_json_string_field(object, "endSegmentId")?.flatten();

    Ok(WorkContextCreateRequest {
        project_path,
        scope_type,
        name,
        summary,
        tone_note,
        narration_note,
        translation_note,
        status,
        start_segment_id,
        end_segment_id,
    })
}

fn parse_work_context_list_request(body: &[u8]) -> Result<WorkContextListRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let scope_type = optional_work_context_scope_type(object, "scopeType")?;

    Ok(WorkContextListRequest {
        project_path,
        scope_type,
    })
}

fn parse_work_context_update_request(body: &[u8]) -> Result<WorkContextUpdateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let work_context_id = match json_string_field(object, "workContextId")? {
        Some(value) => Some(value),
        None => json_string_field(object, "id")?,
    };
    let work_context_id = required_field(work_context_id, "workContextId")?;
    let scope_type = optional_work_context_scope_type(object, "scopeType")?;
    let name = optional_required_json_string_field(object, "name")?;
    let summary = optional_blank_nullable_json_string_field(object, "summary")?;
    let tone_note = optional_blank_nullable_json_string_field(object, "toneNote")?;
    let narration_note = optional_blank_nullable_json_string_field(object, "narrationNote")?;
    let translation_note = optional_blank_nullable_json_string_field(object, "translationNote")?;
    let status = optional_work_context_status(object, "status")?;
    let start_segment_id = optional_blank_nullable_json_string_field(object, "startSegmentId")?;
    let end_segment_id = optional_blank_nullable_json_string_field(object, "endSegmentId")?;

    Ok(WorkContextUpdateRequest {
        project_path,
        work_context_id,
        scope_type,
        name,
        summary,
        tone_note,
        narration_note,
        translation_note,
        status,
        start_segment_id,
        end_segment_id,
    })
}

fn parse_work_context_delete_request(body: &[u8]) -> Result<WorkContextDeleteRequest, ApiError> {
    let payload: WorkContextDeletePayload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let work_context_id = payload.work_context_id.or(payload.id);

    Ok(WorkContextDeleteRequest {
        project_path: required_field(payload.project_path, "projectPath")?,
        work_context_id: required_field(work_context_id, "workContextId")?,
    })
}

fn parse_context_preview_request(body: &[u8]) -> Result<ContextPreviewRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_ids = required_string_array_field(object, "segmentIds")?;
    let include_surrounding_segments =
        optional_bool_field(object, "includeSurroundingSegments")?.unwrap_or(true);
    let surrounding_before = optional_usize_field(object, "surroundingBefore")?
        .unwrap_or(DEFAULT_SURROUNDING_SEGMENT_COUNT);
    let surrounding_after = optional_usize_field(object, "surroundingAfter")?
        .unwrap_or(DEFAULT_SURROUNDING_SEGMENT_COUNT);
    let include_characters = optional_bool_field(object, "includeCharacters")?.unwrap_or(true);
    let include_relations = optional_bool_field(object, "includeRelations")?.unwrap_or(true);
    let include_glossary = optional_bool_field(object, "includeGlossary")?.unwrap_or(true);
    let include_unconfirmed_context =
        optional_bool_field(object, "includeUnconfirmedContext")?.unwrap_or(false);

    if segment_ids.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not be empty",
        ));
    }

    if surrounding_before > MAX_SURROUNDING_SEGMENT_COUNT
        || surrounding_after > MAX_SURROUNDING_SEGMENT_COUNT
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    Ok(ContextPreviewRequest {
        project_path,
        segment_ids,
        include_surrounding_segments,
        surrounding_before,
        surrounding_after,
        include_characters,
        include_relations,
        include_glossary,
        include_unconfirmed_context,
    })
}

fn parse_mock_translation_request(body: &[u8]) -> Result<MockTranslationRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_ids = required_string_array_field(object, "segmentIds")?;
    let use_context_preview = optional_bool_field(object, "useContextPreview")?.unwrap_or(true);
    let include_surrounding_segments =
        optional_bool_field(object, "includeSurroundingSegments")?.unwrap_or(use_context_preview);
    let surrounding_before = optional_usize_field(object, "surroundingBefore")?
        .unwrap_or(DEFAULT_SURROUNDING_SEGMENT_COUNT);
    let surrounding_after = optional_usize_field(object, "surroundingAfter")?
        .unwrap_or(DEFAULT_SURROUNDING_SEGMENT_COUNT);
    let include_unconfirmed_context =
        optional_bool_field(object, "includeUnconfirmedContext")?.unwrap_or(false);
    let mock_style = optional_mock_translation_style(object, "mockStyle")?
        .unwrap_or(MockTranslationStyle::Prefix);

    if segment_ids.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not be empty",
        ));
    }

    if segment_ids.len() > MAX_MOCK_TRANSLATION_SEGMENT_IDS {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must contain 20 or fewer IDs",
        ));
    }

    if has_duplicates(&segment_ids) {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not contain duplicate IDs",
        ));
    }

    if surrounding_before > MAX_SURROUNDING_SEGMENT_COUNT
        || surrounding_after > MAX_SURROUNDING_SEGMENT_COUNT
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    Ok(MockTranslationRequest {
        project_path,
        segment_ids,
        use_context_preview,
        include_surrounding_segments,
        surrounding_before,
        surrounding_after,
        include_unconfirmed_context,
        mock_style,
    })
}

fn parse_provider_translation_preview_request(
    body: &[u8],
) -> Result<ProviderTranslationPreviewRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_ids = required_string_array_field(object, "segmentIds")?;
    let provider = required_provider_config(object)?;
    let use_context_preview = optional_bool_field(object, "useContextPreview")?.unwrap_or(true);
    let include_surrounding_segments =
        optional_bool_field(object, "includeSurroundingSegments")?.unwrap_or(use_context_preview);
    let surrounding_before = optional_usize_field(object, "surroundingBefore")?
        .unwrap_or(DEFAULT_SURROUNDING_SEGMENT_COUNT);
    let surrounding_after = optional_usize_field(object, "surroundingAfter")?
        .unwrap_or(DEFAULT_SURROUNDING_SEGMENT_COUNT);
    let include_unconfirmed_context =
        optional_bool_field(object, "includeUnconfirmedContext")?.unwrap_or(false);
    let temperature =
        optional_f64_field(object, "temperature")?.unwrap_or(DEFAULT_PROVIDER_TEMPERATURE);

    if segment_ids.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not be empty",
        ));
    }

    if segment_ids.len() > MAX_MOCK_TRANSLATION_SEGMENT_IDS {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must contain 20 or fewer IDs",
        ));
    }

    if has_duplicates(&segment_ids) {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not contain duplicate IDs",
        ));
    }

    if surrounding_before > MAX_SURROUNDING_SEGMENT_COUNT
        || surrounding_after > MAX_SURROUNDING_SEGMENT_COUNT
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    if !temperature.is_finite() || !(0.0..=2.0).contains(&temperature) {
        return Err(ApiError::bad_request(
            "validation_error",
            "temperature must be between 0.0 and 2.0",
        ));
    }

    Ok(ProviderTranslationPreviewRequest {
        qa_rules: parse_qa_rules(object)?,
        qa_config: parse_qa_configuration(object)?,
        project_path,
        segment_ids,
        provider,
        use_context_preview,
        include_surrounding_segments,
        surrounding_before,
        surrounding_after,
        include_unconfirmed_context,
        temperature,
    })
}

fn parse_provider_translation_preview_batch_request(
    body: &[u8],
) -> Result<ProviderTranslationPreviewBatchRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_ids = required_string_array_field(object, "segmentIds")?;
    let provider = required_provider_config(object)?;
    let translation_profile =
        optional_translation_profile_field(object, "translationProfile")?.unwrap_or_default();
    let profile_defaults = translation_profile.defaults();
    let use_context_preview = optional_bool_field(object, "useContextPreview")?.unwrap_or(true);
    let include_surrounding_segments = optional_bool_field(object, "includeSurroundingSegments")?
        .unwrap_or(use_context_preview && profile_defaults.include_surrounding_segments);
    let surrounding_before = optional_usize_field(object, "surroundingBefore")?
        .unwrap_or(profile_defaults.surrounding_before);
    let surrounding_after = optional_usize_field(object, "surroundingAfter")?
        .unwrap_or(profile_defaults.surrounding_after);
    let include_characters = optional_bool_field(object, "includeCharacters")?
        .unwrap_or(profile_defaults.include_characters);
    let include_relations = optional_bool_field(object, "includeRelations")?
        .unwrap_or(profile_defaults.include_relations);
    let include_glossary = optional_bool_field(object, "includeGlossary")?
        .unwrap_or(profile_defaults.include_glossary);
    let include_unconfirmed_context =
        optional_bool_field(object, "includeUnconfirmedContext")?.unwrap_or(false);
    let temperature =
        optional_f64_field(object, "temperature")?.unwrap_or(DEFAULT_PROVIDER_TEMPERATURE);

    if segment_ids.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not be empty",
        ));
    }

    if segment_ids.len() > MAX_MOCK_TRANSLATION_SEGMENT_IDS {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must contain 20 or fewer IDs",
        ));
    }

    if has_duplicates(&segment_ids) {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not contain duplicate IDs",
        ));
    }

    if surrounding_before > MAX_SURROUNDING_SEGMENT_COUNT
        || surrounding_after > MAX_SURROUNDING_SEGMENT_COUNT
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    if !temperature.is_finite() || !(0.0..=2.0).contains(&temperature) {
        return Err(ApiError::bad_request(
            "validation_error",
            "temperature must be between 0.0 and 2.0",
        ));
    }

    Ok(ProviderTranslationPreviewBatchRequest {
        qa_rules: parse_qa_rules(object)?,
        qa_config: parse_qa_configuration(object)?,
        project_path,
        segment_ids,
        translation_profile,
        provider,
        use_context_preview,
        include_surrounding_segments,
        surrounding_before,
        surrounding_after,
        include_characters,
        include_relations,
        include_glossary,
        include_unconfirmed_context,
        temperature,
    })
}

fn parse_translation_context_estimate_request(
    body: &[u8],
) -> Result<TranslationContextEstimateRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let segment_ids = required_string_array_field(object, "segmentIds")?;
    let translation_profile =
        optional_translation_profile_field(object, "translationProfile")?.unwrap_or_default();
    let profile_defaults = translation_profile.defaults();
    let include_surrounding_segments = optional_bool_field(object, "includeSurroundingSegments")?
        .unwrap_or(profile_defaults.include_surrounding_segments);
    let surrounding_before = optional_usize_field(object, "surroundingBefore")?
        .unwrap_or(profile_defaults.surrounding_before);
    let surrounding_after = optional_usize_field(object, "surroundingAfter")?
        .unwrap_or(profile_defaults.surrounding_after);
    let include_characters = optional_bool_field(object, "includeCharacters")?
        .unwrap_or(profile_defaults.include_characters);
    let include_relations = optional_bool_field(object, "includeRelations")?
        .unwrap_or(profile_defaults.include_relations);
    let include_glossary = optional_bool_field(object, "includeGlossary")?
        .unwrap_or(profile_defaults.include_glossary);
    let include_unconfirmed_context =
        optional_bool_field(object, "includeUnconfirmedContext")?.unwrap_or(false);
    let token_budget = match optional_u64_field(object, "tokenBudget")? {
        Some(value) if value > MAX_CONTEXT_TOKEN_BUDGET as u64 => {
            return Err(ApiError::bad_request(
                "validation_error",
                "tokenBudget must be between 1 and 1000000",
            ));
        }
        Some(value) => value as usize,
        None => DEFAULT_CONTEXT_TOKEN_BUDGET,
    };
    let budget_source = if object.contains_key("tokenBudget") {
        EstimateBudgetSource::Request
    } else {
        EstimateBudgetSource::Default
    };

    if segment_ids.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not be empty",
        ));
    }

    if segment_ids.len() > MAX_MOCK_TRANSLATION_SEGMENT_IDS {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must contain 20 or fewer IDs",
        ));
    }

    if has_duplicates(&segment_ids) {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not contain duplicate IDs",
        ));
    }

    if surrounding_before > MAX_SURROUNDING_SEGMENT_COUNT
        || surrounding_after > MAX_SURROUNDING_SEGMENT_COUNT
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    if token_budget == 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "tokenBudget must be between 1 and 1000000",
        ));
    }

    Ok(TranslationContextEstimateRequest {
        project_path,
        segment_ids,
        translation_profile,
        include_surrounding_segments,
        surrounding_before,
        surrounding_after,
        include_characters,
        include_relations,
        include_glossary,
        include_unconfirmed_context,
        token_budget,
        budget_source,
    })
}

fn parse_translation_run_plan_preview_request(
    body: &[u8],
) -> Result<TranslationRunPlanPreviewRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let target = required_run_plan_target(object)?;
    let batch_size = optional_usize_field(object, "batchSize")?.unwrap_or(5);
    let translation_profile =
        optional_translation_profile_field(object, "translationProfile")?.unwrap_or_default();
    let profile_defaults = translation_profile.defaults();
    let include_reviewed = optional_bool_field(object, "includeReviewed")?.unwrap_or(false);
    let include_manual_fixed = optional_bool_field(object, "includeManualFixed")?.unwrap_or(false);
    let include_surrounding_segments = optional_bool_field(object, "includeSurroundingSegments")?
        .unwrap_or(profile_defaults.include_surrounding_segments);
    let surrounding_before = optional_usize_field(object, "surroundingBefore")?
        .unwrap_or(profile_defaults.surrounding_before);
    let surrounding_after = optional_usize_field(object, "surroundingAfter")?
        .unwrap_or(profile_defaults.surrounding_after);
    let include_characters = optional_bool_field(object, "includeCharacters")?
        .unwrap_or(profile_defaults.include_characters);
    let include_relations = optional_bool_field(object, "includeRelations")?
        .unwrap_or(profile_defaults.include_relations);
    let include_glossary = optional_bool_field(object, "includeGlossary")?
        .unwrap_or(profile_defaults.include_glossary);
    let include_unconfirmed_context =
        optional_bool_field(object, "includeUnconfirmedContext")?.unwrap_or(false);
    let token_budget = match optional_u64_field(object, "contextBudget")? {
        Some(value) if value > MAX_CONTEXT_TOKEN_BUDGET as u64 => {
            return Err(ApiError::bad_request(
                "validation_error",
                "contextBudget must be between 1 and 1000000",
            ));
        }
        Some(value) => value as usize,
        None => DEFAULT_CONTEXT_TOKEN_BUDGET,
    };
    let budget_source = if object.contains_key("contextBudget") {
        EstimateBudgetSource::Request
    } else {
        EstimateBudgetSource::Default
    };

    if batch_size == 0 || batch_size > MAX_MOCK_TRANSLATION_SEGMENT_IDS {
        return Err(ApiError::bad_request(
            "validation_error",
            "batchSize must be between 1 and 20",
        ));
    }

    if surrounding_before > MAX_SURROUNDING_SEGMENT_COUNT
        || surrounding_after > MAX_SURROUNDING_SEGMENT_COUNT
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    if token_budget == 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "contextBudget must be between 1 and 1000000",
        ));
    }

    Ok(TranslationRunPlanPreviewRequest {
        project_path,
        target,
        batch_size,
        translation_profile,
        include_reviewed,
        include_manual_fixed,
        include_surrounding_segments,
        surrounding_before,
        surrounding_after,
        include_characters,
        include_relations,
        include_glossary,
        include_unconfirmed_context,
        token_budget,
        budget_source,
    })
}

fn parse_translation_run_execute_request(
    body: &[u8],
) -> Result<TranslationRunExecuteRequest, ApiError> {
    let payload: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = payload.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "request body must be a JSON object")
    })?;

    let project_path = required_field(json_string_field(object, "projectPath")?, "projectPath")?;
    let target = required_run_plan_target(object)?;
    let batch_size = optional_usize_field(object, "batchSize")?.unwrap_or(5);
    let translation_profile =
        optional_translation_profile_field(object, "translationProfile")?.unwrap_or_default();
    let profile_defaults = translation_profile.defaults();
    let provider = required_provider_config(object)?;
    let use_context_preview = optional_bool_field(object, "useContextPreview")?.unwrap_or(true);
    let include_reviewed = optional_bool_field(object, "includeReviewed")?.unwrap_or(false);
    let include_manual_fixed = optional_bool_field(object, "includeManualFixed")?.unwrap_or(false);
    let include_surrounding_segments = optional_bool_field(object, "includeSurroundingSegments")?
        .unwrap_or(use_context_preview && profile_defaults.include_surrounding_segments);
    let surrounding_before = optional_usize_field(object, "surroundingBefore")?
        .unwrap_or(profile_defaults.surrounding_before);
    let surrounding_after = optional_usize_field(object, "surroundingAfter")?
        .unwrap_or(profile_defaults.surrounding_after);
    let include_characters = optional_bool_field(object, "includeCharacters")?
        .unwrap_or(profile_defaults.include_characters);
    let include_relations = optional_bool_field(object, "includeRelations")?
        .unwrap_or(profile_defaults.include_relations);
    let include_glossary = optional_bool_field(object, "includeGlossary")?
        .unwrap_or(profile_defaults.include_glossary);
    let include_unconfirmed_context =
        optional_bool_field(object, "includeUnconfirmedContext")?.unwrap_or(false);
    let temperature =
        optional_f64_field(object, "temperature")?.unwrap_or(DEFAULT_PROVIDER_TEMPERATURE);
    let token_budget = match optional_u64_field(object, "contextBudget")? {
        Some(value) if value > MAX_CONTEXT_TOKEN_BUDGET as u64 => {
            return Err(ApiError::bad_request(
                "validation_error",
                "contextBudget must be between 1 and 1000000",
            ));
        }
        Some(value) => value as usize,
        None => DEFAULT_CONTEXT_TOKEN_BUDGET,
    };
    let budget_source = if object.contains_key("contextBudget") {
        EstimateBudgetSource::Request
    } else {
        EstimateBudgetSource::Default
    };
    let stop_on_first_error = optional_bool_field(object, "stopOnFirstError")?.unwrap_or(false);
    let split_on_failure = optional_bool_field(object, "splitOnFailure")?.unwrap_or(false);

    if batch_size == 0 || batch_size > MAX_MOCK_TRANSLATION_SEGMENT_IDS {
        return Err(ApiError::bad_request(
            "validation_error",
            "batchSize must be between 1 and 20",
        ));
    }

    if surrounding_before > MAX_SURROUNDING_SEGMENT_COUNT
        || surrounding_after > MAX_SURROUNDING_SEGMENT_COUNT
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    if token_budget == 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "contextBudget must be between 1 and 1000000",
        ));
    }

    if !temperature.is_finite() || !(0.0..=2.0).contains(&temperature) {
        return Err(ApiError::bad_request(
            "validation_error",
            "temperature must be between 0.0 and 2.0",
        ));
    }

    Ok(TranslationRunExecuteRequest {
        progress: object
            .get("progress")
            .map(|v| {
                serde_json::from_value(v.clone()).map_err(|_| {
                    ApiError::bad_request("validation_error", "invalid translation progress")
                })
            })
            .transpose()?,
        qa_rules: parse_qa_rules(object)?,
        qa_config: parse_qa_configuration(object)?,
        project_path,
        target,
        batch_size,
        translation_profile,
        provider,
        use_context_preview,
        include_reviewed,
        include_manual_fixed,
        include_surrounding_segments,
        surrounding_before,
        surrounding_after,
        include_characters,
        include_relations,
        include_glossary,
        include_unconfirmed_context,
        temperature,
        token_budget,
        budget_source,
        stop_on_first_error,
        split_on_failure,
    })
}

fn required_provider_kind(
    provider: &serde_json::Map<String, serde_json::Value>,
) -> Result<ProviderKind, ApiError> {
    let kind = required_field(json_string_field(provider, "kind")?, "provider.kind")?;
    // Older Core versions ignore unknown fields, but reject an unknown kind.
    // Keep the explicit effort inseparable from this opt-in request kind.
    if kind == "llama_cpp_chat_template" {
        if provider.keys().any(|key| {
            !matches!(
                key.as_str(),
                "kind" | "baseUrl" | "model" | "apiKey" | "timeoutMs" | "reasoningEffort"
            )
        }) {
            return Err(ApiError::bad_request(
                "validation_error",
                "unsupported provider field for llama_cpp_chat_template",
            ));
        }
        let effort = match provider
            .get("reasoningEffort")
            .and_then(serde_json::Value::as_str)
        {
            Some("low") => ReasoningEffort::Low,
            Some("medium") => ReasoningEffort::Medium,
            Some("high") => ReasoningEffort::High,
            Some("xhigh") => ReasoningEffort::Xhigh,
            _ => {
                return Err(ApiError::bad_request(
                    "validation_error",
                    "provider.reasoningEffort must be low, medium, high, or xhigh",
                ))
            }
        };
        return Ok(ProviderKind::LlamaCppChatTemplate(effort));
    }
    if provider.contains_key("reasoningEffort") {
        return Err(ApiError::bad_request(
            "validation_error",
            "provider.reasoningEffort requires provider.kind llama_cpp_chat_template",
        ));
    }
    match kind.as_str() {
        "openai_compatible" => Ok(ProviderKind::OpenAiCompatible),
        "openai" => Ok(ProviderKind::OpenAi),
        "anthropic_claude" => Ok(ProviderKind::AnthropicClaude),
        _ => Err(ApiError::bad_request(
            "validation_error",
            "provider.kind must be openai_compatible, openai, anthropic_claude, or llama_cpp_chat_template",
        )),
    }
}

fn required_provider_config(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<OpenAiCompatibleProviderConfig, ApiError> {
    let provider = object
        .get("provider")
        .ok_or_else(|| ApiError::bad_request("validation_error", "provider is required"))?;
    let provider = provider.as_object().ok_or_else(|| {
        ApiError::bad_request("validation_error", "provider must be a JSON object")
    })?;
    let kind = required_provider_kind(provider)?;
    let base_url = required_field(json_string_field(provider, "baseUrl")?, "provider.baseUrl")?;
    let confirmed_external_origin =
        optional_required_json_string_field(provider, "confirmedExternalOrigin")?;
    let model = required_field(json_string_field(provider, "model")?, "provider.model")?;
    let api_key = optional_provider_api_key_field(provider, "apiKey")?;
    let timeout_ms =
        optional_u64_field(provider, "timeoutMs")?.unwrap_or(DEFAULT_PROVIDER_TIMEOUT_MS);

    if timeout_ms < MIN_PROVIDER_TIMEOUT_MS || timeout_ms > MAX_PROVIDER_TIMEOUT_MS {
        return Err(ApiError::bad_request(
            "validation_error",
            "provider.timeoutMs must be between 1000 and 3600000",
        ));
    }

    Ok(OpenAiCompatibleProviderConfig {
        kind,
        base_url,
        confirmed_external_origin,
        model,
        api_key,
        timeout_ms,
    })
}

fn optional_required_json_string_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    if value.is_null() {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must not be null"),
        ));
    }

    let Some(value) = value.as_str() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a string when provided"),
        ));
    };

    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must not be empty"),
        ));
    }

    Ok(Some(trimmed.to_string()))
}

fn required_string_array_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Vec<String>, ApiError> {
    let Some(value) = object.get(name) else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} is required"),
        ));
    };
    let Some(values) = value.as_array() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be an array of strings"),
        ));
    };
    let mut strings = Vec::new();

    for value in values {
        let Some(item) = value.as_str() else {
            return Err(ApiError::bad_request(
                "validation_error",
                &format!("{name} must be an array of strings"),
            ));
        };
        let trimmed = item.trim();

        if trimmed.is_empty() {
            return Err(ApiError::bad_request(
                "validation_error",
                &format!("{name} must not contain empty strings"),
            ));
        }

        strings.push(trimmed.to_string());
    }

    Ok(strings)
}

fn optional_bool_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<bool>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    value.as_bool().map(Some).ok_or_else(|| {
        ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a boolean when provided"),
        )
    })
}

fn optional_string_map_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<BTreeMap<String, String>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(BTreeMap::new());
    };

    if value.is_null() {
        return Ok(BTreeMap::new());
    }

    let Some(map) = value.as_object() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be an object when provided"),
        ));
    };

    let mut output = BTreeMap::new();
    for (key, value) in map {
        let Some(value) = value.as_str() else {
            return Err(ApiError::bad_request(
                "validation_error",
                &format!("{name} values must be strings"),
            ));
        };
        output.insert(key.to_string(), value.to_string());
    }

    Ok(output)
}

fn optional_usize_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<usize>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };
    let Some(value) = value.as_i64() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a non-negative integer when provided"),
        ));
    };

    if value < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a non-negative integer when provided"),
        ));
    }

    Ok(Some(value as usize))
}

fn optional_u64_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<u64>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };
    let Some(value) = value.as_i64() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a non-negative integer when provided"),
        ));
    };

    if value < 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a non-negative integer when provided"),
        ));
    }

    Ok(Some(value as u64))
}

fn optional_f64_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<f64>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    value.as_f64().map(Some).ok_or_else(|| {
        ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a number when provided"),
        )
    })
}

fn optional_mock_translation_style(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<MockTranslationStyle>, ApiError> {
    let Some(style) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    match style.as_str() {
        "prefix" => Ok(Some(MockTranslationStyle::Prefix)),
        "placeholder" => Ok(Some(MockTranslationStyle::Placeholder)),
        _ => Err(ApiError::bad_request(
            "validation_error",
            "mockStyle must be one of prefix, placeholder",
        )),
    }
}

fn optional_translation_profile_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<TranslationProfile>, ApiError> {
    let Some(profile) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    TranslationProfile::from_id(&profile).map(Some).ok_or_else(|| {
        ApiError::bad_request(
            "validation_error",
            "translationProfile must be one of general, novel, visual_novel, game, system_ui, custom",
        )
    })
}

fn required_run_plan_target(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<TranslationRunPlanTarget, ApiError> {
    let target = object
        .get("target")
        .ok_or_else(|| ApiError::bad_request("validation_error", "target is required"))?;
    let target = target
        .as_object()
        .ok_or_else(|| ApiError::bad_request("validation_error", "target must be a JSON object"))?;
    let target_type = optional_required_json_string_field(target, "type")?
        .ok_or_else(|| ApiError::bad_request("validation_error", "target.type is required"))?;

    match target_type.as_str() {
        "segmentIds" => {
            let segment_ids = required_string_array_field(target, "segmentIds")?;
            if segment_ids.is_empty() {
                return Err(ApiError::bad_request(
                    "validation_error",
                    "target.segmentIds must not be empty",
                ));
            }
            if has_duplicates(&segment_ids) {
                return Err(ApiError::bad_request(
                    "validation_error",
                    "target.segmentIds must not contain duplicate IDs",
                ));
            }
            Ok(TranslationRunPlanTarget::SegmentIds(segment_ids))
        }
        "range" => {
            let start_segment_id = required_field(
                json_string_field(target, "startSegmentId")?,
                "target.startSegmentId",
            )?;
            let end_segment_id = required_field(
                json_string_field(target, "endSegmentId")?,
                "target.endSegmentId",
            )?;
            Ok(TranslationRunPlanTarget::Range {
                start_segment_id,
                end_segment_id,
            })
        }
        "untranslated" => Ok(TranslationRunPlanTarget::Untranslated),
        "filtered" => {
            let filters = run_plan_target_filters(target.get("filters"))?;
            Ok(TranslationRunPlanTarget::Filtered(filters))
        }
        _ => Err(ApiError::bad_request(
            "validation_error",
            "target.type must be one of segmentIds, range, untranslated, filtered",
        )),
    }
}

fn run_plan_target_filters(
    value: Option<&serde_json::Value>,
) -> Result<SegmentListFilters, ApiError> {
    let Some(value) = value else {
        return Ok(SegmentListFilters::default());
    };
    if value.is_null() {
        return Ok(SegmentListFilters::default());
    }
    let payload: SegmentListFiltersPayload =
        serde_json::from_value(value.clone()).map_err(|_| {
            ApiError::bad_request("validation_error", "target.filters must be a JSON object")
        })?;
    Ok(parse_segment_list_filters(Some(payload))?.unwrap_or_default())
}

fn has_duplicates(values: &[String]) -> bool {
    let mut seen = HashSet::new();
    values.iter().any(|value| !seen.insert(value.as_str()))
}

fn optional_aliases_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<Vec<String>>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    let Some(values) = value.as_array() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be an array of strings"),
        ));
    };

    let mut aliases = Vec::new();

    for value in values {
        let Some(alias) = value.as_str() else {
            return Err(ApiError::bad_request(
                "validation_error",
                &format!("{name} must be an array of strings"),
            ));
        };

        aliases.push(alias.to_string());
    }

    Ok(Some(normalized_aliases(aliases)))
}

fn json_string_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    if value.is_null() {
        return Ok(None);
    }

    value
        .as_str()
        .map(|value| Some(value.to_string()))
        .ok_or_else(|| {
            ApiError::bad_request(
                "validation_error",
                &format!("{name} must be a string when provided"),
            )
        })
}

fn optional_nullable_json_string_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<Option<String>>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    if value.is_null() {
        return Ok(Some(None));
    }

    let Some(value) = value.as_str() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a string or null when provided"),
        ));
    };

    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must not be empty when provided"),
        ));
    }

    Ok(Some(Some(trimmed.to_string())))
}

fn optional_blank_nullable_json_string_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<Option<String>>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    if value.is_null() {
        return Ok(Some(None));
    }

    let Some(value) = value.as_str() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a string or null when provided"),
        ));
    };

    let trimmed = value.trim();
    if trimmed.is_empty() {
        Ok(Some(None))
    } else {
        Ok(Some(Some(trimmed.to_string())))
    }
}

fn required_source_correction_text_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<String, ApiError> {
    let Some(value) = object.get(name) else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} is required"),
        ));
    };

    value
        .as_str()
        .map(|value| value.to_string())
        .ok_or_else(|| {
            ApiError::bad_request(
                "validation_error",
                &format!("{name} must be a string when provided"),
            )
        })
}

fn optional_provider_api_key_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(value) = object.get(name) else {
        return Ok(None);
    };

    if value.is_null() {
        return Ok(None);
    }

    let Some(value) = value.as_str() else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must be a string or null when provided"),
        ));
    };

    if value.is_empty() {
        return Ok(None);
    }

    if value
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must not contain whitespace or control characters"),
        ));
    }

    Ok(Some(value.to_string()))
}

fn required_field(value: Option<String>, name: &'static str) -> Result<String, ApiError> {
    let Some(value) = value else {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} is required"),
        ));
    };

    if value.trim().is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{name} must not be empty"),
        ));
    }

    Ok(value)
}

fn optional_trimmed_field(value: Option<String>) -> Option<String> {
    value.and_then(|value| {
        let trimmed = value.trim();

        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn optional_validated_segment_type(value: Option<String>) -> Result<Option<String>, ApiError> {
    let Some(value) = optional_trimmed_field(value) else {
        return Ok(None);
    };

    if is_allowed_segment_type(&value) {
        Ok(Some(value))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "segmentType must be one of unknown, dialogue, narration, choice, system",
        ))
    }
}

fn optional_segment_source_format(value: Option<String>) -> Result<Option<String>, ApiError> {
    let Some(value) = optional_trimmed_field(value).map(|value| value.to_lowercase()) else {
        return Ok(None);
    };

    if is_allowed_segment_source_format(&value) {
        Ok(Some(value))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "sourceFormat must be one of txt, markdown, csv, tsv, po, xliff_1_2, xliff_2_0, tbx, tmx",
        ))
    }
}

fn optional_validated_mapping_status(value: Option<String>) -> Result<Option<String>, ApiError> {
    let Some(value) = optional_trimmed_field(value) else {
        return Ok(None);
    };

    if is_allowed_mapping_status(&value) {
        Ok(Some(value))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "mappingStatus must be one of raw_imported, auto_detected, ai_suggested, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn optional_translation_status(value: Option<String>) -> Result<Option<String>, ApiError> {
    let Some(status) = optional_trimmed_field(value) else {
        return Ok(None);
    };

    if is_allowed_translation_status(&status) {
        Ok(Some(status))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "translationStatus must be one of untranslated, machine_translated, needs_review, reviewed, manual_fixed, error",
        ))
    }
}

fn optional_translation_status_field(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(status) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    optional_translation_status(Some(status))
}

fn reject_translation_provider_fields(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), ApiError> {
    const FORBIDDEN_FIELDS: [&str; 8] = [
        "provider",
        "apiKey",
        "api_key",
        "model",
        "prompt",
        "rawResponse",
        "providerRawResponse",
        "providerResponse",
    ];

    for field in FORBIDDEN_FIELDS {
        if object.contains_key(field) {
            return Err(ApiError::bad_request(
                "validation_error",
                "provider, API key, model, prompt, and raw response fields are not accepted",
            ));
        }
    }

    Ok(())
}

fn reject_segment_source_correction_fields(
    object: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), ApiError> {
    for field in [
        "sourceText",
        "importedSourceText",
        "correctedSourceText",
        "effectiveSourceText",
        "hasSourceCorrection",
        "sourceCorrectionStatus",
        "sourceCorrectedAt",
    ] {
        if object.contains_key(field) {
            return Err(ApiError::bad_request(
                "validation_error",
                "source correction fields are not accepted by segments/update",
            ));
        }
    }

    Ok(())
}

fn required_character_status(value: Option<String>) -> Result<String, ApiError> {
    let status = required_field(value, "status")?.trim().to_string();

    if is_allowed_character_status(&status) {
        Ok(status)
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, ai_suggested, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn optional_character_status(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(status) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    if is_allowed_character_status(&status) {
        Ok(Some(status))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, ai_suggested, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn required_glossary_status(value: Option<String>) -> Result<String, ApiError> {
    let status = required_field(value, "status")?.trim().to_string();

    if is_allowed_glossary_status(&status) {
        Ok(status)
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn optional_glossary_status(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(status) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    if is_allowed_glossary_status(&status) {
        Ok(Some(status))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn required_relation_status(value: Option<String>) -> Result<String, ApiError> {
    let status = required_field(value, "status")?.trim().to_string();

    if is_allowed_relation_status(&status) {
        Ok(status)
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn optional_relation_status(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(status) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    if is_allowed_relation_status(&status) {
        Ok(Some(status))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn required_work_context_scope_type(value: Option<String>) -> Result<String, ApiError> {
    let scope_type = required_field(value, "scopeType")?.trim().to_string();

    if is_allowed_work_context_scope_type(&scope_type) {
        Ok(scope_type)
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "scopeType must be one of project, chapter, scene, selection",
        ))
    }
}

fn optional_work_context_scope_type(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(scope_type) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    if is_allowed_work_context_scope_type(&scope_type) {
        Ok(Some(scope_type))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "scopeType must be one of project, chapter, scene, selection",
        ))
    }
}

fn required_work_context_status(value: Option<String>) -> Result<String, ApiError> {
    let status = required_field(value, "status")?.trim().to_string();

    if is_allowed_work_context_status(&status) {
        Ok(status)
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn optional_work_context_status(
    object: &serde_json::Map<String, serde_json::Value>,
    name: &'static str,
) -> Result<Option<String>, ApiError> {
    let Some(status) = optional_required_json_string_field(object, name)? else {
        return Ok(None);
    };

    if is_allowed_work_context_status(&status) {
        Ok(Some(status))
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, needs_review, confirmed, manual_fixed",
        ))
    }
}

fn is_allowed_segment_type(value: &str) -> bool {
    matches!(
        value,
        "unknown" | "dialogue" | "narration" | "choice" | "system"
    )
}

fn is_allowed_segment_source_format(value: &str) -> bool {
    matches!(
        value,
        "txt" | "markdown" | "csv" | "tsv" | "po" | "xliff_1_2" | "xliff_2_0" | "tbx" | "tmx"
    )
}

fn is_allowed_mapping_status(value: &str) -> bool {
    matches!(
        value,
        "raw_imported"
            | "auto_detected"
            | "ai_suggested"
            | "needs_review"
            | "confirmed"
            | "manual_fixed"
    )
}

fn next_update_timestamp(existing: &str) -> String {
    let now = current_timestamp();

    if now != existing {
        return now;
    }

    let seconds = current_millis() / 1000 + 1;
    format!("unix:{seconds}")
}

fn short_hash(bytes: &[u8]) -> String {
    let mut hash = 0xcbf29ce484222325_u64;

    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }

    format!("{hash:016x}")
}

fn is_constraint_violation(error: &SqliteError) -> bool {
    matches!(
        error,
        SqliteError::SqliteFailure(sqlite_error, _)
            if sqlite_error.code == ErrorCode::ConstraintViolation
    )
}

fn validated_project_path(raw_path: &str) -> Result<PathBuf, ApiError> {
    validated_absolute_path(raw_path, "projectPath")
}

fn validated_storable_project_path(raw_path: &str) -> Result<PathBuf, ApiError> {
    if raw_path.chars().any(char::is_control) {
        return Err(ApiError::bad_request(
            "validation_error",
            "projectPath must not contain control characters",
        ));
    }

    validated_project_path(raw_path.trim())
}

fn validated_absolute_path(raw_path: &str, field_name: &'static str) -> Result<PathBuf, ApiError> {
    let project_path = PathBuf::from(raw_path);

    if !project_path.is_absolute() {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{field_name} must be an absolute path"),
        ));
    }

    if project_path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(ApiError::bad_request(
            "validation_error",
            &format!("{field_name} must not contain parent directory components"),
        ));
    }

    Ok(project_path)
}

fn default_dev_last_project_state_path() -> PathBuf {
    let cwd = env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let root = if cwd
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("core"))
    {
        cwd.parent()
            .map(PathBuf::from)
            .unwrap_or_else(|| cwd.clone())
    } else {
        cwd
    };

    root.join("_tmp")
        .join("core-dev-state")
        .join("last-project.json")
}

fn read_last_project_state(state_path: &PathBuf) -> Result<LastProjectResponse, ApiError> {
    let Ok(bytes) = fs::read(state_path) else {
        return Ok(LastProjectResponse {
            last_project_path: None,
            updated_at: None,
        });
    };
    let Ok(state) = serde_json::from_slice::<LastProjectStateFile>(&bytes) else {
        return Ok(LastProjectResponse {
            last_project_path: None,
            updated_at: None,
        });
    };

    Ok(LastProjectResponse {
        last_project_path: Some(state.last_project_path),
        updated_at: Some(state.updated_at),
    })
}

fn write_last_project_state(
    state_path: &PathBuf,
    last_project_path: String,
) -> Result<LastProjectResponse, ApiError> {
    let updated_at = current_timestamp();
    let state = LastProjectStateFile {
        last_project_path,
        updated_at,
    };
    let Some(parent) = state_path.parent() else {
        return Err(ApiError::internal("dev state path is invalid"));
    };

    fs::create_dir_all(parent)
        .map_err(|_| ApiError::internal("failed to create Developer Preview state directory"))?;
    let body = serde_json::to_vec_pretty(&state)
        .map_err(|_| ApiError::internal("failed to serialize Developer Preview state"))?;
    fs::write(state_path, body)
        .map_err(|_| ApiError::internal("failed to write Developer Preview state"))?;

    Ok(LastProjectResponse {
        last_project_path: Some(state.last_project_path),
        updated_at: Some(state.updated_at),
    })
}

fn clear_last_project_state(state_path: &PathBuf) -> Result<LastProjectResponse, ApiError> {
    match fs::remove_file(state_path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => {
            return Err(ApiError::internal(
                "failed to clear Developer Preview state",
            ))
        }
    }

    Ok(LastProjectResponse {
        last_project_path: None,
        updated_at: None,
    })
}

fn build_dashboard_summary(project_path: String) -> Result<DashboardSummaryResponse, ApiError> {
    let project = open_project(OpenProjectRequest { project_path })?;
    let validated_path = validated_project_path(&project.project_path)?;
    let db_path = validated_path.join("project.db");
    let connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;
    let status_counts = dashboard_translation_status_counts(&connection, &project.project_id)?;
    let (latest_import_name, latest_import_segments) =
        latest_dashboard_import(&connection, &project.project_id)?;

    Ok(DashboardSummaryResponse {
        segment_count: status_counts.0,
        translation_status_counts: status_counts.1,
        character_count: dashboard_count(&connection, "characters", &project.project_id)?,
        relation_count: dashboard_count(&connection, "character_relations", &project.project_id)?,
        glossary_count: dashboard_count(&connection, "glossary_terms", &project.project_id)?,
        work_context_count: dashboard_count(&connection, "work_contexts", &project.project_id)?,
        import_count: dashboard_count(&connection, "import_jobs", &project.project_id)?,
        latest_import_name,
        latest_import_segments,
        trace: DashboardSummaryTrace {
            provider_called: false,
            persisted: false,
        },
    })
}

fn dashboard_translation_status_counts(
    connection: &Connection,
    project_id: &str,
) -> Result<(i64, DashboardTranslationStatusCounts), ApiError> {
    connection
        .query_row(
            "SELECT
                COUNT(*),
                SUM(CASE WHEN translation_status = 'untranslated' THEN 1 ELSE 0 END),
                SUM(CASE WHEN translation_status = 'machine_translated' THEN 1 ELSE 0 END),
                SUM(CASE WHEN translation_status = 'needs_review' THEN 1 ELSE 0 END),
                SUM(CASE WHEN translation_status = 'reviewed' THEN 1 ELSE 0 END),
                SUM(CASE WHEN translation_status = 'manual_fixed' THEN 1 ELSE 0 END),
                SUM(CASE WHEN translation_status = 'error' THEN 1 ELSE 0 END)
            FROM segments
            WHERE project_id = ?1",
            params![project_id],
            |row| {
                let segment_count = row.get::<_, i64>(0)?;
                let counts = DashboardTranslationStatusCounts {
                    untranslated: row.get::<_, Option<i64>>(1)?.unwrap_or(0),
                    machine_translated: row.get::<_, Option<i64>>(2)?.unwrap_or(0),
                    needs_review: row.get::<_, Option<i64>>(3)?.unwrap_or(0),
                    reviewed: row.get::<_, Option<i64>>(4)?.unwrap_or(0),
                    manual_fixed: row.get::<_, Option<i64>>(5)?.unwrap_or(0),
                    error: row.get::<_, Option<i64>>(6)?.unwrap_or(0),
                };
                Ok((segment_count, counts))
            },
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read dashboard summary")
        })
}

fn dashboard_count(
    connection: &Connection,
    table_name: &'static str,
    project_id: &str,
) -> Result<i64, ApiError> {
    connection
        .query_row(
            &format!("SELECT COUNT(*) FROM {table_name} WHERE project_id = ?1"),
            params![project_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read dashboard summary")
        })
}

fn latest_dashboard_import(
    connection: &Connection,
    project_id: &str,
) -> Result<(Option<String>, Option<i64>), ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT source_file_name, total_segments
             FROM import_jobs
             WHERE project_id = ?1
             ORDER BY created_at DESC, rowid DESC
             LIMIT 1",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read dashboard summary")
        })?;
    let mut rows = statement.query(params![project_id]).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to read dashboard summary")
    })?;

    match rows.next().map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to read dashboard summary")
    })? {
        Some(row) => Ok((
            Some(row.get(0).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read dashboard summary")
            })?),
            Some(row.get(1).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read dashboard summary")
            })?),
        )),
        None => Ok((None, None)),
    }
}

fn current_timestamp() -> String {
    format!("unix:{}", current_millis() / 1000)
}

fn current_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn project_response_body(project: &ProjectRecord) -> String {
    serde_json::to_string(&ProjectResponse { project }).expect("project response should serialize")
}

fn dashboard_summary_response_body(response: &DashboardSummaryResponse) -> String {
    serde_json::to_string(response).expect("dashboard summary response should serialize")
}

fn last_project_response_body(response: &LastProjectResponse) -> String {
    serde_json::to_string(response).expect("last project response should serialize")
}

fn txt_import_response_body(response: &TxtImportResponse) -> String {
    serde_json::to_string(response).expect("TXT import response should serialize")
}

fn markdown_import_response_body(response: &MarkdownImportResponse) -> String {
    serde_json::to_string(response).expect("Markdown import response should serialize")
}

fn po_import_response_body(response: &PoImportResponse) -> String {
    serde_json::to_string(response).expect("PO import response should serialize")
}

fn xliff12_import_response_body(response: &Xliff12ImportResponse) -> String {
    serde_json::to_string(response).expect("XLIFF 1.2 import response should serialize")
}

fn xliff20_import_response_body(response: &Xliff20ImportResponse) -> String {
    serde_json::to_string(response).expect("XLIFF 2.0 import response should serialize")
}

fn tbx_import_response_body(response: &TbxImportResponse) -> String {
    serde_json::to_string(response).expect("TBX import response should serialize")
}

fn tabular_import_preview_response_body(response: &TabularImportPreviewResponse) -> String {
    serde_json::to_string(response).expect("tabular import preview response should serialize")
}

fn tabular_import_response_body(response: &TabularImportResponse) -> String {
    serde_json::to_string(response).expect("tabular import response should serialize")
}

fn import_jobs_list_response_body(response: &ImportJobListResponse) -> String {
    serde_json::to_string(response).expect("import jobs list response should serialize")
}

fn segment_list_response_body(response: &SegmentListResponse) -> String {
    serde_json::to_string(response).expect("segment list response should serialize")
}

fn segment_response_body(segment: SegmentListItem) -> String {
    serde_json::to_string(&SegmentResponse { segment }).expect("segment response should serialize")
}

fn segment_reorder_response_body(response: &SegmentReorderResponse) -> String {
    serde_json::to_string(response).expect("segment reorder response should serialize")
}

fn translation_list_response_body(response: &TranslationListResponse) -> String {
    serde_json::to_string(response).expect("translation list response should serialize")
}

fn translation_response_body(translation: TranslationRecord) -> String {
    serde_json::to_string(&TranslationResponse { translation })
        .expect("translation response should serialize")
}

fn export_preview_response_body(response: &ExportPreviewResponse) -> String {
    serde_json::to_string(response).expect("export preview response should serialize")
}

fn export_write_response_body(response: &ExportWriteResponse) -> String {
    serde_json::to_string(response).expect("export write response should serialize")
}

fn export_preset_list_response_body(response: &ExportPresetListResponse) -> String {
    serde_json::to_string(response).expect("export preset list response should serialize")
}

fn export_preset_save_response_body(response: &ExportPresetSaveResponse) -> String {
    serde_json::to_string(response).expect("export preset save response should serialize")
}

fn export_preset_delete_response_body(response: &ExportPresetDeleteResponse) -> String {
    serde_json::to_string(response).expect("export preset delete response should serialize")
}

fn character_response_body(character: CharacterRecord) -> String {
    serde_json::to_string(&CharacterResponse { character })
        .expect("character response should serialize")
}

fn character_list_response_body(response: &CharacterListResponse) -> String {
    serde_json::to_string(response).expect("character list response should serialize")
}

fn character_delete_response_body(response: &CharacterDeleteResponse) -> String {
    serde_json::to_string(response).expect("character delete response should serialize")
}

fn glossary_term_response_body(glossary_term: GlossaryTermRecord) -> String {
    serde_json::to_string(&GlossaryTermResponse { glossary_term })
        .expect("glossary term response should serialize")
}

fn glossary_list_response_body(response: &GlossaryListResponse) -> String {
    serde_json::to_string(response).expect("glossary list response should serialize")
}

fn glossary_delete_response_body(response: &GlossaryDeleteResponse) -> String {
    serde_json::to_string(response).expect("glossary delete response should serialize")
}

fn relation_response_body(relation: RelationRecord) -> String {
    serde_json::to_string(&RelationResponse { relation })
        .expect("relation response should serialize")
}

fn relation_list_response_body(response: &RelationListResponse) -> String {
    serde_json::to_string(response).expect("relation list response should serialize")
}

fn relation_delete_response_body(response: &RelationDeleteResponse) -> String {
    serde_json::to_string(response).expect("relation delete response should serialize")
}

fn work_context_response_body(work_context: WorkContextRecord) -> String {
    serde_json::to_string(&WorkContextResponse { work_context })
        .expect("work context response should serialize")
}

fn work_context_list_response_body(response: &WorkContextListResponse) -> String {
    serde_json::to_string(response).expect("work context list response should serialize")
}

fn work_context_delete_response_body(response: &WorkContextDeleteResponse) -> String {
    serde_json::to_string(response).expect("work context delete response should serialize")
}

fn context_preview_response_body(response: ContextPreviewResponse) -> String {
    serde_json::to_string(&response).expect("context preview response should serialize")
}

fn mock_translation_response_body(response: MockTranslationResponse) -> String {
    serde_json::to_string(&response).expect("mock translation response should serialize")
}

fn provider_translation_preview_response_body(
    response: ProviderTranslationPreviewResponse,
) -> String {
    serde_json::to_string(&response).expect("provider preview response should serialize")
}

fn provider_translation_preview_batch_response_body(
    response: ProviderTranslationPreviewBatchResponse,
) -> String {
    serde_json::to_string(&response).expect("provider preview batch response should serialize")
}

fn translation_context_estimate_response_body(
    response: TranslationContextEstimateResponse,
) -> String {
    serde_json::to_string(&response).expect("context estimate response should serialize")
}

fn translation_run_plan_preview_response_body(
    response: TranslationRunPlanPreviewResponse,
) -> String {
    serde_json::to_string(&response).expect("translation run plan response should serialize")
}

fn translation_run_execute_response_body(response: TranslationRunExecuteResponse) -> String {
    serde_json::to_string(&response).expect("translation run execute response should serialize")
}

fn json_response(status_code: u16, body: &str) -> String {
    let reason = match status_code {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        409 => "Conflict",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        507 => "Insufficient Storage",
        _ => "Internal Server Error",
    };

    format!(
        "HTTP/1.1 {status_code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ApiError {
    status_code: u16,
    code: &'static str,
    message: String,
}

impl ApiError {
    fn bad_request(code: &'static str, message: &str) -> Self {
        Self {
            status_code: 400,
            code,
            message: message.to_string(),
        }
    }

    fn conflict(code: &'static str, message: &str) -> Self {
        Self {
            status_code: 409,
            code,
            message: message.to_string(),
        }
    }

    fn not_found(code: &'static str, message: &str) -> Self {
        Self {
            status_code: 404,
            code,
            message: message.to_string(),
        }
    }

    fn bad_gateway(code: &'static str, message: &str) -> Self {
        Self {
            status_code: 502,
            code,
            message: message.to_string(),
        }
    }

    fn gateway_timeout(code: &'static str, message: &str) -> Self {
        Self {
            status_code: 504,
            code,
            message: message.to_string(),
        }
    }

    fn service_unavailable(code: &'static str, message: &str) -> Self {
        Self {
            status_code: 503,
            code,
            message: message.to_string(),
        }
    }

    fn internal(message: &str) -> Self {
        Self {
            status_code: 500,
            code: "internal_error",
            message: message.to_string(),
        }
    }

    fn internal_with_code(code: &'static str, message: &str) -> Self {
        Self {
            status_code: 500,
            code,
            message: message.to_string(),
        }
    }

    fn body(&self) -> String {
        serde_json::to_string(&ApiErrorBody {
            error: self.code,
            message: &self.message,
        })
        .expect("error response should serialize")
    }
}

#[cfg(test)]
mod tests;
