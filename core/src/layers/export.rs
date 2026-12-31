use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::projects::{open_project, OpenProjectRequest, ProjectRecord, REQUIRED_PROJECT_DIRS};
use crate::storage::validate_project_db;
use crate::{validated_project_path, ApiError};

const FORMAT_CSV: &str = "csv";
const FORMAT_TSV: &str = "tsv";
const FORMAT_MARKDOWN: &str = "markdown";
const FORMAT_PO: &str = "po";
const FORMAT_XLIFF12: &str = "xliff12";
const FORMAT_XLIFF20: &str = "xliff20";
const FORMAT_TBX: &str = "tbx";
const FORMAT_TMX: &str = "tmx";
const READINESS_REVIEWED_ONLY: &str = "reviewed_only";
const READINESS_REVIEWED_AND_MACHINE: &str = "reviewed_and_machine";
const STATUS_MACHINE_TRANSLATED: &str = "machine_translated";
const STATUS_REVIEWED: &str = "reviewed";
const STATUS_MANUAL_FIXED: &str = "manual_fixed";
const PRESET_MILFIYU_STANDARD: &str = "milfiyu_standard";
const PRESET_GENERIC_LOCALIZATION: &str = "generic_localization";
const PRESET_GAME_UI: &str = "game_ui";
const PRESET_VISUAL_NOVEL_DIALOGUE: &str = "visual_novel_dialogue";
const PRESET_REVIEW_SHEET: &str = "review_sheet";
const PRESET_CAT_REVIEW: &str = "cat_review";
const PRESET_TMS_GENERIC: &str = "tms_generic";
const PRESET_XLIFF_LIKE: &str = "xliff_like";
const PRESET_PO_GETTEXT_LIKE: &str = "po_gettext_like";
const BASE_PRESET_STANDARD: &str = "standard";
const BASE_PRESET_EXTERNAL_TOOL_METADATA: &str = "external_tool_metadata";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExportPreviewRequest {
    pub(crate) project_path: String,
    pub(crate) format: String,
    pub(crate) readiness: String,
    pub(crate) external_tool_mode: bool,
    pub(crate) include_source_path: bool,
    pub(crate) tabular_preset: Option<String>,
    pub(crate) column_name_overrides: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExportWriteRequest {
    pub(crate) project_path: String,
    pub(crate) format: String,
    pub(crate) readiness: String,
    pub(crate) external_tool_mode: bool,
    pub(crate) include_source_path: bool,
    pub(crate) tabular_preset: Option<String>,
    pub(crate) column_name_overrides: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExportPresetListRequest {
    pub(crate) project_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExportPresetSaveRequest {
    pub(crate) project_path: String,
    pub(crate) preset_id: Option<String>,
    pub(crate) display_name: String,
    pub(crate) base_preset: String,
    pub(crate) column_name_overrides: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExportPresetDeleteRequest {
    pub(crate) project_path: String,
    pub(crate) preset_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportPreviewResponse {
    pub(crate) project: ExportProject,
    pub(crate) format: String,
    pub(crate) readiness: String,
    pub(crate) external_tool_mode: bool,
    pub(crate) tabular_preset: Option<String>,
    pub(crate) total_segments: i64,
    pub(crate) exportable_count: i64,
    pub(crate) skipped_count: i64,
    pub(crate) skipped_by_status: BTreeMap<String, i64>,
    pub(crate) warnings: Vec<ExportWarning>,
    pub(crate) trace: ExportPreviewTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportWriteResponse {
    pub(crate) project: ExportProject,
    pub(crate) format: String,
    pub(crate) readiness: String,
    pub(crate) external_tool_mode: bool,
    pub(crate) tabular_preset: Option<String>,
    pub(crate) total_segments: i64,
    pub(crate) exportable_count: i64,
    pub(crate) skipped_count: i64,
    pub(crate) skipped_by_status: BTreeMap<String, i64>,
    pub(crate) warnings: Vec<ExportWarning>,
    pub(crate) output_path: String,
    pub(crate) file_name: String,
    pub(crate) bytes_written: i64,
    pub(crate) exported_at: String,
    pub(crate) trace: ExportWriteTrace,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CustomExportPreset {
    pub(crate) preset_id: String,
    pub(crate) display_name: String,
    pub(crate) base_preset: String,
    pub(crate) format_family: String,
    pub(crate) column_name_overrides: BTreeMap<String, String>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportPresetListResponse {
    pub(crate) presets: Vec<CustomExportPreset>,
    pub(crate) trace: ExportPresetTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportPresetSaveResponse {
    pub(crate) preset: CustomExportPreset,
    pub(crate) trace: ExportPresetTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportPresetDeleteResponse {
    pub(crate) deleted_preset_id: String,
    pub(crate) trace: ExportPresetTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportProject {
    pub(crate) project_id: String,
    pub(crate) display_name: String,
    pub(crate) source_language: String,
    pub(crate) target_language: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct ExportWarning {
    pub(crate) code: String,
    pub(crate) severity: String,
    pub(crate) message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportPreviewTrace {
    pub(crate) will_write_file: bool,
    pub(crate) persisted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportWriteTrace {
    pub(crate) wrote_file: bool,
    pub(crate) output_directory: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportPresetTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

struct ExportData {
    project: ExportProject,
    format: String,
    readiness: String,
    external_tool_mode: bool,
    tabular_preset: Option<String>,
    total_segments: i64,
    exportable_count: i64,
    skipped_count: i64,
    skipped_by_status: BTreeMap<String, i64>,
    warnings: Vec<ExportWarning>,
    rows: Vec<ExportCsvRow>,
    glossary_rows: Vec<ExportGlossaryRow>,
    project_path: PathBuf,
    column_name_overrides: BTreeMap<String, String>,
}

struct ExportCsvRow {
    include_source_path: bool,
    display_order: i64,
    import_order: i64,
    segment_id: String,
    stable_key: String,
    source_text: String,
    translated_text: String,
    translation_status: String,
    segment_type: String,
    speaker_id: Option<String>,
    speaker_display_name: Option<String>,
    listener_id: Option<String>,
    listener_display_name: Option<String>,
    mapping_status: String,
    source_ref_json: String,
    updated_at: String,
}

struct ExportGlossaryRow {
    source_term: String,
    target_term: String,
    category: Option<String>,
    note: Option<String>,
}

#[derive(Debug, Clone, Copy)]
struct TabularColumnSpec {
    key: &'static str,
    header: &'static str,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportProjectMetaFile {
    project_id: Option<String>,
    display_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
    created_at: Option<String>,
    updated_at: Option<String>,
}

pub(crate) fn preview_export(
    request: ExportPreviewRequest,
) -> Result<ExportPreviewResponse, ApiError> {
    let data = load_export_data(
        request.project_path,
        request.format,
        request.readiness,
        request.external_tool_mode,
        request.include_source_path,
        request.tabular_preset,
        request.column_name_overrides,
        false,
    )?;

    Ok(ExportPreviewResponse {
        project: data.project,
        format: data.format,
        readiness: data.readiness,
        external_tool_mode: data.external_tool_mode,
        tabular_preset: data.tabular_preset,
        total_segments: data.total_segments,
        exportable_count: data.exportable_count,
        skipped_count: data.skipped_count,
        skipped_by_status: data.skipped_by_status,
        warnings: data.warnings,
        trace: ExportPreviewTrace {
            will_write_file: false,
            persisted: false,
        },
    })
}

pub(crate) fn write_export(request: ExportWriteRequest) -> Result<ExportWriteResponse, ApiError> {
    let data = load_export_data(
        request.project_path,
        request.format,
        request.readiness,
        request.external_tool_mode,
        request.include_source_path,
        request.tabular_preset,
        request.column_name_overrides,
        true,
    )?;

    if data.exportable_count == 0 {
        return Err(ApiError::bad_request(
            "validation_error",
            "no rows are exportable under the selected readiness policy",
        ));
    }

    let export_bytes = export_bytes(
        &data.format,
        data.external_tool_mode,
        data.tabular_preset.as_deref(),
        &data.column_name_overrides,
        data.project.source_language.as_str(),
        data.project.target_language.as_str(),
        &data.rows,
        &data.glossary_rows,
    )?;
    let exported_at_seconds = current_unix_seconds();
    let exported_at = format!("unix:{exported_at_seconds}");
    let filename_stamp = timestamp_for_filename(exported_at_seconds);
    let exports_dir = data.project_path.join("exports");
    let (output_path, file_name) =
        create_export_file(&exports_dir, &filename_stamp, &data.format, &export_bytes)?;

    Ok(ExportWriteResponse {
        project: data.project,
        format: data.format,
        readiness: data.readiness,
        external_tool_mode: data.external_tool_mode,
        tabular_preset: data.tabular_preset,
        total_segments: data.total_segments,
        exportable_count: data.exportable_count,
        skipped_count: data.skipped_count,
        skipped_by_status: data.skipped_by_status,
        warnings: data.warnings,
        output_path: output_path.display().to_string(),
        file_name,
        bytes_written: export_bytes.len() as i64,
        exported_at,
        trace: ExportWriteTrace {
            wrote_file: true,
            output_directory: "exports".to_string(),
        },
    })
}

pub(crate) fn list_export_presets(
    request: ExportPresetListRequest,
) -> Result<ExportPresetListResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let meta = read_project_meta_json(&project_path)?;

    Ok(ExportPresetListResponse {
        presets: custom_export_presets_from_meta(&meta)?,
        trace: ExportPresetTrace {
            provider_called: false,
            persisted: false,
        },
    })
}

pub(crate) fn save_export_preset(
    request: ExportPresetSaveRequest,
) -> Result<ExportPresetSaveResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let _reservation = crate::storage::reserve_project_write(&project_path)?;
    let mut meta = read_project_meta_json(&project_path)?;
    let mut presets = custom_export_presets_from_meta(&meta)?;
    let display_name = validate_export_preset_display_name(request.display_name)?;
    let base_preset = validate_custom_export_preset_base(request.base_preset)?;
    let column_name_overrides =
        validate_custom_export_preset_overrides(&base_preset, request.column_name_overrides)?;
    let preset_id = request
        .preset_id
        .map(validate_export_preset_id)
        .transpose()?;
    let now = format!("unix:{}", current_unix_seconds());

    if let Some(preset_id) = preset_id {
        let index = presets
            .iter()
            .position(|preset| preset.preset_id == preset_id)
            .ok_or_else(|| {
                ApiError::not_found("export_preset_not_found", "export preset was not found")
            })?;
        if presets.iter().enumerate().any(|(candidate_index, preset)| {
            candidate_index != index && preset.display_name == display_name
        }) {
            return Err(ApiError::conflict(
                "duplicate_export_preset",
                "export preset displayName already exists",
            ));
        }

        let created_at = presets[index].created_at.clone();
        presets[index] = CustomExportPreset {
            preset_id,
            display_name,
            base_preset,
            format_family: "csv_tsv".to_string(),
            column_name_overrides,
            created_at,
            updated_at: now,
        };
        let preset = presets[index].clone();
        write_custom_export_presets_to_meta(&project_path, &mut meta, &presets)?;

        return Ok(ExportPresetSaveResponse {
            preset,
            trace: ExportPresetTrace {
                provider_called: false,
                persisted: true,
            },
        });
    }

    if presets
        .iter()
        .any(|preset| preset.display_name == display_name)
    {
        return Err(ApiError::conflict(
            "duplicate_export_preset",
            "export preset displayName already exists",
        ));
    }

    let preset_id = next_export_preset_id(&presets);
    let preset = CustomExportPreset {
        preset_id,
        display_name,
        base_preset,
        format_family: "csv_tsv".to_string(),
        column_name_overrides,
        created_at: now.clone(),
        updated_at: now,
    };
    presets.push(preset.clone());
    write_custom_export_presets_to_meta(&project_path, &mut meta, &presets)?;

    Ok(ExportPresetSaveResponse {
        preset,
        trace: ExportPresetTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

pub(crate) fn delete_export_preset(
    request: ExportPresetDeleteRequest,
) -> Result<ExportPresetDeleteResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let _reservation = crate::storage::reserve_project_write(&project_path)?;
    let mut meta = read_project_meta_json(&project_path)?;
    let mut presets = custom_export_presets_from_meta(&meta)?;
    let preset_id = validate_export_preset_id(request.preset_id)?;
    let before_len = presets.len();
    presets.retain(|preset| preset.preset_id != preset_id);

    if presets.len() == before_len {
        return Err(ApiError::not_found(
            "export_preset_not_found",
            "export preset was not found",
        ));
    }

    write_custom_export_presets_to_meta(&project_path, &mut meta, &presets)?;

    Ok(ExportPresetDeleteResponse {
        deleted_preset_id: preset_id,
        trace: ExportPresetTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

fn load_export_data(
    project_path: String,
    format: String,
    readiness: String,
    external_tool_mode: bool,
    include_source_path: bool,
    tabular_preset: Option<String>,
    column_name_overrides: BTreeMap<String, String>,
    allow_missing_exports_dir: bool,
) -> Result<ExportData, ApiError> {
    validate_export_format(&format)?;
    validate_export_readiness(&readiness)?;
    validate_export_readiness_for_format(&format, &readiness)?;
    validate_export_mode(
        &format,
        external_tool_mode,
        tabular_preset.as_deref(),
        !column_name_overrides.is_empty(),
    )?;
    let tabular_preset = validate_tabular_preset(tabular_preset)?;
    if include_source_path
        && (!is_tabular_export_format(&format) || external_tool_mode || tabular_preset.is_some())
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "includeSourcePath requires standard CSV or TSV export",
        ));
    }
    let column_name_overrides = validate_column_name_overrides(
        &format,
        external_tool_mode,
        tabular_preset.as_deref(),
        column_name_overrides,
    )?;

    let project = if allow_missing_exports_dir {
        open_project_for_export_write(project_path)?
    } else {
        open_project(OpenProjectRequest { project_path })?
    };
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;

    if format == FORMAT_TBX {
        return load_tbx_export_data(
            project,
            project_path,
            connection,
            format,
            readiness,
            external_tool_mode,
            tabular_preset,
            column_name_overrides,
        );
    }

    let mut statement = connection
        .prepare(
            "SELECT
                s.id,
                s.stable_key,
                s.display_order,
                s.import_order,
                COALESCE(s.corrected_source_text, s.source_text),
                s.translated_text,
                s.translation_status,
                s.segment_type,
                s.speaker_id,
                speaker.display_name,
                s.listener_id,
                listener.display_name,
                s.mapping_status,
                s.source_ref_json,
                s.updated_at
             FROM segments s
             LEFT JOIN characters speaker
                ON speaker.project_id = s.project_id AND speaker.id = s.speaker_id
             LEFT JOIN characters listener
                ON listener.project_id = s.project_id AND listener.id = s.listener_id
             WHERE s.project_id = ?1
             ORDER BY s.display_order ASC, s.import_order ASC, s.rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query export rows"))?;
    let mut rows = statement
        .query(params![&project.project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query export rows"))?;

    let mut total_segments = 0_i64;
    let mut exportable_count = 0_i64;
    let mut skipped_by_status = BTreeMap::new();
    let mut machine_translated_exportable_count = 0_i64;
    let mut export_rows = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read export rows"))?
    {
        total_segments += 1;
        let csv_row = ExportCsvRow {
            include_source_path,
            segment_id: row.get(0).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            stable_key: row.get(1).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            display_order: row.get(2).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            import_order: row.get(3).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            source_text: row.get(4).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            translated_text: row
                .get::<_, Option<String>>(5)
                .map_err(|_| {
                    ApiError::bad_request("invalid_project_db", "failed to read export row")
                })?
                .unwrap_or_default(),
            translation_status: row.get(6).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            segment_type: row.get(7).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            speaker_id: row.get(8).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            speaker_display_name: row.get(9).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            listener_id: row.get(10).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            listener_display_name: row.get(11).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            mapping_status: row.get(12).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            source_ref_json: row.get(13).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
            updated_at: row.get(14).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read export row")
            })?,
        };

        if is_exportable_status(&csv_row.translation_status, &readiness) {
            exportable_count += 1;
            if csv_row.translation_status == STATUS_MACHINE_TRANSLATED {
                machine_translated_exportable_count += 1;
            }
            export_rows.push(csv_row);
        } else {
            *skipped_by_status
                .entry(csv_row.translation_status)
                .or_insert(0) += 1;
        }
    }

    let skipped_count = total_segments - exportable_count;
    let mut warnings = Vec::new();
    if skipped_count > 0 {
        warnings.push(ExportWarning {
            code: "rows_skipped_by_status".to_string(),
            severity: "info".to_string(),
            message: "Some rows are not exportable under the selected readiness policy".to_string(),
        });
    }
    if include_source_path {
        warnings.push(ExportWarning {
            code: "source_path_included".to_string(),
            severity: "warning".to_string(),
            message: "Audit export includes local source paths. Keep this file private."
                .to_string(),
        });
    }
    if machine_translated_exportable_count > 0 {
        warnings.push(ExportWarning {
            code: "machine_translated_included".to_string(),
            severity: "warning".to_string(),
            message:
                "machine_translated rows are included because readiness is reviewed_and_machine"
                    .to_string(),
        });
    }
    if exportable_count == 0 {
        warnings.push(ExportWarning {
            code: "no_exportable_rows".to_string(),
            severity: "warning".to_string(),
            message: "No rows are exportable under the selected readiness policy".to_string(),
        });
    }

    Ok(ExportData {
        project: ExportProject {
            project_id: project.project_id,
            display_name: project.display_name,
            source_language: project.source_language,
            target_language: project.target_language,
        },
        format,
        readiness,
        external_tool_mode,
        tabular_preset,
        total_segments,
        exportable_count,
        skipped_count,
        skipped_by_status,
        warnings,
        rows: export_rows,
        glossary_rows: Vec::new(),
        project_path,
        column_name_overrides,
    })
}

fn load_tbx_export_data(
    project: ProjectRecord,
    project_path: PathBuf,
    connection: Connection,
    format: String,
    readiness: String,
    external_tool_mode: bool,
    tabular_preset: Option<String>,
    column_name_overrides: BTreeMap<String, String>,
) -> Result<ExportData, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                source_term,
                target_term,
                category,
                note,
                status
             FROM glossary_terms
             WHERE project_id = ?1
             ORDER BY source_term ASC, rowid ASC",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to query glossary terms")
        })?;
    let mut rows = statement.query(params![&project.project_id]).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query glossary terms")
    })?;
    let mut total_segments = 0_i64;
    let mut exportable_count = 0_i64;
    let mut skipped_by_status = BTreeMap::new();
    let mut glossary_rows = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read glossary terms"))?
    {
        total_segments += 1;
        let source_term: String = row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary term")
        })?;
        let target_term = row
            .get::<_, Option<String>>(1)
            .map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read glossary term")
            })?
            .unwrap_or_default();
        let category: Option<String> = row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary term")
        })?;
        let note: Option<String> = row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary term")
        })?;
        let status: String = row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary term")
        })?;

        if is_exportable_glossary_status(&status, &readiness) {
            exportable_count += 1;
            glossary_rows.push(ExportGlossaryRow {
                source_term,
                target_term,
                category,
                note,
            });
        } else {
            *skipped_by_status.entry(status).or_insert(0) += 1;
        }
    }

    let skipped_count = total_segments - exportable_count;
    let mut warnings = Vec::new();
    if skipped_count > 0 {
        warnings.push(ExportWarning {
            code: "terms_skipped_by_status".to_string(),
            severity: "info".to_string(),
            message: "Some glossary terms are not exportable under the selected readiness policy"
                .to_string(),
        });
    }
    if exportable_count == 0 {
        warnings.push(ExportWarning {
            code: "no_exportable_terms".to_string(),
            severity: "warning".to_string(),
            message: "No glossary terms are exportable under the selected readiness policy"
                .to_string(),
        });
    }

    Ok(ExportData {
        project: ExportProject {
            project_id: project.project_id,
            display_name: project.display_name,
            source_language: project.source_language,
            target_language: project.target_language,
        },
        format,
        readiness,
        external_tool_mode,
        tabular_preset,
        total_segments,
        exportable_count,
        skipped_count,
        skipped_by_status,
        warnings,
        rows: Vec::new(),
        glossary_rows,
        project_path,
        column_name_overrides,
    })
}

fn open_project_for_export_write(project_path: String) -> Result<ProjectRecord, ApiError> {
    match open_project(OpenProjectRequest {
        project_path: project_path.clone(),
    }) {
        Ok(project) => Ok(project),
        Err(error)
            if error.code == "invalid_project_structure"
                && error.message == "exports/ is required" =>
        {
            open_project_allow_missing_exports_dir(project_path)
        }
        Err(error) => Err(error),
    }
}

fn open_project_allow_missing_exports_dir(project_path: String) -> Result<ProjectRecord, ApiError> {
    let validated_path = validated_project_path(&project_path)?;
    let meta_path = validated_path.join("project.meta.json");

    if !meta_path.exists() {
        return Err(ApiError::not_found(
            "project_not_found",
            "project.meta.json does not exist",
        ));
    }

    for subdir in REQUIRED_PROJECT_DIRS {
        if subdir == "exports" {
            continue;
        }

        if !validated_path.join(subdir).is_dir() {
            return Err(ApiError::bad_request(
                "invalid_project_structure",
                &format!("{subdir}/ is required"),
            ));
        }
    }

    let meta_bytes = crate::projects::read_project_meta(&meta_path)?;
    let meta: ExportProjectMetaFile = serde_json::from_slice(&meta_bytes).map_err(|_| {
        ApiError::bad_request(
            "invalid_project_meta",
            "project.meta.json must be valid JSON",
        )
    })?;

    validate_project_db(&validated_path.join("project.db"))?;

    Ok(ProjectRecord {
        project_id: required_project_meta_field(meta.project_id, "projectId")?,
        display_name: required_project_meta_field(meta.display_name, "displayName")?,
        project_path,
        source_language: required_project_meta_field(meta.source_language, "sourceLanguage")?,
        target_language: required_project_meta_field(meta.target_language, "targetLanguage")?,
        created_at: required_project_meta_field(meta.created_at, "createdAt")?,
        updated_at: required_project_meta_field(meta.updated_at, "updatedAt")?,
    })
}

fn required_project_meta_field(
    value: Option<String>,
    name: &'static str,
) -> Result<String, ApiError> {
    value
        .filter(|field| !field.trim().is_empty())
        .ok_or_else(|| {
            ApiError::bad_request(
                "invalid_project_meta",
                &format!("project.meta.json is missing {name}"),
            )
        })
}

pub(crate) fn default_export_format(format: Option<String>) -> String {
    format.unwrap_or_else(|| FORMAT_CSV.to_string())
}

pub(crate) fn default_export_readiness(readiness: Option<String>) -> String {
    readiness.unwrap_or_else(|| READINESS_REVIEWED_ONLY.to_string())
}

pub(crate) fn default_tabular_preset(tabular_preset: Option<String>) -> Option<String> {
    tabular_preset.and_then(|preset| {
        let trimmed = preset.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

fn validate_export_format(format: &str) -> Result<(), ApiError> {
    if format == FORMAT_CSV
        || format == FORMAT_TSV
        || format == FORMAT_MARKDOWN
        || format == FORMAT_PO
        || format == FORMAT_XLIFF12
        || format == FORMAT_XLIFF20
        || format == FORMAT_TBX
        || format == FORMAT_TMX
    {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "format must be csv, tsv, markdown, po, xliff12, xliff20, tbx, or tmx",
        ))
    }
}

fn is_tabular_export_format(format: &str) -> bool {
    format == FORMAT_CSV || format == FORMAT_TSV
}

fn validate_export_mode(
    format: &str,
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
    has_column_name_overrides: bool,
) -> Result<(), ApiError> {
    if external_tool_mode && !is_tabular_export_format(format) {
        Err(ApiError::bad_request(
            "validation_error",
            "externalToolMode is supported only for csv or tsv export",
        ))
    } else if tabular_preset.is_some() && !is_tabular_export_format(format) {
        Err(ApiError::bad_request(
            "validation_error",
            "tabularPreset is supported only for csv or tsv export",
        ))
    } else if has_column_name_overrides && !is_tabular_export_format(format) {
        Err(ApiError::bad_request(
            "validation_error",
            "columnNameOverrides is supported only for csv or tsv export",
        ))
    } else if external_tool_mode && tabular_preset.is_some() {
        Err(ApiError::bad_request(
            "validation_error",
            "externalToolMode and tabularPreset cannot be combined",
        ))
    } else {
        Ok(())
    }
}

fn validate_column_name_overrides(
    format: &str,
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
    overrides: BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, ApiError> {
    if overrides.is_empty() {
        return Ok(BTreeMap::new());
    }

    if !is_tabular_export_format(format) {
        return Err(ApiError::bad_request(
            "validation_error",
            "columnNameOverrides is supported only for csv or tsv export",
        ));
    }

    let columns = tabular_columns(external_tool_mode, tabular_preset);
    let allowed_keys = columns.iter().map(|column| column.key).collect::<Vec<_>>();
    let mut normalized = BTreeMap::new();

    for (key, value) in overrides {
        if !allowed_keys.contains(&key.as_str()) {
            return Err(ApiError::bad_request(
                "validation_error",
                "columnNameOverrides contains an unsupported column key",
            ));
        }

        let trimmed = value.trim();
        if trimmed.is_empty() {
            continue;
        }

        if trimmed.chars().any(char::is_control) {
            return Err(ApiError::bad_request(
                "validation_error",
                "columnNameOverrides values must not contain control characters",
            ));
        }

        normalized.insert(key, trimmed.to_string());
    }

    let mut seen_headers = BTreeMap::new();
    for column in columns {
        let header = normalized
            .get(column.key)
            .map(String::as_str)
            .unwrap_or(column.header);
        if seen_headers
            .insert(header.to_string(), column.key)
            .is_some()
        {
            return Err(ApiError::bad_request(
                "validation_error",
                "columnNameOverrides cannot create duplicate column headers",
            ));
        }
    }

    Ok(normalized)
}

fn validate_custom_export_preset_overrides(
    base_preset: &str,
    overrides: BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, ApiError> {
    let (external_tool_mode, tabular_preset) = export_mode_for_base_preset(base_preset);
    let normalized =
        validate_column_name_overrides(FORMAT_CSV, external_tool_mode, tabular_preset, overrides)?;

    if normalized.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "columnNameOverrides must include at least one custom column name",
        ));
    }

    Ok(normalized)
}

fn validate_custom_export_preset_base(base_preset: String) -> Result<String, ApiError> {
    let base_preset = base_preset.trim().to_string();

    if matches!(
        base_preset.as_str(),
        BASE_PRESET_STANDARD | BASE_PRESET_EXTERNAL_TOOL_METADATA
    ) {
        return Ok(base_preset);
    }

    validate_tabular_preset(Some(base_preset.clone()))?;
    Ok(base_preset)
}

fn export_mode_for_base_preset(base_preset: &str) -> (bool, Option<&str>) {
    match base_preset {
        BASE_PRESET_STANDARD => (false, None),
        BASE_PRESET_EXTERNAL_TOOL_METADATA => (true, None),
        preset => (false, Some(preset)),
    }
}

fn validate_export_preset_display_name(display_name: String) -> Result<String, ApiError> {
    let display_name = display_name.trim().to_string();

    if display_name.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "displayName is required",
        ));
    }

    if display_name.chars().count() > 80 {
        return Err(ApiError::bad_request(
            "validation_error",
            "displayName must be 80 characters or fewer",
        ));
    }

    if display_name.chars().any(char::is_control) {
        return Err(ApiError::bad_request(
            "validation_error",
            "displayName must not contain control characters",
        ));
    }

    Ok(display_name)
}

fn validate_export_preset_id(preset_id: String) -> Result<String, ApiError> {
    let preset_id = preset_id.trim().to_string();

    if preset_id.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "presetId is required",
        ));
    }

    if !preset_id.starts_with("export_preset_")
        || !preset_id.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '_' || character == '-'
        })
    {
        return Err(ApiError::bad_request(
            "validation_error",
            "presetId is invalid",
        ));
    }

    Ok(preset_id)
}

fn next_export_preset_id(existing: &[CustomExportPreset]) -> String {
    let base = format!("export_preset_{}", current_unix_millis());

    if existing.iter().all(|preset| preset.preset_id != base) {
        return base;
    }

    for suffix in 1.. {
        let candidate = format!("{base}_{suffix}");
        if existing.iter().all(|preset| preset.preset_id != candidate) {
            return candidate;
        }
    }

    unreachable!("suffix loop should return");
}

fn read_project_meta_json(project_path: &Path) -> Result<serde_json::Value, ApiError> {
    let meta_path = project_path.join("project.meta.json");
    let meta_bytes = crate::projects::read_project_meta(&meta_path)?;

    serde_json::from_slice(&meta_bytes).map_err(|_| {
        ApiError::bad_request(
            "invalid_project_meta",
            "project.meta.json must be valid JSON",
        )
    })
}

fn custom_export_presets_from_meta(
    meta: &serde_json::Value,
) -> Result<Vec<CustomExportPreset>, ApiError> {
    let Some(export_presets) = meta.get("exportPresets") else {
        return Ok(Vec::new());
    };
    let Some(custom_tabular_presets) = export_presets.get("customTabularPresets") else {
        return Ok(Vec::new());
    };

    serde_json::from_value(custom_tabular_presets.clone()).map_err(|_| {
        ApiError::bad_request(
            "invalid_project_meta",
            "project.meta.json exportPresets.customTabularPresets must be valid",
        )
    })
}

fn write_custom_export_presets_to_meta(
    project_path: &Path,
    meta: &mut serde_json::Value,
    presets: &[CustomExportPreset],
) -> Result<(), ApiError> {
    let root = meta.as_object_mut().ok_or_else(|| {
        ApiError::bad_request(
            "invalid_project_meta",
            "project.meta.json must be a JSON object",
        )
    })?;

    let export_presets = root
        .entry("exportPresets".to_string())
        .or_insert_with(|| serde_json::json!({}));
    if !export_presets.is_object() {
        *export_presets = serde_json::json!({});
    }
    let export_presets_object = export_presets.as_object_mut().ok_or_else(|| {
        ApiError::bad_request(
            "invalid_project_meta",
            "project.meta.json exportPresets must be a JSON object",
        )
    })?;
    export_presets_object.insert(
        "customTabularPresets".to_string(),
        serde_json::to_value(presets)
            .map_err(|_| ApiError::internal("failed to serialize custom export presets"))?,
    );

    let body = crate::projects::serialize_project_meta(meta)?;
    crate::projects::write_project_meta(&project_path.join("project.meta.json"), &body)
}

fn validate_tabular_preset(tabular_preset: Option<String>) -> Result<Option<String>, ApiError> {
    if let Some(preset) = tabular_preset {
        if matches!(
            preset.as_str(),
            PRESET_MILFIYU_STANDARD
                | PRESET_GENERIC_LOCALIZATION
                | PRESET_GAME_UI
                | PRESET_VISUAL_NOVEL_DIALOGUE
                | PRESET_REVIEW_SHEET
                | PRESET_CAT_REVIEW
                | PRESET_TMS_GENERIC
                | PRESET_XLIFF_LIKE
                | PRESET_PO_GETTEXT_LIKE
        ) {
            Ok(Some(preset))
        } else {
            Err(ApiError::bad_request(
                "validation_error",
                "tabularPreset is not supported",
            ))
        }
    } else {
        Ok(None)
    }
}

fn validate_export_readiness(readiness: &str) -> Result<(), ApiError> {
    if matches!(
        readiness,
        READINESS_REVIEWED_ONLY | READINESS_REVIEWED_AND_MACHINE
    ) {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "readiness must be reviewed_only or reviewed_and_machine",
        ))
    }
}

fn validate_export_readiness_for_format(format: &str, readiness: &str) -> Result<(), ApiError> {
    if format == FORMAT_TMX && readiness == READINESS_REVIEWED_AND_MACHINE {
        Err(ApiError::bad_request(
            "validation_error",
            "TMX export supports reviewed_only only to avoid polluting translation memory",
        ))
    } else {
        Ok(())
    }
}

fn is_exportable_status(status: &str, readiness: &str) -> bool {
    matches!(status, STATUS_REVIEWED | STATUS_MANUAL_FIXED)
        || (readiness == READINESS_REVIEWED_AND_MACHINE && status == STATUS_MACHINE_TRANSLATED)
}

fn is_exportable_glossary_status(status: &str, readiness: &str) -> bool {
    matches!(status, "confirmed" | "manual_fixed")
        || (readiness == READINESS_REVIEWED_AND_MACHINE && status == "needs_review")
}

fn export_bytes(
    format: &str,
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
    column_name_overrides: &BTreeMap<String, String>,
    source_language: &str,
    target_language: &str,
    rows: &[ExportCsvRow],
    glossary_rows: &[ExportGlossaryRow],
) -> Result<Vec<u8>, ApiError> {
    match format {
        FORMAT_CSV => Ok(csv_bytes(
            rows,
            external_tool_mode,
            tabular_preset,
            column_name_overrides,
            target_language,
        )),
        FORMAT_TSV => Ok(tsv_bytes(
            rows,
            external_tool_mode,
            tabular_preset,
            column_name_overrides,
            target_language,
        )),
        FORMAT_MARKDOWN => Ok(markdown_bytes(rows)),
        FORMAT_PO => Ok(po_bytes(rows)),
        FORMAT_XLIFF12 => Ok(xliff12_bytes(source_language, target_language, rows)),
        FORMAT_XLIFF20 => Ok(xliff20_bytes(source_language, target_language, rows)),
        FORMAT_TBX => Ok(tbx_bytes(source_language, target_language, glossary_rows)),
        FORMAT_TMX => Ok(tmx_bytes(source_language, target_language, rows)),
        _ => Err(ApiError::bad_request(
            "validation_error",
            "format must be csv, tsv, markdown, po, xliff12, xliff20, tbx, or tmx",
        )),
    }
}

fn csv_bytes(
    rows: &[ExportCsvRow],
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
    column_name_overrides: &BTreeMap<String, String>,
    target_language: &str,
) -> Vec<u8> {
    let mut csv = "\u{feff}".to_string();
    let protect = spreadsheet_output(external_tool_mode, tabular_preset);
    let header = tabular_header(external_tool_mode, tabular_preset, column_name_overrides);
    append_delimited_record(
        &mut csv,
        protect,
        ',',
        &header.iter().map(String::as_str).collect::<Vec<_>>(),
    );

    for row in rows {
        let fields = tabular_fields(row, external_tool_mode, tabular_preset, target_language);
        append_delimited_record(
            &mut csv,
            protect,
            ',',
            &fields.iter().map(String::as_str).collect::<Vec<_>>(),
        );
    }

    csv.into_bytes()
}

fn tsv_bytes(
    rows: &[ExportCsvRow],
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
    column_name_overrides: &BTreeMap<String, String>,
    target_language: &str,
) -> Vec<u8> {
    let mut tsv = String::new();
    let protect = spreadsheet_output(external_tool_mode, tabular_preset);
    let header = tabular_header(external_tool_mode, tabular_preset, column_name_overrides);
    append_delimited_record(
        &mut tsv,
        protect,
        '\t',
        &header.iter().map(String::as_str).collect::<Vec<_>>(),
    );

    for row in rows {
        let fields = tabular_fields(row, external_tool_mode, tabular_preset, target_language);
        append_delimited_record(
            &mut tsv,
            protect,
            '\t',
            &fields.iter().map(String::as_str).collect::<Vec<_>>(),
        );
    }

    tsv.into_bytes()
}

fn tabular_header(
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
    column_name_overrides: &BTreeMap<String, String>,
) -> Vec<String> {
    tabular_columns(external_tool_mode, tabular_preset)
        .into_iter()
        .map(|column| {
            column_name_overrides
                .get(column.key)
                .cloned()
                .unwrap_or_else(|| column.header.to_string())
        })
        .collect()
}

fn tabular_columns(
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
) -> Vec<TabularColumnSpec> {
    match tabular_preset {
        Some(PRESET_MILFIYU_STANDARD) => vec![
            column("displayOrder", "displayOrder"),
            column("segmentId", "segmentId"),
            column("sourceText", "sourceText"),
            column("translatedText", "translatedText"),
            column("translationStatus", "translationStatus"),
            column("speaker", "speaker"),
            column("listener", "listener"),
            column("segmentType", "segmentType"),
            column("mappingStatus", "mappingStatus"),
        ],
        Some(PRESET_GENERIC_LOCALIZATION) => vec![
            column("externalId", "key"),
            column("sourceText", "source"),
            column("translatedText", "target"),
            column("translationStatus", "status"),
            column("context", "context"),
            column("note", "comment"),
            column("speaker", "speaker"),
        ],
        Some(PRESET_GAME_UI) => vec![
            column("externalId", "key"),
            column("sourceText", "ja"),
            column("translatedText", "en"),
            column("segmentType", "category"),
            column("maxLength", "maxLength"),
            column("note", "note"),
            column("translationStatus", "status"),
        ],
        Some(PRESET_VISUAL_NOVEL_DIALOGUE) => vec![
            column("externalId", "id"),
            column("scene", "scene"),
            column("speaker", "speaker"),
            column("listener", "listener"),
            column("sourceText", "ja"),
            column("translatedText", "en"),
            column("context", "context"),
            column("translationStatus", "status"),
        ],
        Some(PRESET_REVIEW_SHEET) => vec![
            column("rowNumber", "row"),
            column("externalId", "externalId"),
            column("sourceText", "sourceText"),
            column("translatedText", "translatedText"),
            column("translationStatus", "translationStatus"),
            column("issue", "issue"),
            column("reviewerNote", "reviewerNote"),
            column("speaker", "speaker"),
            column("context", "context"),
        ],
        Some(PRESET_CAT_REVIEW) => vec![
            column("rowNumber", "segmentNumber"),
            column("sourceText", "source"),
            column("translatedText", "target"),
            column("translationStatus", "status"),
            column("context", "context"),
            column("note", "note"),
            column("term", "term"),
            column("sourceFileName", "file"),
        ],
        Some(PRESET_TMS_GENERIC) => vec![
            column("externalId", "key"),
            column("sourceText", "source"),
            column("translatedText", "target"),
            column("targetLanguage", "locale"),
            column("context", "context"),
            column("note", "comment"),
            column("translationStatus", "status"),
            column("tags", "tags"),
        ],
        Some(PRESET_XLIFF_LIKE) => {
            vec![
                column("externalId", "transUnitId"),
                column("sourceText", "source"),
                column("translatedText", "target"),
                column("translationStatus", "state"),
                column("note", "note"),
                column("context", "context"),
                column("sourceFileName", "file"),
            ]
        }
        Some(PRESET_PO_GETTEXT_LIKE) => {
            vec![
                column("context", "msgctxt"),
                column("sourceText", "msgid"),
                column("translatedText", "msgstr"),
                column("flags", "flags"),
                column("note", "comment"),
                column("reference", "reference"),
            ]
        }
        _ if external_tool_mode => external_tool_header(),
        _ => standard_tabular_header(),
    }
}

fn column(key: &'static str, header: &'static str) -> TabularColumnSpec {
    TabularColumnSpec { key, header }
}

fn tabular_fields(
    row: &ExportCsvRow,
    external_tool_mode: bool,
    tabular_preset: Option<&str>,
    target_language: &str,
) -> Vec<String> {
    match tabular_preset {
        Some(PRESET_MILFIYU_STANDARD) => vec![
            row.display_order.to_string(),
            row.segment_id.clone(),
            row.source_text.clone(),
            row.translated_text.clone(),
            row.translation_status.clone(),
            export_speaker(row),
            export_listener(row),
            row.segment_type.clone(),
            row.mapping_status.clone(),
        ],
        Some(PRESET_GENERIC_LOCALIZATION) => vec![
            export_key(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            row.translation_status.clone(),
            export_context(row),
            export_note(row),
            export_speaker(row),
        ],
        Some(PRESET_GAME_UI) => vec![
            export_key(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            export_category(row),
            export_max_length(row),
            export_note_or_context(row),
            row.translation_status.clone(),
        ],
        Some(PRESET_VISUAL_NOVEL_DIALOGUE) => vec![
            export_key(row),
            export_scene(row),
            export_speaker(row),
            export_listener(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            export_context(row),
            row.translation_status.clone(),
        ],
        Some(PRESET_REVIEW_SHEET) => vec![
            export_row_number(row),
            export_external_id(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            row.translation_status.clone(),
            String::new(),
            String::new(),
            export_speaker(row),
            export_context(row),
        ],
        Some(PRESET_CAT_REVIEW) => vec![
            export_row_number(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            row.translation_status.clone(),
            export_context(row),
            export_note(row),
            String::new(),
            export_source_file_name(row),
        ],
        Some(PRESET_TMS_GENERIC) => vec![
            export_key(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            target_language.to_string(),
            export_context(row),
            export_note(row),
            row.translation_status.clone(),
            export_tags(row),
        ],
        Some(PRESET_XLIFF_LIKE) => vec![
            export_key(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            xliff_like_state(&row.translation_status).to_string(),
            export_note(row),
            export_context(row),
            export_source_file_name(row),
        ],
        Some(PRESET_PO_GETTEXT_LIKE) => vec![
            export_context(row),
            row.source_text.clone(),
            row.translated_text.clone(),
            export_flags(row),
            export_note_or_context(row),
            export_reference(row),
        ],
        _ if external_tool_mode => external_tool_fields(row),
        _ => standard_tabular_fields(row),
    }
}

fn standard_tabular_header() -> Vec<TabularColumnSpec> {
    vec![
        column("displayOrder", "displayOrder"),
        column("importOrder", "importOrder"),
        column("segmentId", "segmentId"),
        column("stableKey", "stableKey"),
        column("sourceText", "sourceText"),
        column("translatedText", "translatedText"),
        column("translationStatus", "translationStatus"),
        column("segmentType", "segmentType"),
        column("speakerId", "speakerId"),
        column("speakerDisplayName", "speakerDisplayName"),
        column("listenerId", "listenerId"),
        column("listenerDisplayName", "listenerDisplayName"),
        column("mappingStatus", "mappingStatus"),
        column("sourceRef", "sourceRef"),
        column("updatedAt", "updatedAt"),
    ]
}

fn source_basename(name: &str) -> &str {
    // Projects can be moved between operating systems.
    name.rsplit(['/', '\\']).next().unwrap_or_default()
}

fn standard_export_reference(
    raw: &str,
    stable_key: &str,
    segment_id: &str,
    include_source_path: bool,
) -> (String, String) {
    let metadata = serde_json::from_str::<serde_json::Value>(raw).unwrap_or_default();
    let mut reference = serde_json::Map::new();
    let mut key = stable_key.to_string();
    // Project sourceRef is private. Build the shareable subset explicitly so
    // new fields and legacy nested metadata cannot be exported by accident.
    if let Some(format @ ("txt" | "markdown" | "csv" | "tsv" | "po" | "xliff_1_2" | "xliff_2_0")) =
        metadata["format"].as_str()
    {
        reference.insert("format".into(), format.into());
    }
    if let Some(name) = metadata["fileName"]
        .as_str()
        .or_else(|| metadata["file_name"].as_str())
    {
        let basename = source_basename(name);
        reference.insert("fileName".into(), basename.into());
        // Earlier imports could also embed the entire supplied name in stableKey.
        if name != basename {
            key = key.replace(name, basename);
        }
    }
    for field in [
        "lineNumber",
        "startLine",
        "endLine",
        "originalOrder",
        "rowNumber",
        "entryIndex",
        "segmentIndex",
    ] {
        if let Some(number) = metadata[field].as_u64() {
            reference.insert(field.into(), number.into());
        }
    }
    for field in ["externalId", "transUnitId", "unitId", "fileId"] {
        if let Some(id) = metadata[field].as_str().filter(|id| {
            !id.is_empty() && !id.contains(['/', '\\']) && !id.chars().any(char::is_control)
        }) {
            reference.insert(field.into(), id.into());
        }
    }
    if let Some(hash) = metadata["sourceTextHash"]
        .as_str()
        .filter(|s| s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        reference.insert("sourceTextHash".into(), hash.into());
    }
    if include_source_path {
        if let Some(path) = metadata["filePath"]
            .as_str()
            .or_else(|| metadata["file_path"].as_str())
            .filter(|path| !path.is_empty())
        {
            reference.insert("filePath".into(), path.into());
        }
    }
    // Old or malformed source references may not identify the original path
    // embedded in the key. Keep a stable project-local locator in that case.
    if key.contains(['/', '\\']) {
        key = format!("segment:{segment_id}");
    }
    (key, serde_json::Value::Object(reference).to_string())
}

#[test]
fn legacy_reference_cannot_restore_paths_through_other_fields() {
    let raw = r#"{"file_name":"/private/book.xlf","file_path":"/private/book.xlf","fileId":"D:\\private\\id","original":"/private/original","extra":{"filePath":"/private/copy"},"transUnitId":"menu.title","lineNumber":"/private/line"}"#;
    let (key, reference) =
        standard_export_reference(raw, "xliff12:/private/book.xlf:unit:3", "seg", false);
    assert_eq!(key, "xliff12:book.xlf:unit:3");
    let value: serde_json::Value = serde_json::from_str(&reference).unwrap();
    assert_eq!(
        value,
        serde_json::json!({"fileName":"book.xlf","transUnitId":"menu.title"})
    );
    let (key, reference) =
        standard_export_reference("invalid", "txt:/private/book.txt", "seg", false);
    assert_eq!(key, "segment:seg");
    assert_eq!(reference, "{}");
}

fn standard_tabular_fields(row: &ExportCsvRow) -> Vec<String> {
    let (stable_key, reference) = standard_export_reference(
        &row.source_ref_json,
        &row.stable_key,
        &row.segment_id,
        row.include_source_path,
    );
    vec![
        row.display_order.to_string(),
        row.import_order.to_string(),
        row.segment_id.clone(),
        stable_key,
        row.source_text.clone(),
        row.translated_text.clone(),
        row.translation_status.clone(),
        row.segment_type.clone(),
        row.speaker_id.clone().unwrap_or_default(),
        row.speaker_display_name.clone().unwrap_or_default(),
        row.listener_id.clone().unwrap_or_default(),
        row.listener_display_name.clone().unwrap_or_default(),
        row.mapping_status.clone(),
        reference,
        row.updated_at.clone(),
    ]
}

fn external_tool_header() -> Vec<TabularColumnSpec> {
    vec![
        column("externalId", "externalId"),
        column("rowNumber", "rowNumber"),
        column("sourceFormat", "sourceFormat"),
        column("sourceFileName", "sourceFileName"),
        column("mappedColumns", "mappedColumns"),
        column("sourceText", "sourceText"),
        column("translatedText", "translatedText"),
        column("translationStatus", "translationStatus"),
        column("speaker", "speaker"),
        column("listener", "listener"),
        column("context", "context"),
        column("segmentType", "segmentType"),
        column("note", "note"),
        column("maxLength", "maxLength"),
        column("tags", "tags"),
    ]
}

fn external_tool_fields(row: &ExportCsvRow) -> Vec<String> {
    let source_ref = source_ref_value(row);
    vec![
        source_ref_string(source_ref.as_ref(), "externalId").unwrap_or_default(),
        source_ref_number_string(source_ref.as_ref(), "rowNumber"),
        source_ref_string(source_ref.as_ref(), "format").unwrap_or_default(),
        export_source_file_name(row),
        source_ref_json_string(source_ref.as_ref(), "mappedColumns").unwrap_or_default(),
        row.source_text.clone(),
        row.translated_text.clone(),
        row.translation_status.clone(),
        source_ref_string(source_ref.as_ref(), "speakerLabel")
            .or_else(|| row.speaker_display_name.clone())
            .unwrap_or_default(),
        source_ref_string(source_ref.as_ref(), "listenerLabel")
            .or_else(|| row.listener_display_name.clone())
            .unwrap_or_default(),
        source_ref_string(source_ref.as_ref(), "contextNote").unwrap_or_default(),
        row.segment_type.clone(),
        source_ref_string(source_ref.as_ref(), "note").unwrap_or_default(),
        source_ref_number_string(source_ref.as_ref(), "maxLength"),
        source_ref_string(source_ref.as_ref(), "tags")
            .or_else(|| source_ref_json_string(source_ref.as_ref(), "tags"))
            .unwrap_or_default(),
    ]
}

fn export_key(row: &ExportCsvRow) -> String {
    let external_id = export_external_id(row);
    if external_id.is_empty() {
        row.segment_id.clone()
    } else {
        external_id
    }
}

fn export_external_id(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "externalId").unwrap_or_default()
}

fn export_row_number(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    let row_number = source_ref_number_string(source_ref.as_ref(), "rowNumber");
    if row_number.is_empty() {
        row.display_order.to_string()
    } else {
        row_number
    }
}

fn export_speaker(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "speakerLabel")
        .or_else(|| row.speaker_display_name.clone())
        .unwrap_or_default()
}

fn export_listener(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "listenerLabel")
        .or_else(|| row.listener_display_name.clone())
        .unwrap_or_default()
}

fn export_context(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "contextNote")
        .or_else(|| source_ref_string(source_ref.as_ref(), "context"))
        .unwrap_or_default()
}

fn export_note(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "note").unwrap_or_default()
}

fn export_note_or_context(row: &ExportCsvRow) -> String {
    let note = export_note(row);
    if note.is_empty() {
        export_context(row)
    } else {
        note
    }
}

fn export_category(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "category").unwrap_or_else(|| row.segment_type.clone())
}

fn export_max_length(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_number_string(source_ref.as_ref(), "maxLength")
}

fn export_tags(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "tags")
        .or_else(|| source_ref_json_string(source_ref.as_ref(), "tags"))
        .unwrap_or_default()
}

fn export_source_file_name(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref
        .as_ref()
        .and_then(|value| value["fileName"].as_str())
        .map(source_basename)
        .unwrap_or_default()
        .to_string()
}

fn export_scene(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "scene")
        .or_else(|| source_ref_string(source_ref.as_ref(), "sceneName"))
        .or_else(|| source_ref_string(source_ref.as_ref(), "chapter"))
        .or_else(|| source_ref_string(source_ref.as_ref(), "chapterName"))
        .unwrap_or_default()
}

fn export_reference(row: &ExportCsvRow) -> String {
    let source_ref = source_ref_value(row);
    source_ref_string(source_ref.as_ref(), "reference")
        .or_else(|| source_ref_string(source_ref.as_ref(), "references"))
        .unwrap_or_else(|| {
            let external_id = export_external_id(row);
            if !external_id.is_empty() {
                return external_id;
            }

            let file_name = export_source_file_name(row);
            let row_number = source_ref_number_string(source_ref.as_ref(), "rowNumber");
            if file_name.is_empty() || row_number.is_empty() {
                String::new()
            } else {
                format!("{file_name}:{row_number}")
            }
        })
}

fn export_flags(row: &ExportCsvRow) -> String {
    let tags = export_tags(row);
    if tags.is_empty() {
        row.translation_status.clone()
    } else {
        tags
    }
}

fn xliff_like_state(status: &str) -> &'static str {
    match status {
        STATUS_REVIEWED | STATUS_MANUAL_FIXED => "translated",
        STATUS_MACHINE_TRANSLATED => "needs-review-translation",
        "needs_review" => "needs-review",
        "error" => "needs-review-l10n",
        _ => "initial",
    }
}

fn source_ref_value(row: &ExportCsvRow) -> Option<serde_json::Value> {
    serde_json::from_str::<serde_json::Value>(&row.source_ref_json).ok()
}

fn source_ref_string(source_ref: Option<&serde_json::Value>, key: &str) -> Option<String> {
    source_ref?
        .get(key)?
        .as_str()
        .map(ToString::to_string)
        .filter(|value| !value.is_empty())
}

fn source_ref_number_string(source_ref: Option<&serde_json::Value>, key: &str) -> String {
    source_ref
        .and_then(|value| value.get(key))
        .and_then(|value| {
            value
                .as_i64()
                .map(|number| number.to_string())
                .or_else(|| value.as_str().map(ToString::to_string))
        })
        .unwrap_or_default()
}

fn source_ref_json_string(source_ref: Option<&serde_json::Value>, key: &str) -> Option<String> {
    let value = source_ref?.get(key)?;
    if value.is_null() {
        None
    } else if let Some(text) = value.as_str() {
        Some(text.to_string())
    } else {
        Some(value.to_string())
    }
}

fn source_ref_string_array(source_ref: Option<&serde_json::Value>, key: &str) -> Vec<String> {
    let Some(value) = source_ref.and_then(|source_ref| source_ref.get(key)) else {
        return Vec::new();
    };

    if let Some(values) = value.as_array() {
        values
            .iter()
            .filter_map(|value| value.as_str())
            .filter(|value| !value.is_empty())
            .map(ToString::to_string)
            .collect()
    } else if let Some(value) = value.as_str() {
        value
            .split(',')
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToString::to_string)
            .collect()
    } else {
        Vec::new()
    }
}

fn markdown_bytes(rows: &[ExportCsvRow]) -> Vec<u8> {
    let mut markdown = String::new();
    let mut previous_spacing_key: Option<String> = None;

    for row in rows {
        let spacing_key = markdown_spacing_key(row);
        if !markdown.is_empty() {
            markdown.push_str(markdown_separator(
                previous_spacing_key.as_deref(),
                spacing_key.as_str(),
            ));
        }
        markdown.push_str(&markdown_row_text(row));
        previous_spacing_key = Some(spacing_key);
    }

    if !markdown.is_empty() {
        markdown.push('\n');
    }

    markdown.into_bytes()
}

fn markdown_separator(
    previous_spacing_key: Option<&str>,
    current_spacing_key: &str,
) -> &'static str {
    match (previous_spacing_key, current_spacing_key) {
        (Some("list_item"), "list_item")
        | (Some("ordered_list_item"), "ordered_list_item")
        | (Some("blockquote"), "blockquote") => "\n",
        _ => "\n\n",
    }
}

fn markdown_spacing_key(row: &ExportCsvRow) -> String {
    match markdown_row_block_type(row).as_str() {
        "list_item" => markdown_list_spacing_key(&row.source_text),
        "ordered_list_item" => "ordered_list_item".to_string(),
        block_type => block_type.to_string(),
    }
}

fn markdown_list_spacing_key(source_text: &str) -> String {
    if markdown_ordered_list_marker(source_text) {
        "ordered_list_item".to_string()
    } else {
        "list_item".to_string()
    }
}

fn markdown_row_text(row: &ExportCsvRow) -> String {
    let block_type = markdown_row_block_type(row);

    match block_type.as_str() {
        "heading" => markdown_heading_text(&row.source_text, &row.translated_text),
        "list_item" | "ordered_list_item" => {
            markdown_list_item_text(&row.source_text, &row.translated_text)
        }
        "blockquote" => markdown_blockquote_text(&row.translated_text),
        "code_fence" => row.source_text.clone(),
        _ => row.translated_text.clone(),
    }
}

fn markdown_row_block_type(row: &ExportCsvRow) -> String {
    serde_json::from_str::<serde_json::Value>(&row.source_ref_json)
        .ok()
        .and_then(|value| {
            value
                .get("blockType")
                .or_else(|| value.get("block_type"))
                .and_then(|block_type| block_type.as_str())
                .map(ToString::to_string)
        })
        .unwrap_or_else(|| "paragraph".to_string())
}

fn markdown_heading_text(source_text: &str, translated_text: &str) -> String {
    let trimmed_source = source_text.trim_start();
    let marker_len = trimmed_source
        .chars()
        .take_while(|character| *character == '#')
        .count();

    if marker_len == 0 {
        return translated_text.to_string();
    }

    let marker = "#".repeat(marker_len);
    let content = strip_markdown_heading_marker(translated_text)
        .unwrap_or(translated_text)
        .trim();

    format!("{marker} {content}")
}

fn strip_markdown_heading_marker(text: &str) -> Option<&str> {
    let trimmed = text.trim_start();
    let marker_len = trimmed
        .chars()
        .take_while(|character| *character == '#')
        .count();

    if marker_len > 0
        && trimmed
            .chars()
            .nth(marker_len)
            .is_some_and(|character| character.is_whitespace())
    {
        Some(trimmed[marker_len..].trim_start())
    } else {
        None
    }
}

fn markdown_list_item_text(source_text: &str, translated_text: &str) -> String {
    if let Some(marker) = markdown_list_marker(source_text) {
        let content = strip_markdown_list_marker(translated_text)
            .unwrap_or(translated_text)
            .trim();
        format!("{marker}{content}")
    } else {
        translated_text.to_string()
    }
}

fn markdown_list_marker(text: &str) -> Option<String> {
    let leading_whitespace = text
        .chars()
        .take_while(|character| character.is_whitespace())
        .collect::<String>();
    let trimmed = text.trim_start();

    if ["- ", "* ", "+ "]
        .iter()
        .any(|marker| trimmed.starts_with(marker))
    {
        return Some(format!("{}{}", leading_whitespace, &trimmed[..2]));
    }

    let digit_count = trimmed
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .count();
    if digit_count > 0
        && trimmed.chars().nth(digit_count) == Some('.')
        && trimmed
            .chars()
            .nth(digit_count + 1)
            .is_some_and(|character| character.is_whitespace())
    {
        return Some(format!(
            "{}{}",
            leading_whitespace,
            &trimmed[..digit_count + 2]
        ));
    }

    None
}

fn markdown_ordered_list_marker(text: &str) -> bool {
    let trimmed = text.trim_start();
    let digit_count = trimmed
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .count();

    digit_count > 0
        && trimmed.chars().nth(digit_count) == Some('.')
        && trimmed
            .chars()
            .nth(digit_count + 1)
            .is_some_and(|character| character.is_whitespace())
}

fn strip_markdown_list_marker(text: &str) -> Option<&str> {
    let trimmed = text.trim_start();

    for marker in ["- ", "* ", "+ "] {
        if let Some(rest) = trimmed.strip_prefix(marker) {
            return Some(rest);
        }
    }

    let digit_count = trimmed
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .count();
    if digit_count > 0
        && trimmed.chars().nth(digit_count) == Some('.')
        && trimmed
            .chars()
            .nth(digit_count + 1)
            .is_some_and(|character| character.is_whitespace())
    {
        Some(trimmed[digit_count + 2..].trim_start())
    } else {
        None
    }
}

fn markdown_blockquote_text(translated_text: &str) -> String {
    translated_text
        .lines()
        .map(|line| {
            if line.trim_start().starts_with('>') {
                line.to_string()
            } else {
                format!("> {line}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn xliff12_bytes(source_language: &str, target_language: &str, rows: &[ExportCsvRow]) -> Vec<u8> {
    let first_source_ref = rows.iter().find_map(source_ref_value);
    let original = source_ref_string(first_source_ref.as_ref(), "original")
        .or_else(|| source_ref_string(first_source_ref.as_ref(), "fileName"))
        .unwrap_or_else(|| "milfiyu-export".to_string());
    let source_language = source_ref_string(first_source_ref.as_ref(), "sourceLanguage")
        .unwrap_or_else(|| source_language.to_string());
    let target_language = source_ref_string(first_source_ref.as_ref(), "targetLanguage")
        .unwrap_or_else(|| target_language.to_string());
    let datatype = source_ref_string(first_source_ref.as_ref(), "datatype")
        .unwrap_or_else(|| "plaintext".to_string());
    let mut output = String::new();

    output.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    output.push_str("<xliff version=\"1.2\">\n");
    output.push_str("  <file original=\"");
    output.push_str(&xml_attr_escape(&original));
    output.push_str("\" source-language=\"");
    output.push_str(&xml_attr_escape(&source_language));
    output.push_str("\" target-language=\"");
    output.push_str(&xml_attr_escape(&target_language));
    output.push_str("\" datatype=\"");
    output.push_str(&xml_attr_escape(&datatype));
    output.push_str("\">\n");
    output.push_str("    <body>\n");

    for row in rows {
        append_xliff12_trans_unit(&mut output, row);
    }

    output.push_str("    </body>\n");
    output.push_str("  </file>\n");
    output.push_str("</xliff>\n");

    output.into_bytes()
}

fn append_xliff12_trans_unit(output: &mut String, row: &ExportCsvRow) {
    let source_ref = source_ref_value(row);
    let trans_unit_id = source_ref_string(source_ref.as_ref(), "transUnitId")
        .or_else(|| source_ref_string(source_ref.as_ref(), "externalId"))
        .unwrap_or_else(|| row.segment_id.clone());

    output.push_str("      <trans-unit id=\"");
    output.push_str(&xml_attr_escape(&trans_unit_id));
    output.push('"');

    if let Some(resname) = source_ref_string(source_ref.as_ref(), "resname") {
        output.push_str(" resname=\"");
        output.push_str(&xml_attr_escape(&resname));
        output.push('"');
    }
    if let Some(approved) = source_ref_string(source_ref.as_ref(), "approved") {
        output.push_str(" approved=\"");
        output.push_str(&xml_attr_escape(&approved));
        output.push('"');
    }

    output.push_str(">\n");
    output.push_str("        <source>");
    output.push_str(&xml_text_escape(&row.source_text));
    output.push_str("</source>\n");
    output.push_str("        <target>");
    output.push_str(&xml_text_escape(&row.translated_text));
    output.push_str("</target>\n");

    if let Some(note) = source_ref_string(source_ref.as_ref(), "note") {
        output.push_str("        <note>");
        output.push_str(&xml_text_escape(&note));
        output.push_str("</note>\n");
    }

    output.push_str("      </trans-unit>\n");
}

fn xliff20_bytes(source_language: &str, target_language: &str, rows: &[ExportCsvRow]) -> Vec<u8> {
    let first_source_ref = rows.iter().find_map(source_ref_value);
    let file_id =
        source_ref_string(first_source_ref.as_ref(), "fileId").unwrap_or_else(|| "f1".to_string());
    let original = source_ref_string(first_source_ref.as_ref(), "original");
    let source_language = source_ref_string(first_source_ref.as_ref(), "sourceLanguage")
        .unwrap_or_else(|| source_language.to_string());
    let target_language = source_ref_string(first_source_ref.as_ref(), "targetLanguage")
        .unwrap_or_else(|| target_language.to_string());
    let mut output = String::new();

    output.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    output.push_str("<xliff version=\"2.0\" srcLang=\"");
    output.push_str(&xml_attr_escape(&source_language));
    output.push_str("\" trgLang=\"");
    output.push_str(&xml_attr_escape(&target_language));
    output.push_str("\">\n");
    output.push_str("  <file id=\"");
    output.push_str(&xml_attr_escape(&file_id));
    output.push('"');
    if let Some(original) = original {
        output.push_str(" original=\"");
        output.push_str(&xml_attr_escape(&original));
        output.push('"');
    }
    output.push_str(">\n");

    for row in rows {
        append_xliff20_unit(&mut output, row);
    }

    output.push_str("  </file>\n");
    output.push_str("</xliff>\n");

    output.into_bytes()
}

fn append_xliff20_unit(output: &mut String, row: &ExportCsvRow) {
    let source_ref = source_ref_value(row);
    let unit_id = source_ref_string(source_ref.as_ref(), "unitId")
        .or_else(|| source_ref_string(source_ref.as_ref(), "externalId"))
        .unwrap_or_else(|| row.segment_id.clone());

    output.push_str("    <unit id=\"");
    output.push_str(&xml_attr_escape(&unit_id));
    output.push_str("\">\n");

    if let Some(note) = source_ref_string(source_ref.as_ref(), "note") {
        output.push_str("      <notes>\n");
        output.push_str("        <note>");
        output.push_str(&xml_text_escape(&note));
        output.push_str("</note>\n");
        output.push_str("      </notes>\n");
    }

    output.push_str("      <segment>\n");
    output.push_str("        <source>");
    output.push_str(&xml_text_escape(&row.source_text));
    output.push_str("</source>\n");
    output.push_str("        <target>");
    output.push_str(&xml_text_escape(&row.translated_text));
    output.push_str("</target>\n");
    output.push_str("      </segment>\n");
    output.push_str("    </unit>\n");
}

fn tbx_bytes(source_language: &str, target_language: &str, rows: &[ExportGlossaryRow]) -> Vec<u8> {
    let source_language = if source_language.trim().is_empty() {
        "source"
    } else {
        source_language.trim()
    };
    let target_language = if target_language.trim().is_empty() {
        "target"
    } else {
        target_language.trim()
    };
    let mut output = String::new();

    output.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    output.push_str("<tbx type=\"TBX-Basic\" xml:lang=\"");
    output.push_str(&xml_attr_escape(source_language));
    output.push_str("\">\n");
    output.push_str("  <text>\n");
    output.push_str("    <body>\n");

    for (index, row) in rows.iter().enumerate() {
        append_tbx_term_entry(
            &mut output,
            row,
            index + 1,
            source_language,
            target_language,
        );
    }

    output.push_str("    </body>\n");
    output.push_str("  </text>\n");
    output.push_str("</tbx>\n");

    output.into_bytes()
}

fn append_tbx_term_entry(
    output: &mut String,
    row: &ExportGlossaryRow,
    index: usize,
    source_language: &str,
    target_language: &str,
) {
    output.push_str("      <termEntry id=\"term-");
    output.push_str(&index.to_string());
    output.push_str("\">\n");

    if let Some(category) = row
        .category
        .as_ref()
        .filter(|value| !value.trim().is_empty())
    {
        output.push_str("        <descrip type=\"subjectField\">");
        output.push_str(&xml_text_escape(category.trim()));
        output.push_str("</descrip>\n");
    }
    if let Some(note) = row.note.as_ref().filter(|value| !value.trim().is_empty()) {
        output.push_str("        <descrip type=\"definition\">");
        output.push_str(&xml_text_escape(note.trim()));
        output.push_str("</descrip>\n");
    }

    append_tbx_lang_set(output, source_language, &row.source_term);
    if !row.target_term.trim().is_empty() {
        append_tbx_lang_set(output, target_language, &row.target_term);
    }

    output.push_str("      </termEntry>\n");
}

fn append_tbx_lang_set(output: &mut String, language: &str, term: &str) {
    output.push_str("        <langSet xml:lang=\"");
    output.push_str(&xml_attr_escape(language));
    output.push_str("\">\n");
    output.push_str("          <tig>\n");
    output.push_str("            <term>");
    output.push_str(&xml_text_escape(term.trim()));
    output.push_str("</term>\n");
    output.push_str("          </tig>\n");
    output.push_str("        </langSet>\n");
}

fn tmx_bytes(source_language: &str, target_language: &str, rows: &[ExportCsvRow]) -> Vec<u8> {
    let source_language = normalized_tmx_language(source_language, "source");
    let target_language = normalized_tmx_language(target_language, "target");
    let mut output = String::new();

    output.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    output.push_str("<tmx version=\"1.4\">\n");
    output.push_str("  <header creationtool=\"MILFIYU\" creationtoolversion=\"0.1\" segtype=\"sentence\" adminlang=\"");
    output.push_str(&xml_attr_escape(&source_language));
    output.push_str("\" srclang=\"");
    output.push_str(&xml_attr_escape(&source_language));
    output.push_str("\" datatype=\"PlainText\" />\n");
    output.push_str("  <body>\n");

    for row in rows {
        append_tmx_translation_unit(&mut output, row, &source_language, &target_language);
    }

    output.push_str("  </body>\n");
    output.push_str("</tmx>\n");

    output.into_bytes()
}

fn normalized_tmx_language(language: &str, fallback: &str) -> String {
    let trimmed = language.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

fn append_tmx_translation_unit(
    output: &mut String,
    row: &ExportCsvRow,
    source_language: &str,
    target_language: &str,
) {
    let source_ref = source_ref_value(row);
    let external_id = source_ref_string(source_ref.as_ref(), "externalId");
    let tuid = external_id
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(&row.segment_id);

    output.push_str("    <tu tuid=\"");
    output.push_str(&xml_attr_escape(tuid));
    output.push_str("\">\n");
    append_tmx_prop(output, "x-milfiyu-segment-id", &row.segment_id);
    if let Some(external_id) = external_id {
        append_tmx_prop(output, "x-milfiyu-external-id", &external_id);
    }
    append_tmx_prop(output, "x-milfiyu-status", &row.translation_status);
    append_tmx_prop(output, "x-milfiyu-updated-at", &row.updated_at);
    append_tmx_variant(output, source_language, &row.source_text);
    append_tmx_variant(output, target_language, &row.translated_text);
    output.push_str("    </tu>\n");
}

fn append_tmx_prop(output: &mut String, prop_type: &str, value: &str) {
    if value.trim().is_empty() {
        return;
    }

    output.push_str("      <prop type=\"");
    output.push_str(&xml_attr_escape(prop_type));
    output.push_str("\">");
    output.push_str(&xml_text_escape(value.trim()));
    output.push_str("</prop>\n");
}

fn append_tmx_variant(output: &mut String, language: &str, segment_text: &str) {
    output.push_str("      <tuv xml:lang=\"");
    output.push_str(&xml_attr_escape(language));
    output.push_str("\">\n");
    output.push_str("        <seg>");
    output.push_str(&xml_text_escape(segment_text));
    output.push_str("</seg>\n");
    output.push_str("      </tuv>\n");
}

fn xml_text_escape(value: &str) -> String {
    let mut escaped = String::new();
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            other => escaped.push(other),
        }
    }
    escaped
}

fn xml_attr_escape(value: &str) -> String {
    let mut escaped = String::new();
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&apos;"),
            other => escaped.push(other),
        }
    }
    escaped
}

fn po_bytes(rows: &[ExportCsvRow]) -> Vec<u8> {
    let mut output = String::new();
    append_po_field(&mut output, "msgid", "");
    append_po_field(
        &mut output,
        "msgstr",
        "Project-Id-Version: MILFIYU Export\nContent-Type: text/plain; charset=UTF-8\nContent-Transfer-Encoding: 8bit\n",
    );
    output.push('\n');

    for row in rows {
        append_po_comments(&mut output, row);
        let source_ref = source_ref_value(row);
        if let Some(msgctxt) = source_ref_string(source_ref.as_ref(), "msgctxt") {
            append_po_field(&mut output, "msgctxt", &msgctxt);
        }
        append_po_field(&mut output, "msgid", &row.source_text);
        append_po_field(&mut output, "msgstr", &row.translated_text);
        output.push('\n');
    }

    output.into_bytes()
}

fn append_po_comments(output: &mut String, row: &ExportCsvRow) {
    let source_ref = source_ref_value(row);
    for comment in source_ref_string_array(source_ref.as_ref(), "translatorComments") {
        let safe_comment = po_comment_text(&comment);
        if !safe_comment.is_empty() {
            output.push_str("# ");
            output.push_str(&safe_comment);
            output.push('\n');
        }
    }
    for comment in source_ref_string_array(source_ref.as_ref(), "extractedComments") {
        let safe_comment = po_comment_text(&comment);
        if !safe_comment.is_empty() {
            output.push_str("#. ");
            output.push_str(&safe_comment);
            output.push('\n');
        }
    }

    let references = source_ref_string_array(source_ref.as_ref(), "references")
        .into_iter()
        .map(|reference| po_comment_text(&reference))
        .filter(|reference| !reference.is_empty())
        .collect::<Vec<_>>();
    if !references.is_empty() {
        output.push_str("#: ");
        output.push_str(&references.join(" "));
        output.push('\n');
    }

    let flags = source_ref_string_array(source_ref.as_ref(), "flags")
        .into_iter()
        .map(|flag| po_comment_text(&flag))
        .filter(|flag| !flag.is_empty() && flag != "fuzzy")
        .collect::<Vec<_>>();
    if !flags.is_empty() {
        output.push_str("#, ");
        output.push_str(&flags.join(", "));
        output.push('\n');
    }
}

fn po_comment_text(value: &str) -> String {
    value
        .chars()
        .map(|character| {
            if matches!(character, '\r' | '\n' | '\t') || character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn append_po_field(output: &mut String, key: &str, value: &str) {
    if value.contains('\n') || value.contains('\r') {
        output.push_str(key);
        output.push_str(" \"\"\n");
        for part in po_multiline_parts(value) {
            output.push('"');
            output.push_str(&po_escape(&part));
            output.push_str("\"\n");
        }
    } else {
        output.push_str(key);
        output.push_str(" \"");
        output.push_str(&po_escape(value));
        output.push_str("\"\n");
    }
}

fn po_multiline_parts(value: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut chars = value.chars().peekable();

    while let Some(character) = chars.next() {
        current.push(character);
        if character == '\n' || chars.peek().is_none() {
            parts.push(std::mem::take(&mut current));
        }
    }

    if parts.is_empty() {
        parts.push(String::new());
    }

    parts
}

fn po_escape(value: &str) -> String {
    let mut escaped = String::new();
    for character in value.chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            other => escaped.push(other),
        }
    }
    escaped
}

fn spreadsheet_output(external: bool, preset: Option<&str>) -> bool {
    !external
        && matches!(
            preset,
            None | Some(PRESET_MILFIYU_STANDARD | PRESET_REVIEW_SHEET | PRESET_CAT_REVIEW)
        )
}

#[test]
fn spreadsheet_cells_are_protected_before_delimiter_escaping() {
    for preset in [
        None,
        Some(PRESET_MILFIYU_STANDARD),
        Some(PRESET_REVIEW_SHEET),
        Some(PRESET_CAT_REVIEW),
    ] {
        assert!(spreadsheet_output(false, preset));
    }
    assert!(!spreadsheet_output(true, None));
    assert!(!spreadsheet_output(false, Some(PRESET_TMS_GENERIC)));
    let mut text = String::new();
    append_delimited_record(
        &mut text,
        true,
        ',',
        &["=1,2", " +3", "-4", "@a", "＝1", "normal"],
    );
    assert_eq!(text, "\"'=1,2\",' +3,'-4,'@a,'＝1,normal\r\n");
    text.clear();
    append_delimited_record(&mut text, true, '\t', &["\t=1", "ok"]);
    assert_eq!(text, "'\\t=1\tok\r\n");
    text.clear();
    append_delimited_record(&mut text, false, '\t', &["=1"]);
    assert_eq!(text, "=1\r\n");
}

fn append_delimited_record(output: &mut String, protect: bool, delimiter: char, fields: &[&str]) {
    for (index, field) in fields.iter().enumerate() {
        if index > 0 {
            output.push(delimiter);
        }
        let protected;
        let field = if protect
            && field
                .trim_start_matches(|c: char| {
                    c.is_whitespace() || c.is_control() || c == '\u{feff}'
                })
                .starts_with(['=', '+', '-', '@', '＝', '＋', '－', '＠'])
        {
            protected = format!("'{field}");
            &protected
        } else {
            *field
        };
        let escaped = if delimiter == ',' {
            csv_field(field)
        } else {
            tsv_field(field)
        };
        output.push_str(&escaped);
    }
    output.push_str("\r\n");
}

fn csv_field(field: &str) -> String {
    if field
        .chars()
        .any(|character| matches!(character, ',' | '"' | '\r' | '\n'))
    {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

fn tsv_field(field: &str) -> String {
    field
        .replace('\\', "\\\\")
        .replace('\t', "\\t")
        .replace('\r', "\\r")
        .replace('\n', "\\n")
}

fn create_export_file(
    exports_dir: &Path,
    filename_stamp: &str,
    format: &str,
    export_bytes: &[u8],
) -> Result<(PathBuf, String), ApiError> {
    fs::create_dir_all(exports_dir)
        .map_err(|_| export_write_failed("failed to create export directory"))?;
    ensure_exports_dir_is_project_child(exports_dir)?;

    for attempt in 1..=1000 {
        let file_name =
            generated_file_name(filename_stamp, attempt, export_file_extension(format)?);
        let output_path = exports_dir.join(&file_name);
        ensure_output_path_is_inside_exports(
            exports_dir,
            &output_path,
            export_file_extension(format)?,
        )?;

        let mut file = match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&output_path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(export_write_failed("failed to create export file")),
        };

        file.write_all(export_bytes)
            .map_err(|_| export_write_failed("failed to write export file"))?;
        file.flush()
            .map_err(|_| export_write_failed("failed to write export file"))?;

        return Ok((output_path, file_name));
    }

    Err(export_write_failed("failed to choose export filename"))
}

fn export_file_extension(format: &str) -> Result<&'static str, ApiError> {
    match format {
        FORMAT_CSV => Ok(".csv"),
        FORMAT_TSV => Ok(".tsv"),
        FORMAT_MARKDOWN => Ok(".md"),
        FORMAT_PO => Ok(".po"),
        FORMAT_XLIFF12 => Ok(".xlf"),
        FORMAT_XLIFF20 => Ok(".xlf"),
        FORMAT_TBX => Ok(".tbx"),
        FORMAT_TMX => Ok(".tmx"),
        _ => Err(ApiError::bad_request(
            "validation_error",
            "format must be csv, tsv, markdown, po, xliff12, xliff20, tbx, or tmx",
        )),
    }
}

fn generated_file_name(filename_stamp: &str, attempt: u16, extension: &str) -> String {
    if attempt == 1 {
        format!("milfiyu-export-{filename_stamp}{extension}")
    } else {
        format!("milfiyu-export-{filename_stamp}-{attempt}{extension}")
    }
}

fn ensure_exports_dir_is_project_child(exports_dir: &Path) -> Result<(), ApiError> {
    let project_dir = exports_dir
        .parent()
        .ok_or_else(|| export_write_failed("export output path is invalid"))?;
    let canonical_project_dir = fs::canonicalize(project_dir)
        .map_err(|_| export_write_failed("export project path is invalid"))?;
    let canonical_exports_dir = fs::canonicalize(exports_dir)
        .map_err(|_| export_write_failed("export output directory is invalid"))?;

    if !canonical_exports_dir.starts_with(&canonical_project_dir) {
        return Err(export_write_failed("export output directory is invalid"));
    }

    Ok(())
}

fn ensure_output_path_is_inside_exports(
    exports_dir: &Path,
    output_path: &Path,
    extension: &str,
) -> Result<(), ApiError> {
    let file_name = output_path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| export_write_failed("export output filename is invalid"))?;

    if file_name.contains(['/', '\\'])
        || file_name.contains("..")
        || file_name.chars().any(|character| character.is_control())
        || !file_name.ends_with(extension)
    {
        return Err(export_write_failed("export output filename is invalid"));
    }

    let output_parent = output_path
        .parent()
        .ok_or_else(|| export_write_failed("export output path is invalid"))?;
    let canonical_exports_dir = fs::canonicalize(exports_dir)
        .map_err(|_| export_write_failed("export output directory is invalid"))?;
    let canonical_output_parent = fs::canonicalize(output_parent)
        .map_err(|_| export_write_failed("export output directory is invalid"))?;

    if canonical_output_parent != canonical_exports_dir {
        return Err(export_write_failed("export output path is invalid"));
    }

    Ok(())
}

fn current_unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn current_unix_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn timestamp_for_filename(unix_seconds: u64) -> String {
    let days = (unix_seconds / 86_400) as i64;
    let seconds_of_day = unix_seconds % 86_400;
    let (year, month, day) = civil_from_unix_days(days);
    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;

    format!("{year:04}{month:02}{day:02}-{hour:02}{minute:02}{second:02}")
}

fn civil_from_unix_days(days_since_unix_epoch: i64) -> (i64, i64, i64) {
    let shifted_days = days_since_unix_epoch + 719_468;
    let era = if shifted_days >= 0 {
        shifted_days
    } else {
        shifted_days - 146_096
    } / 146_097;
    let day_of_era = shifted_days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_param = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_param + 2) / 5 + 1;
    let month = month_param + if month_param < 10 { 3 } else { -9 };
    let year = year + if month <= 2 { 1 } else { 0 };

    (year, month, day)
}

fn export_write_failed(message: &str) -> ApiError {
    ApiError::internal_with_code("export_write_failed", message)
}
