use quick_xml::{
    events::{BytesRef, BytesStart, BytesText, Event},
    Reader, XmlVersion,
};
use rusqlite::{params, OpenFlags, Row};
use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;

use crate::projects::{open_project, OpenProjectRequest, ProjectRecord};
use crate::{
    current_millis, current_timestamp, is_constraint_violation, validated_absolute_path,
    validated_project_path, ApiError,
};

pub(crate) const UTF8_BOM: char = '\u{feff}';

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TxtImportRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) source_language: Option<String>,
    pub(crate) target_language: Option<String>,
    pub(crate) skip_empty_lines: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MarkdownImportRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) source_language: Option<String>,
    pub(crate) target_language: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PoImportRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) source_language: Option<String>,
    pub(crate) target_language: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Xliff12ImportRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) source_language: Option<String>,
    pub(crate) target_language: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Xliff20ImportRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) source_language: Option<String>,
    pub(crate) target_language: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TbxImportRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) source_language: Option<String>,
    pub(crate) target_language: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TabularFormat {
    Csv,
    Tsv,
}

impl TabularFormat {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Csv => "csv",
            Self::Tsv => "tsv",
        }
    }

    fn delimiter(&self) -> char {
        match self {
            Self::Csv => ',',
            Self::Tsv => '\t',
        }
    }

    fn delimiter_for(&self, delimiter: Option<char>) -> char {
        delimiter.unwrap_or_else(|| self.delimiter())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TabularColumnSelector {
    Name(String),
    Index(usize),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TabularColumnMapping {
    pub(crate) source_text: TabularColumnSelector,
    pub(crate) translated_text: Option<TabularColumnSelector>,
    pub(crate) external_id: Option<TabularColumnSelector>,
    pub(crate) speaker: Option<TabularColumnSelector>,
    pub(crate) listener: Option<TabularColumnSelector>,
    pub(crate) context: Option<TabularColumnSelector>,
    pub(crate) segment_type: Option<TabularColumnSelector>,
    pub(crate) status: Option<TabularColumnSelector>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TabularImportPreviewRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) format: TabularFormat,
    pub(crate) has_header: bool,
    pub(crate) delimiter: Option<char>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TabularImportRequest {
    pub(crate) project_path: String,
    pub(crate) source_file_path: String,
    pub(crate) source_file_name: Option<String>,
    pub(crate) format: TabularFormat,
    pub(crate) has_header: bool,
    pub(crate) delimiter: Option<char>,
    pub(crate) column_mapping: TabularColumnMapping,
    pub(crate) source_language: Option<String>,
    pub(crate) target_language: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ImportJobListRequest {
    pub(crate) project_path: String,
    pub(crate) limit: i64,
    pub(crate) offset: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportJobRecord {
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) source_file_name: String,
    pub(crate) format: &'static str,
    pub(crate) status: &'static str,
    pub(crate) total_segments: usize,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportJobListItem {
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) source_file_name: String,
    pub(crate) source_file_path: Option<String>,
    pub(crate) format: String,
    pub(crate) status: String,
    pub(crate) total_segments: i64,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
    pub(crate) error_message: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TxtImportResponse {
    pub(crate) import_job: ImportJobRecord,
    pub(crate) segments_created: usize,
}

pub(crate) type MarkdownImportResponse = TxtImportResponse;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PoImportResponse {
    pub(crate) import_job: ImportJobRecord,
    pub(crate) segments_created: usize,
    pub(crate) skipped_header_entries: usize,
    pub(crate) skipped_obsolete_entries: usize,
    pub(crate) skipped_plural_entries: usize,
    pub(crate) trace: PoImportTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PoImportTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Xliff12ImportResponse {
    pub(crate) import_job: ImportJobRecord,
    pub(crate) segments_created: usize,
    pub(crate) skipped_empty_source: usize,
    pub(crate) skipped_unsupported_units: usize,
    pub(crate) trace: Xliff12ImportTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Xliff12ImportTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Xliff20ImportResponse {
    pub(crate) import_job: ImportJobRecord,
    pub(crate) segments_created: usize,
    pub(crate) skipped_empty_source: usize,
    pub(crate) skipped_unsupported_units: usize,
    pub(crate) trace: Xliff20ImportTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Xliff20ImportTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TbxImportResponse {
    pub(crate) source_file_name: String,
    pub(crate) terms_created: usize,
    pub(crate) skipped_duplicate_terms: usize,
    pub(crate) skipped_missing_source_term: usize,
    pub(crate) skipped_unsupported_entries: usize,
    pub(crate) fallback_language_pairs: usize,
    pub(crate) trace: TbxImportTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TbxImportTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
    pub(crate) segments_created: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabularPreviewColumn {
    pub(crate) index: usize,
    pub(crate) name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabularPreviewRow {
    pub(crate) row_number: usize,
    pub(crate) cells: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabularImportPreviewResponse {
    pub(crate) format: &'static str,
    pub(crate) source_file_name: String,
    pub(crate) has_header: bool,
    pub(crate) columns: Vec<TabularPreviewColumn>,
    pub(crate) sample_rows: Vec<TabularPreviewRow>,
    pub(crate) total_data_rows: usize,
    pub(crate) trace: TabularImportPreviewTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabularImportPreviewTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabularImportResponse {
    pub(crate) import_job: ImportJobRecord,
    pub(crate) segments_created: usize,
    pub(crate) skipped_rows: usize,
    pub(crate) trace: TabularImportTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabularImportTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportJobListResponse {
    pub(crate) imports: Vec<ImportJobListItem>,
    pub(crate) total: i64,
}

pub(crate) fn import_txt(request: TxtImportRequest) -> Result<TxtImportResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_bytes = fs::read(&source_path).map_err(|_| {
        ApiError::bad_request("source_file_unreadable", "failed to read sourceFilePath")
    })?;
    let mut source_text = String::from_utf8(source_bytes)
        .map_err(|_| ApiError::bad_request("invalid_utf8", "sourceFilePath must be UTF-8 text"))?;
    if source_text.starts_with(UTF8_BOM) {
        source_text.remove(0);
    }
    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    let source_language = request
        .source_language
        .unwrap_or_else(|| project.source_language.clone());
    let target_language = request
        .target_language
        .unwrap_or_else(|| project.target_language.clone());
    let segments = txt_segments_from_lines(
        &source_text,
        &source_file_name,
        &request.source_file_path,
        request.skip_empty_lines,
    )?;
    import_segments(
        project,
        request.source_file_path,
        source_file_name,
        source_language,
        target_language,
        "txt",
        segments,
    )
}

pub(crate) fn import_markdown(
    request: MarkdownImportRequest,
) -> Result<MarkdownImportResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_bytes = fs::read(&source_path).map_err(|_| {
        ApiError::bad_request("source_file_unreadable", "failed to read sourceFilePath")
    })?;
    let mut source_text = String::from_utf8(source_bytes)
        .map_err(|_| ApiError::bad_request("invalid_utf8", "sourceFilePath must be UTF-8 text"))?;
    if source_text.starts_with(UTF8_BOM) {
        source_text.remove(0);
    }
    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    validate_markdown_file_name(&source_file_name)?;
    let source_language = request
        .source_language
        .unwrap_or_else(|| project.source_language.clone());
    let target_language = request
        .target_language
        .unwrap_or_else(|| project.target_language.clone());
    let segments =
        markdown_segments_from_blocks(&source_text, &source_file_name, &request.source_file_path)?;

    import_segments(
        project,
        request.source_file_path,
        source_file_name,
        source_language,
        target_language,
        "markdown",
        segments,
    )
}

pub(crate) fn import_po(request: PoImportRequest) -> Result<PoImportResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_bytes = fs::read(&source_path).map_err(|_| {
        ApiError::bad_request("source_file_unreadable", "failed to read sourceFilePath")
    })?;
    let mut source_text = String::from_utf8(source_bytes)
        .map_err(|_| ApiError::bad_request("invalid_utf8", "sourceFilePath must be UTF-8 text"))?;
    if source_text.starts_with(UTF8_BOM) {
        source_text.remove(0);
    }
    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    validate_po_file_name(&source_file_name)?;
    let source_language = request
        .source_language
        .unwrap_or_else(|| project.source_language.clone());
    let target_language = request
        .target_language
        .unwrap_or_else(|| project.target_language.clone());
    let (segments, stats) =
        po_segments_from_entries(&source_text, &source_file_name, &request.source_file_path)?;
    let response = import_segments(
        project,
        request.source_file_path,
        source_file_name,
        source_language,
        target_language,
        "po",
        segments,
    )?;

    Ok(PoImportResponse {
        import_job: response.import_job,
        segments_created: response.segments_created,
        skipped_header_entries: stats.skipped_header_entries,
        skipped_obsolete_entries: stats.skipped_obsolete_entries,
        skipped_plural_entries: stats.skipped_plural_entries,
        trace: PoImportTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

pub(crate) fn import_xliff12(
    request: Xliff12ImportRequest,
) -> Result<Xliff12ImportResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_text = read_xml_source(&source_path)?;
    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    validate_xliff12_file_name(&source_file_name)?;
    let source_language = request
        .source_language
        .unwrap_or_else(|| project.source_language.clone());
    let target_language = request
        .target_language
        .unwrap_or_else(|| project.target_language.clone());
    let (segments, stats) =
        xliff12_segments_from_xml(&source_text, &source_file_name, &request.source_file_path)?;
    let response = import_segments(
        project,
        request.source_file_path,
        source_file_name,
        source_language,
        target_language,
        "xliff12",
        segments,
    )?;

    Ok(Xliff12ImportResponse {
        import_job: response.import_job,
        segments_created: response.segments_created,
        skipped_empty_source: stats.skipped_empty_source,
        skipped_unsupported_units: stats.skipped_unsupported_units,
        trace: Xliff12ImportTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

pub(crate) fn import_xliff20(
    request: Xliff20ImportRequest,
) -> Result<Xliff20ImportResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_text = read_xml_source(&source_path)?;
    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    validate_xliff20_file_name(&source_file_name)?;
    let source_language = request
        .source_language
        .unwrap_or_else(|| project.source_language.clone());
    let target_language = request
        .target_language
        .unwrap_or_else(|| project.target_language.clone());
    let (segments, stats) =
        xliff20_segments_from_xml(&source_text, &source_file_name, &request.source_file_path)?;
    let response = import_segments(
        project,
        request.source_file_path,
        source_file_name,
        source_language,
        target_language,
        "xliff20",
        segments,
    )?;

    Ok(Xliff20ImportResponse {
        import_job: response.import_job,
        segments_created: response.segments_created,
        skipped_empty_source: stats.skipped_empty_source,
        skipped_unsupported_units: stats.skipped_unsupported_units,
        trace: Xliff20ImportTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

pub(crate) fn import_tbx(request: TbxImportRequest) -> Result<TbxImportResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_text = read_xml_source(&source_path)?;
    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    validate_tbx_file_name(&source_file_name)?;
    let source_language = request
        .source_language
        .unwrap_or_else(|| project.source_language.clone());
    let target_language = request
        .target_language
        .unwrap_or_else(|| project.target_language.clone());
    let (terms, stats) = tbx_terms_from_xml(&source_text, &source_language, &target_language)?;
    let terms_created =
        insert_tbx_glossary_terms(project, terms, stats.skipped_unsupported_entries)?;

    Ok(TbxImportResponse {
        source_file_name,
        terms_created: terms_created.terms_created,
        skipped_duplicate_terms: terms_created.skipped_duplicate_terms,
        skipped_missing_source_term: stats.skipped_missing_source_term,
        skipped_unsupported_entries: terms_created.skipped_unsupported_entries,
        fallback_language_pairs: stats.fallback_language_pairs,
        trace: TbxImportTrace {
            provider_called: false,
            persisted: true,
            segments_created: 0,
        },
    })
}

pub(crate) fn preview_tabular_import(
    request: TabularImportPreviewRequest,
) -> Result<TabularImportPreviewResponse, ApiError> {
    let _project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    validate_tabular_file_name(&source_file_name, &request.format)?;
    let records = read_tabular_records(
        &source_path,
        request.format.delimiter_for(request.delimiter),
        5 + usize::from(request.has_header),
    )?;
    let preview = tabular_preview_from_records(
        records,
        request.format.as_str(),
        source_file_name,
        request.has_header,
    );

    Ok(preview)
}

pub(crate) fn import_tabular(
    request: TabularImportRequest,
) -> Result<TabularImportResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let source_path = validated_absolute_path(&request.source_file_path, "sourceFilePath")?;

    if !source_path.is_file() {
        return Err(ApiError::not_found(
            "source_file_not_found",
            "sourceFilePath does not exist",
        ));
    }

    let source_file_name = request
        .source_file_name
        .unwrap_or_else(|| source_file_name_from_path(&source_path));
    validate_tabular_file_name(&source_file_name, &request.format)?;
    let source_language = request
        .source_language
        .unwrap_or_else(|| project.source_language.clone());
    let target_language = request
        .target_language
        .unwrap_or_else(|| project.target_language.clone());
    let format = request.format.as_str();
    let records = read_tabular_records(
        &source_path,
        request.format.delimiter_for(request.delimiter),
        MAX_TABULAR_ROWS,
    )?;
    let (segments, skipped_rows) = tabular_segments_from_records(
        records.rows,
        &source_file_name,
        &request.source_file_path,
        format,
        request.has_header,
        &request.column_mapping,
    )?;
    let response = import_segments(
        project,
        request.source_file_path,
        source_file_name,
        source_language,
        target_language,
        format,
        segments,
    )?;

    Ok(TabularImportResponse {
        import_job: response.import_job,
        segments_created: response.segments_created,
        skipped_rows,
        trace: TabularImportTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

fn import_segments(
    project: crate::projects::ProjectRecord,
    source_file_path: String,
    source_file_name: String,
    source_language: String,
    target_language: String,
    format: &'static str,
    segments: Vec<SegmentImport>,
) -> Result<TxtImportResponse, ApiError> {
    let now = current_timestamp();
    let id_base = current_millis();
    let import_job = ImportJobRecord {
        id: format!("imp_{id_base}"),
        project_id: project.project_id.clone(),
        source_file_name: source_file_name.clone(),
        format,
        status: "completed",
        total_segments: segments.len(),
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    let total_segments = i64::try_from(import_job.total_segments)
        .map_err(|_| ApiError::internal("import segment count exceeds SQLite integer range"))?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let mut connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| ApiError::internal("failed to open project.db"))?;
    let transaction = connection
        .transaction()
        .map_err(|_| ApiError::internal("failed to start import transaction"))?;

    transaction
        .execute(
            "INSERT INTO import_jobs (
                id,
                project_id,
                source_file_name,
                source_file_path,
                format,
                status,
                total_segments,
                created_at,
                updated_at,
                error_message
            ) VALUES (?1, ?2, ?3, ?4, ?5, 'completed', ?6, ?7, ?8, NULL)",
            params![
                import_job.id,
                import_job.project_id,
                import_job.source_file_name,
                source_file_path,
                import_job.format,
                total_segments,
                import_job.created_at,
                import_job.updated_at
            ],
        )
        .map_err(|_| ApiError::internal("failed to insert import job"))?;

    let max_import_order = transaction
        .query_row(
            "SELECT COALESCE(MAX(import_order), 0) FROM segments WHERE project_id = ?1",
            params![&import_job.project_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segment order"))?;

    for (index, segment) in segments.iter().enumerate() {
        let segment_id = format!("seg_{id_base}_{}", index + 1);
        let import_order = max_import_order + index as i64 + 1;
        let result = transaction.execute(
            "INSERT INTO segments (
                id,
                project_id,
                import_job_id,
                stable_key,
                import_order,
                display_order,
                source_text,
                translated_text,
                source_language,
                target_language,
                segment_type,
                speaker_id,
                listener_id,
                mapping_status,
                translation_status,
                source_ref_json,
                created_at,
                updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, NULL, 'raw_imported', ?12, ?13, ?14, ?15)",
            params![
                segment_id,
                import_job.project_id,
                import_job.id,
                segment.stable_key,
                import_order,
                import_order,
                segment.source_text,
                segment.translated_text,
                source_language,
                target_language,
                segment.segment_type,
                segment.translation_status,
                segment.source_ref_json,
                now,
                now,
            ],
        );

        if let Err(error) = result {
            if is_constraint_violation(&error) {
                return Err(ApiError::conflict(
                    "duplicate_stable_key",
                    "import would create duplicate segment stable_key",
                ));
            }

            return Err(ApiError::internal("failed to insert imported segment"));
        }
    }

    transaction
        .commit()
        .map_err(|_| ApiError::internal("failed to commit import"))?;

    Ok(TxtImportResponse {
        import_job,
        segments_created: segments.len(),
    })
}

pub(crate) fn list_import_jobs(
    request: ImportJobListRequest,
) -> Result<ImportJobListResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;
    let total = connection
        .query_row(
            "SELECT COUNT(*) FROM import_jobs WHERE project_id = ?1",
            params![&project.project_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read import jobs"))?;
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                source_file_name,
                source_file_path,
                format,
                status,
                total_segments,
                created_at,
                updated_at,
                error_message
            FROM import_jobs
            WHERE project_id = ?1
            ORDER BY created_at DESC, rowid DESC
            LIMIT ?2 OFFSET ?3",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query import jobs"))?;
    let mut rows = statement
        .query(params![&project.project_id, request.limit, request.offset])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query import jobs"))?;
    let mut imports = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read import jobs"))?
    {
        imports.push(import_job_list_item_from_row(row)?);
    }

    Ok(ImportJobListResponse { imports, total })
}

fn import_job_list_item_from_row(row: &Row<'_>) -> Result<ImportJobListItem, ApiError> {
    Ok(ImportJobListItem {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        project_id: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        source_file_name: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        source_file_path: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        format: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        status: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        total_segments: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        created_at: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        updated_at: row.get(8).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
        error_message: row.get(9).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read import job")
        })?,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TxtSourceRef<'a> {
    format: &'static str,
    file_name: &'a str,
    file_path: &'a str,
    line_number: usize,
    source_text_hash: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SegmentImport {
    source_text: String,
    translated_text: Option<String>,
    translation_status: &'static str,
    stable_key: String,
    source_ref_json: String,
    segment_type: &'static str,
}

fn txt_segments_from_lines(
    text: &str,
    source_file_name: &str,
    source_file_path: &str,
    skip_empty_lines: bool,
) -> Result<Vec<SegmentImport>, ApiError> {
    let mut segments = Vec::new();

    for (index, line) in text.lines().enumerate() {
        if skip_empty_lines && line.trim().is_empty() {
            continue;
        }

        let line_number = index + 1;
        let source_text_hash = short_hash(line.as_bytes());
        let stable_key =
            format!("txt:{source_file_name}:line:{line_number}:hash:{source_text_hash}");
        let source_ref_json = serde_json::to_string(&TxtSourceRef {
            format: "txt",
            file_name: source_file_name,
            file_path: source_file_path,
            line_number,
            source_text_hash: &source_text_hash,
        })
        .map_err(|_| ApiError::internal("failed to build sourceRef JSON"))?;

        segments.push(SegmentImport {
            source_text: line.to_string(),
            translated_text: None,
            translation_status: "untranslated",
            stable_key,
            source_ref_json,
            segment_type: "unknown",
        });
    }

    Ok(segments)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MarkdownSourceRef<'a> {
    format: &'static str,
    file_name: &'a str,
    file_path: &'a str,
    block_type: &'static str,
    heading_level: Option<usize>,
    original_order: usize,
    start_line: usize,
    end_line: usize,
    source_text_hash: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct MarkdownBlock {
    block_type: &'static str,
    heading_level: Option<usize>,
    start_line: usize,
    end_line: usize,
    source_text: String,
    segment_type: &'static str,
}

fn markdown_segments_from_blocks(
    text: &str,
    source_file_name: &str,
    source_file_path: &str,
) -> Result<Vec<SegmentImport>, ApiError> {
    markdown_blocks(text)
        .into_iter()
        .enumerate()
        .map(|(index, block)| {
            let original_order = index + 1;
            let source_text_hash = short_hash(block.source_text.as_bytes());
            let stable_key = format!(
                "markdown:{source_file_name}:block:{original_order}:lines:{}-{}:hash:{source_text_hash}",
                block.start_line, block.end_line
            );
            let source_ref_json = serde_json::to_string(&MarkdownSourceRef {
                format: "markdown",
                file_name: source_file_name,
                file_path: source_file_path,
                block_type: block.block_type,
                heading_level: block.heading_level,
                original_order,
                start_line: block.start_line,
                end_line: block.end_line,
                source_text_hash: &source_text_hash,
            })
            .map_err(|_| ApiError::internal("failed to build sourceRef JSON"))?;

            Ok(SegmentImport {
                source_text: block.source_text,
                translated_text: None,
                translation_status: "untranslated",
                stable_key,
                source_ref_json,
                segment_type: block.segment_type,
            })
        })
        .collect()
}

fn markdown_blocks(text: &str) -> Vec<MarkdownBlock> {
    let lines = text.lines().collect::<Vec<_>>();
    let mut blocks = Vec::new();
    let mut index = 0;

    while index < lines.len() {
        if lines[index].trim().is_empty() {
            index += 1;
            continue;
        }

        let start_index = index;
        let line = lines[index];

        if let Some(fence_marker) = markdown_fence_marker(line) {
            index += 1;
            while index < lines.len() {
                if lines[index].trim_start().starts_with(fence_marker) {
                    index += 1;
                    break;
                }
                index += 1;
            }
            blocks.push(markdown_block(
                "code_fence",
                None,
                start_index,
                index,
                &lines,
                "system",
            ));
            continue;
        }

        if let Some(level) = markdown_heading_level(line) {
            index += 1;
            blocks.push(markdown_block(
                "heading",
                Some(level),
                start_index,
                index,
                &lines,
                "system",
            ));
            continue;
        }

        if is_markdown_blockquote(line) {
            index += 1;
            while index < lines.len() && is_markdown_blockquote(lines[index]) {
                index += 1;
            }
            blocks.push(markdown_block(
                "blockquote",
                None,
                start_index,
                index,
                &lines,
                "narration",
            ));
            continue;
        }

        if is_markdown_list_item(line) {
            index += 1;
            while index < lines.len() {
                let next_line = lines[index];
                if next_line.trim().is_empty()
                    || markdown_fence_marker(next_line).is_some()
                    || markdown_heading_level(next_line).is_some()
                    || is_markdown_blockquote(next_line)
                    || is_markdown_list_item(next_line)
                {
                    break;
                }
                index += 1;
            }
            blocks.push(markdown_block(
                "list_item",
                None,
                start_index,
                index,
                &lines,
                "narration",
            ));
            continue;
        }

        index += 1;
        while index < lines.len() {
            let next_line = lines[index];
            if next_line.trim().is_empty()
                || markdown_fence_marker(next_line).is_some()
                || markdown_heading_level(next_line).is_some()
                || is_markdown_blockquote(next_line)
                || is_markdown_list_item(next_line)
            {
                break;
            }
            index += 1;
        }
        blocks.push(markdown_block(
            "paragraph",
            None,
            start_index,
            index,
            &lines,
            "narration",
        ));
    }

    blocks
}

fn markdown_block(
    block_type: &'static str,
    heading_level: Option<usize>,
    start_index: usize,
    end_index: usize,
    lines: &[&str],
    segment_type: &'static str,
) -> MarkdownBlock {
    MarkdownBlock {
        block_type,
        heading_level,
        start_line: start_index + 1,
        end_line: end_index,
        source_text: lines[start_index..end_index].join("\n"),
        segment_type,
    }
}

fn markdown_heading_level(line: &str) -> Option<usize> {
    let trimmed = line.trim_start();
    let level = trimmed
        .chars()
        .take_while(|character| *character == '#')
        .count();

    if (1..=6).contains(&level)
        && trimmed
            .chars()
            .nth(level)
            .is_some_and(|character| character.is_whitespace())
    {
        Some(level)
    } else {
        None
    }
}

fn markdown_fence_marker(line: &str) -> Option<&'static str> {
    let trimmed = line.trim_start();

    if trimmed.starts_with("```") {
        Some("```")
    } else if trimmed.starts_with("~~~") {
        Some("~~~")
    } else {
        None
    }
}

fn is_markdown_blockquote(line: &str) -> bool {
    line.trim_start().starts_with('>')
}

fn is_markdown_list_item(line: &str) -> bool {
    let trimmed = line.trim_start();

    trimmed.starts_with("- ")
        || trimmed.starts_with("* ")
        || trimmed.starts_with("+ ")
        || ordered_list_marker_len(trimmed).is_some()
}

fn ordered_list_marker_len(line: &str) -> Option<usize> {
    let digit_count = line
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .count();

    if digit_count > 0
        && line.chars().nth(digit_count) == Some('.')
        && line
            .chars()
            .nth(digit_count + 1)
            .is_some_and(|character| character.is_whitespace())
    {
        Some(digit_count + 2)
    } else {
        None
    }
}

fn validate_markdown_file_name(source_file_name: &str) -> Result<(), ApiError> {
    let lower_name = source_file_name.to_ascii_lowercase();

    if lower_name.ends_with(".md") || lower_name.ends_with(".markdown") {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "Markdown import requires a .md or .markdown file",
        ))
    }
}

fn validate_po_file_name(source_file_name: &str) -> Result<(), ApiError> {
    if source_file_name.to_ascii_lowercase().ends_with(".po") {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "PO import requires a .po file",
        ))
    }
}

fn validate_xliff12_file_name(source_file_name: &str) -> Result<(), ApiError> {
    let lower_name = source_file_name.to_ascii_lowercase();

    if lower_name.ends_with(".xlf") || lower_name.ends_with(".xliff") {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "XLIFF 1.2 import requires a .xlf or .xliff file",
        ))
    }
}

fn validate_xliff20_file_name(source_file_name: &str) -> Result<(), ApiError> {
    let lower_name = source_file_name.to_ascii_lowercase();

    if lower_name.ends_with(".xlf") || lower_name.ends_with(".xliff") {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "XLIFF 2.0 import requires a .xlf or .xliff file",
        ))
    }
}

fn validate_tbx_file_name(source_file_name: &str) -> Result<(), ApiError> {
    if source_file_name.to_ascii_lowercase().ends_with(".tbx") {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "TBX import requires a .tbx file",
        ))
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct Xliff12ImportStats {
    skipped_empty_source: usize,
    skipped_unsupported_units: usize,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct Xliff20ImportStats {
    skipped_empty_source: usize,
    skipped_unsupported_units: usize,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct TbxImportStats {
    skipped_missing_source_term: usize,
    skipped_unsupported_entries: usize,
    fallback_language_pairs: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TbxGlossaryImport {
    source_term: String,
    target_term: Option<String>,
    category: Option<String>,
    note: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct TbxInsertStats {
    terms_created: usize,
    skipped_duplicate_terms: usize,
    skipped_unsupported_entries: usize,
}

struct XmlElement<'a> {
    attrs: Vec<(String, String)>,
    body: Option<BytesText<'a>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Xliff12SourceRef<'a> {
    format: &'static str,
    file_name: &'a str,
    file_path: &'a str,
    original: Option<&'a str>,
    source_language: Option<&'a str>,
    target_language: Option<&'a str>,
    datatype: Option<&'a str>,
    entry_index: usize,
    row_number: usize,
    external_id: &'a str,
    trans_unit_id: Option<&'a str>,
    resname: Option<&'a str>,
    approved: Option<&'a str>,
    note: Option<&'a str>,
    source_text_hash: &'a str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Xliff20SourceRef<'a> {
    format: &'static str,
    file_name: &'a str,
    file_path: &'a str,
    file_id: Option<&'a str>,
    original: Option<&'a str>,
    source_language: Option<&'a str>,
    target_language: Option<&'a str>,
    entry_index: usize,
    row_number: usize,
    external_id: &'a str,
    unit_id: Option<&'a str>,
    segment_index: usize,
    note: Option<&'a str>,
    source_text_hash: &'a str,
}

fn xliff12_segments_from_xml(
    xml: &str,
    source_file_name: &str,
    source_file_path: &str,
) -> Result<(Vec<SegmentImport>, Xliff12ImportStats), ApiError> {
    let root = xml_root(xml, &["xliff"])?;
    if xml_attr(&root, "version").as_deref() != Some("1.2") {
        return Err(xliff12_parse_error(
            "XLIFF document must use <xliff version=\"1.2\">",
        ));
    }

    let root_body = root.body.as_deref().unwrap_or_default();
    let mut segments = Vec::new();
    let mut stats = Xliff12ImportStats::default();
    let mut files = xml_reader(root_body);
    let mut entry_index = 0_usize;

    while let Some(file_tag) = next_xml_element(&mut files, "file")? {
        let Some(file_body) = file_tag.body.as_deref() else {
            stats.skipped_unsupported_units += 1;
            continue;
        };
        let file_original = xml_attr(&file_tag, "original");
        let file_source_language = xml_attr(&file_tag, "source-language");
        let file_target_language = xml_attr(&file_tag, "target-language");
        let file_datatype = xml_attr(&file_tag, "datatype");
        let mut units = xml_reader(file_body);

        while let Some(unit_tag) = next_xml_element(&mut units, "trans-unit")? {
            entry_index += 1;
            let Some(unit_body) = unit_tag.body.as_deref() else {
                stats.skipped_unsupported_units += 1;
                continue;
            };

            match xliff12_segment_from_unit(
                unit_body,
                &unit_tag,
                Xliff12FileAttrs {
                    original: file_original.as_deref(),
                    source_language: file_source_language.as_deref(),
                    target_language: file_target_language.as_deref(),
                    datatype: file_datatype.as_deref(),
                },
                entry_index,
                source_file_name,
                source_file_path,
            )? {
                Xliff12UnitResult::Segment(segment) => segments.push(segment),
                Xliff12UnitResult::EmptySource => stats.skipped_empty_source += 1,
                Xliff12UnitResult::Unsupported => stats.skipped_unsupported_units += 1,
            }
        }
    }

    Ok((segments, stats))
}

fn xliff20_segments_from_xml(
    xml: &str,
    source_file_name: &str,
    source_file_path: &str,
) -> Result<(Vec<SegmentImport>, Xliff20ImportStats), ApiError> {
    let root = xml_root(xml, &["xliff"])?;
    if xml_attr(&root, "version").as_deref() != Some("2.0") {
        return Err(xliff12_parse_error(
            "XLIFF document must use <xliff version=\"2.0\">",
        ));
    }

    let root_source_language = xml_attr(&root, "srcLang");
    let root_target_language = xml_attr(&root, "trgLang");
    let root_body = root.body.as_deref().unwrap_or_default();
    let mut segments = Vec::new();
    let mut stats = Xliff20ImportStats::default();
    let mut files = xml_reader(root_body);
    let mut entry_index = 0_usize;

    while let Some(file_tag) = next_xml_element(&mut files, "file")? {
        let Some(file_body) = file_tag.body.as_deref() else {
            stats.skipped_unsupported_units += 1;
            continue;
        };
        let file_id = xml_attr(&file_tag, "id");
        let file_original = xml_attr(&file_tag, "original");
        let file_source_language =
            xml_attr(&file_tag, "srcLang").or_else(|| root_source_language.clone());
        let file_target_language =
            xml_attr(&file_tag, "trgLang").or_else(|| root_target_language.clone());
        let mut units = xml_reader(file_body);

        while let Some(unit_tag) = next_xml_element(&mut units, "unit")? {
            let Some(unit_body) = unit_tag.body.as_deref() else {
                stats.skipped_unsupported_units += 1;
                continue;
            };
            let unit_notes = xliff20_note_text(unit_body)?;
            let mut unit_segments = xml_reader(unit_body);
            let mut segment_index = 0_usize;
            let mut found_segment = false;

            while let Some(segment_tag) = next_xml_element(&mut unit_segments, "segment")? {
                found_segment = true;
                segment_index += 1;
                entry_index += 1;
                let Some(segment_body) = segment_tag.body.as_deref() else {
                    stats.skipped_unsupported_units += 1;
                    continue;
                };

                match xliff20_segment_from_segment(
                    segment_body,
                    &unit_tag,
                    Xliff20FileAttrs {
                        file_id: file_id.as_deref(),
                        original: file_original.as_deref(),
                        source_language: file_source_language.as_deref(),
                        target_language: file_target_language.as_deref(),
                    },
                    entry_index,
                    segment_index,
                    unit_notes.as_deref(),
                    source_file_name,
                    source_file_path,
                )? {
                    Xliff20UnitResult::Segment(segment) => segments.push(segment),
                    Xliff20UnitResult::EmptySource => stats.skipped_empty_source += 1,
                    Xliff20UnitResult::Unsupported => stats.skipped_unsupported_units += 1,
                }
            }

            if !found_segment {
                stats.skipped_unsupported_units += 1;
            }
        }
    }

    Ok((segments, stats))
}

fn tbx_terms_from_xml(
    xml: &str,
    source_language: &str,
    target_language: &str,
) -> Result<(Vec<TbxGlossaryImport>, TbxImportStats), ApiError> {
    let root = xml_root(xml, &["tbx", "martif"])?;
    let root_body = root.body.as_deref().unwrap_or_default();
    let mut terms = Vec::new();
    let mut stats = TbxImportStats::default();
    let mut reader = xml_reader(root_body);

    while let Some(entry_tag) = next_xml_element(&mut reader, "termEntry")? {
        let Some(entry_body) = entry_tag.body.as_deref() else {
            stats.skipped_unsupported_entries += 1;
            continue;
        };

        match tbx_term_from_entry(entry_body, source_language, target_language)? {
            TbxEntryResult::Term(term) => terms.push(term),
            TbxEntryResult::MissingSource => stats.skipped_missing_source_term += 1,
            TbxEntryResult::Unsupported => stats.skipped_unsupported_entries += 1,
            TbxEntryResult::FallbackPair(term) => {
                stats.fallback_language_pairs += 1;
                terms.push(term);
            }
        }
    }

    Ok((terms, stats))
}

enum TbxEntryResult {
    Term(TbxGlossaryImport),
    FallbackPair(TbxGlossaryImport),
    MissingSource,
    Unsupported,
}

fn tbx_term_from_entry(
    entry_body: &str,
    source_language: &str,
    target_language: &str,
) -> Result<TbxEntryResult, ApiError> {
    let lang_sets = tbx_lang_sets(entry_body)?;
    if lang_sets.is_empty() {
        return Ok(TbxEntryResult::Unsupported);
    }

    let source_language = source_language.trim();
    let target_language = target_language.trim();
    let source_index = lang_sets.iter().position(|lang_set| {
        !source_language.is_empty() && lang_matches(lang_set.language.as_deref(), source_language)
    });
    let target_index = lang_sets.iter().position(|lang_set| {
        !target_language.is_empty() && lang_matches(lang_set.language.as_deref(), target_language)
    });
    let used_fallback = source_index.is_none() || target_index.is_none();
    let source_index = source_index.unwrap_or(0);
    let target_index = target_index
        .filter(|index| *index != source_index)
        .or_else(|| (0..lang_sets.len()).find(|index| *index != source_index));
    let Some(source_detail) = lang_sets.get(source_index) else {
        return Ok(TbxEntryResult::MissingSource);
    };
    let source_term = source_detail.term.trim();
    if source_term.is_empty() {
        return Ok(TbxEntryResult::MissingSource);
    }
    let target_term = target_index
        .and_then(|index| lang_sets.get(index))
        .map(|detail| detail.term.trim().to_string())
        .filter(|value| !value.is_empty());
    let category = first_non_empty(vec![
        tbx_descrip_text(entry_body, &["subjectField", "domain", "category"])?,
        source_detail.category.clone(),
        target_index
            .and_then(|index| lang_sets.get(index))
            .and_then(|detail| detail.category.clone()),
    ]);
    let note = tbx_note_text(
        entry_body,
        Some(source_detail),
        target_index.and_then(|index| lang_sets.get(index)),
    )?;
    let term = TbxGlossaryImport {
        source_term: source_term.to_string(),
        target_term,
        category,
        note,
    };

    if used_fallback {
        Ok(TbxEntryResult::FallbackPair(term))
    } else {
        Ok(TbxEntryResult::Term(term))
    }
}

struct TbxLangSet {
    language: Option<String>,
    term: String,
    category: Option<String>,
    note: Option<String>,
}

fn tbx_lang_sets(entry_body: &str) -> Result<Vec<TbxLangSet>, ApiError> {
    let mut lang_sets = Vec::new();
    let mut reader = xml_reader(entry_body);

    while let Some(lang_tag) = next_xml_element(&mut reader, "langSet")? {
        let Some(lang_body) = lang_tag.body.as_deref() else {
            continue;
        };
        let Some(term) = tbx_first_term_text(lang_body)? else {
            continue;
        };
        let term = term.trim().to_string();
        if term.is_empty() {
            continue;
        }

        lang_sets.push(TbxLangSet {
            language: xml_attr(&lang_tag, "lang"),
            term,
            category: tbx_descrip_text(lang_body, &["subjectField", "domain", "category"])?,
            note: tbx_descrip_text(lang_body, &["definition", "note"])?,
        });
    }

    Ok(lang_sets)
}

fn tbx_first_term_text(lang_body: &str) -> Result<Option<String>, ApiError> {
    let mut reader = xml_reader(lang_body);

    while let Some(tig_tag) = next_xml_element(&mut reader, "tig")? {
        let Some(tig_body) = tig_tag.body.as_deref() else {
            continue;
        };
        if let Some(term) = xml_child_text(tig_body, "term")?
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
        {
            return Ok(Some(term));
        }
    }

    Ok(None)
}

fn tbx_descrip_text(xml: &str, types: &[&str]) -> Result<Option<String>, ApiError> {
    let mut reader = xml_reader(xml);

    while let Some(tag) = next_xml_element(&mut reader, "descrip")? {
        let Some(body) = tag.body.as_deref() else {
            continue;
        };
        let descrip_type = xml_attr(&tag, "type").unwrap_or_default();
        if types
            .iter()
            .any(|allowed| descrip_type.eq_ignore_ascii_case(allowed))
        {
            let value = collect_xml_text(body)?.trim().to_string();
            if !value.is_empty() {
                return Ok(Some(value));
            }
        }
    }

    Ok(None)
}

fn tbx_note_text(
    entry_body: &str,
    source_detail: Option<&TbxLangSet>,
    target_detail: Option<&TbxLangSet>,
) -> Result<Option<String>, ApiError> {
    let mut notes = Vec::new();
    if let Some(note) = tbx_descrip_text(entry_body, &["definition", "note"])? {
        notes.push(note);
    }
    notes.extend(
        xml_child_texts(entry_body, "note")?
            .into_iter()
            .map(|note| note.trim().to_string())
            .filter(|note| !note.is_empty()),
    );
    if let Some(note) = source_detail.and_then(|detail| detail.note.clone()) {
        notes.push(note);
    }
    if let Some(note) = target_detail.and_then(|detail| detail.note.clone()) {
        notes.push(note);
    }
    notes.dedup();

    if notes.is_empty() {
        Ok(None)
    } else {
        Ok(Some(notes.join("\n")))
    }
}

fn lang_matches(candidate: Option<&str>, requested: &str) -> bool {
    let Some(candidate) = candidate else {
        return false;
    };
    let candidate = candidate.trim().to_ascii_lowercase();
    let requested = requested.trim().to_ascii_lowercase();

    candidate == requested
        || candidate
            .split(['-', '_'])
            .next()
            .is_some_and(|candidate_base| {
                requested
                    .split(['-', '_'])
                    .next()
                    .is_some_and(|requested_base| candidate_base == requested_base)
            })
}

fn first_non_empty(values: Vec<Option<String>>) -> Option<String> {
    values
        .into_iter()
        .flatten()
        .map(|value| value.trim().to_string())
        .find(|value| !value.is_empty())
}

fn insert_tbx_glossary_terms(
    project: ProjectRecord,
    terms: Vec<TbxGlossaryImport>,
    skipped_unsupported_entries: usize,
) -> Result<TbxInsertStats, ApiError> {
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| ApiError::internal("failed to open project.db"))?;
    let now = current_timestamp();
    let mut stats = TbxInsertStats {
        skipped_unsupported_entries,
        ..TbxInsertStats::default()
    };

    for term in terms {
        let source_term = term.source_term.trim().to_string();
        if source_term.is_empty() {
            stats.skipped_unsupported_entries += 1;
            continue;
        }
        let existing_count = connection
            .query_row(
                "SELECT COUNT(*) FROM glossary_terms WHERE project_id = ?1 AND source_term = ?2",
                params![&project.project_id, &source_term],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to check glossary terms")
            })?;
        if existing_count > 0 {
            stats.skipped_duplicate_terms += 1;
            continue;
        }
        let term_id = format!(
            "term_{}_{}",
            current_millis(),
            short_hash(source_term.as_bytes())
        );
        connection
            .execute(
                "INSERT INTO glossary_terms (
                    id,
                    project_id,
                    source_term,
                    target_term,
                    category,
                    note,
                    status,
                    created_at,
                    updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    &term_id,
                    &project.project_id,
                    &source_term,
                    &term.target_term,
                    &term.category,
                    &term.note,
                    "needs_review",
                    &now,
                    &now
                ],
            )
            .map_err(|error| {
                if is_constraint_violation(&error) {
                    ApiError::conflict("duplicate_glossary_term", "sourceTerm already exists")
                } else {
                    ApiError::internal("failed to import TBX glossary term")
                }
            })?;
        stats.terms_created += 1;
    }

    Ok(stats)
}

struct Xliff12FileAttrs<'a> {
    original: Option<&'a str>,
    source_language: Option<&'a str>,
    target_language: Option<&'a str>,
    datatype: Option<&'a str>,
}

struct Xliff20FileAttrs<'a> {
    file_id: Option<&'a str>,
    original: Option<&'a str>,
    source_language: Option<&'a str>,
    target_language: Option<&'a str>,
}

enum Xliff12UnitResult {
    Segment(SegmentImport),
    EmptySource,
    Unsupported,
}

enum Xliff20UnitResult {
    Segment(SegmentImport),
    EmptySource,
    Unsupported,
}

fn xliff12_segment_from_unit(
    unit_body: &str,
    unit_tag: &XmlElement<'_>,
    file_attrs: Xliff12FileAttrs<'_>,
    entry_index: usize,
    source_file_name: &str,
    source_file_path: &str,
) -> Result<Xliff12UnitResult, ApiError> {
    let Some(source_text) = xml_child_text(unit_body, "source")? else {
        return Ok(Xliff12UnitResult::Unsupported);
    };

    if source_text.trim().is_empty() {
        return Ok(Xliff12UnitResult::EmptySource);
    }

    let translated_text = xml_child_text(unit_body, "target")?
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let has_translated_text = translated_text.is_some();
    let notes = xml_child_texts(unit_body, "note")?
        .into_iter()
        .map(|note| note.trim().to_string())
        .filter(|note| !note.is_empty())
        .collect::<Vec<_>>();
    let note = if notes.is_empty() {
        None
    } else {
        Some(notes.join("\n"))
    };
    let trans_unit_id = xml_attr(unit_tag, "id");
    let external_id = trans_unit_id.clone().unwrap_or_else(|| {
        format!(
            "xliff12_{}",
            short_hash(format!("{source_file_name}:{entry_index}:{source_text}").as_bytes())
        )
    });
    let source_text_hash = short_hash(source_text.as_bytes());
    let stable_key = format!(
        "xliff12:{source_file_name}:unit:{entry_index}:external:{external_id}:hash:{source_text_hash}"
    );
    let source_ref_json = serde_json::to_string(&Xliff12SourceRef {
        format: "xliff_1_2",
        file_name: source_file_name,
        file_path: source_file_path,
        original: file_attrs.original,
        source_language: file_attrs.source_language,
        target_language: file_attrs.target_language,
        datatype: file_attrs.datatype,
        entry_index,
        row_number: entry_index,
        external_id: &external_id,
        trans_unit_id: trans_unit_id.as_deref(),
        resname: xml_attr(unit_tag, "resname").as_deref(),
        approved: xml_attr(unit_tag, "approved").as_deref(),
        note: note.as_deref(),
        source_text_hash: &source_text_hash,
    })
    .map_err(|_| ApiError::internal("failed to build sourceRef JSON"))?;

    Ok(Xliff12UnitResult::Segment(SegmentImport {
        source_text,
        translated_text,
        translation_status: if has_translated_text {
            "needs_review"
        } else {
            "untranslated"
        },
        stable_key,
        source_ref_json,
        segment_type: "system",
    }))
}

fn xliff20_segment_from_segment(
    segment_body: &str,
    unit_tag: &XmlElement<'_>,
    file_attrs: Xliff20FileAttrs<'_>,
    entry_index: usize,
    segment_index: usize,
    note: Option<&str>,
    source_file_name: &str,
    source_file_path: &str,
) -> Result<Xliff20UnitResult, ApiError> {
    let Some(source_text) = xml_child_text(segment_body, "source")? else {
        return Ok(Xliff20UnitResult::Unsupported);
    };

    if source_text.trim().is_empty() {
        return Ok(Xliff20UnitResult::EmptySource);
    }

    let translated_text = xml_child_text(segment_body, "target")?
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let has_translated_text = translated_text.is_some();
    let unit_id = xml_attr(unit_tag, "id");
    let external_id = unit_id.clone().unwrap_or_else(|| {
        format!(
            "xliff20_{}",
            short_hash(
                format!("{source_file_name}:{entry_index}:{segment_index}:{source_text}")
                    .as_bytes()
            )
        )
    });
    let source_text_hash = short_hash(source_text.as_bytes());
    let stable_key = format!(
        "xliff20:{source_file_name}:unit:{entry_index}:segment:{segment_index}:external:{external_id}:hash:{source_text_hash}"
    );
    let source_ref_json = serde_json::to_string(&Xliff20SourceRef {
        format: "xliff_2_0",
        file_name: source_file_name,
        file_path: source_file_path,
        file_id: file_attrs.file_id,
        original: file_attrs.original,
        source_language: file_attrs.source_language,
        target_language: file_attrs.target_language,
        entry_index,
        row_number: entry_index,
        external_id: &external_id,
        unit_id: unit_id.as_deref(),
        segment_index,
        note,
        source_text_hash: &source_text_hash,
    })
    .map_err(|_| ApiError::internal("failed to build sourceRef JSON"))?;

    Ok(Xliff20UnitResult::Segment(SegmentImport {
        source_text,
        translated_text,
        translation_status: if has_translated_text {
            "needs_review"
        } else {
            "untranslated"
        },
        stable_key,
        source_ref_json,
        segment_type: "system",
    }))
}

fn xliff20_note_text(unit_body: &str) -> Result<Option<String>, ApiError> {
    let notes = xml_child_texts(unit_body, "note")?
        .into_iter()
        .map(|note| note.trim().to_string())
        .filter(|note| !note.is_empty())
        .collect::<Vec<_>>();

    if notes.is_empty() {
        Ok(None)
    } else {
        Ok(Some(notes.join("\n")))
    }
}

fn xml_error() -> ApiError {
    // Parser diagnostics can quote arbitrary source text.
    ApiError::bad_request("import_parse_failed", "invalid or unsupported XML")
}

fn xml_reader(xml: &str) -> Reader<&[u8]> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().enable_all_checks(true);
    reader
}

fn xml_attributes(start: &BytesStart<'_>) -> Result<Vec<(String, String)>, ApiError> {
    let mut attrs = Vec::new();
    for (index, attr) in start.attributes().enumerate() {
        if index >= 256 {
            return Err(import_limit());
        }
        let attr = attr.map_err(|_| xml_error())?;
        if attr.value.contains('<') {
            return Err(xml_error());
        }
        let value = attr
            .normalized_value(XmlVersion::Implicit1_0)
            .map_err(|_| xml_error())?;
        if !attr.key.as_ref().starts_with("xmlns:") {
            attrs.push((
                attr.key.local_name().as_ref().to_string(),
                value.into_owned(),
            ));
        }
    }
    Ok(attrs)
}

fn xml_reference(reference: &BytesRef<'_>) -> Result<char, ApiError> {
    if let Some(value) = reference.resolve_char_ref().map_err(|_| xml_error())? {
        return Ok(value);
    }
    quick_xml::escape::resolve_xml_entity(reference)
        .and_then(|value| value.chars().next())
        .ok_or_else(xml_error)
}

// Validate the entire document before selecting records. Even skipped units,
// non-text metadata and trailing data must obey the same XML safety rules.
fn xml_root<'a>(xml: &'a str, allowed: &[&str]) -> Result<XmlElement<'a>, ApiError> {
    let mut reader = xml_reader(xml);
    let mut depth = 0usize;
    let mut root = None;
    let mut first = true;
    loop {
        let event = reader.read_event().map_err(|_| xml_error())?;
        match &event {
            Event::Start(start) | Event::Empty(start) => {
                if depth == 0 {
                    if root.is_some() {
                        return Err(xml_error());
                    }
                    root = Some(
                        allowed
                            .iter()
                            .copied()
                            .find(|&name| name == start.local_name().as_ref())
                            .ok_or_else(xml_error)?,
                    );
                }
                if depth >= 256 {
                    return Err(import_limit());
                }
                xml_attributes(start)?;
                if matches!(event, Event::Start(_)) {
                    depth += 1;
                }
            }
            Event::End(_) => depth = depth.checked_sub(1).ok_or_else(xml_error)?,
            Event::DocType(_) => {
                return Err(ApiError::bad_request(
                    "import_parse_failed",
                    "XML import rejects DOCTYPE and external entity declarations",
                ))
            }
            Event::Decl(declaration) => {
                if !first {
                    return Err(xml_error());
                }
                declaration.xml_version().map_err(|_| xml_error())?;
            }
            Event::Text(text) if depth == 0 && !text.trim().is_empty() => return Err(xml_error()),
            Event::CData(_) | Event::GeneralRef(_) if depth == 0 => return Err(xml_error()),
            Event::GeneralRef(reference) => {
                xml_reference(reference)?;
            }
            Event::Eof => break,
            _ => {}
        }
        first = false;
    }
    if depth != 0 {
        return Err(xml_error());
    }
    next_xml_element(&mut xml_reader(xml), root.ok_or_else(xml_error)?)?.ok_or_else(xml_error)
}

// read_text returns the original inner XML up to the matching end event.
// Nested readers can traverse wrappers without interpreting CDATA or comments as tags.
fn next_xml_element<'a>(
    reader: &mut Reader<&'a [u8]>,
    name: &str,
) -> Result<Option<XmlElement<'a>>, ApiError> {
    loop {
        let event = reader.read_event().map_err(|_| xml_error())?;
        match &event {
            Event::Start(tag) | Event::Empty(tag) if tag.local_name().as_ref() == name => {
                let attrs = xml_attributes(tag)?;
                let body = if matches!(event, Event::Empty(_)) {
                    None
                } else {
                    Some(reader.read_text(tag.name()).map_err(|_| xml_error())?)
                };
                return Ok(Some(XmlElement { attrs, body }));
            }
            Event::DocType(_) => return Err(xml_error()),
            Event::Eof => return Ok(None),
            _ => {}
        }
    }
}

fn xml_child_text(xml: &str, name: &str) -> Result<Option<String>, ApiError> {
    next_xml_element(&mut xml_reader(xml), name)?
        .map(|tag| collect_xml_text(tag.body.as_deref().unwrap_or_default()))
        .transpose()
}

fn xml_child_texts(xml: &str, name: &str) -> Result<Vec<String>, ApiError> {
    let mut reader = xml_reader(xml);
    let mut values = Vec::new();
    while let Some(tag) = next_xml_element(&mut reader, name)? {
        values.push(collect_xml_text(tag.body.as_deref().unwrap_or_default())?);
    }
    Ok(values)
}

fn collect_xml_text(xml: &str) -> Result<String, ApiError> {
    let mut reader = xml_reader(xml);
    let mut output = String::new();
    loop {
        match reader.read_event().map_err(|_| xml_error())? {
            Event::Text(text) => output.push_str(&text),
            Event::CData(data) => output.push_str(&data),
            Event::GeneralRef(reference) => output.push(xml_reference(&reference)?),
            Event::DocType(_) => return Err(xml_error()),
            Event::Eof => return Ok(output),
            _ => {}
        }
    }
}

fn xml_attr(tag: &XmlElement<'_>, key: &str) -> Option<String> {
    tag.attrs
        .iter()
        .find(|(attr_key, _)| attr_key == key)
        .map(|(_, value)| value.clone())
        .filter(|value| !value.is_empty())
}

fn xliff12_parse_error(message: &str) -> ApiError {
    ApiError::bad_request("import_parse_failed", message)
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct PoImportStats {
    skipped_header_entries: usize,
    skipped_obsolete_entries: usize,
    skipped_plural_entries: usize,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct PoEntryDraft {
    msgctxt: Option<String>,
    msgid: Option<String>,
    msgstr: Option<String>,
    msgid_plural: Option<String>,
    plural_msgstr_count: usize,
    translator_comments: Vec<String>,
    extracted_comments: Vec<String>,
    references: Vec<String>,
    flags: Vec<String>,
    obsolete: bool,
    current_field: Option<PoField>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PoField {
    Msgctxt,
    Msgid,
    Msgstr,
    MsgidPlural,
    PluralMsgstr,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PoSourceRef<'a> {
    format: &'static str,
    file_name: &'a str,
    file_path: &'a str,
    entry_index: usize,
    row_number: usize,
    external_id: &'a str,
    msgctxt: Option<&'a str>,
    references: &'a [String],
    flags: &'a [String],
    translator_comments: &'a [String],
    extracted_comments: &'a [String],
    source_text_hash: &'a str,
}

fn po_segments_from_entries(
    text: &str,
    source_file_name: &str,
    source_file_path: &str,
) -> Result<(Vec<SegmentImport>, PoImportStats), ApiError> {
    let mut segments = Vec::new();
    let mut stats = PoImportStats::default();
    let mut draft = PoEntryDraft::default();
    let mut entry_index = 0_usize;

    for (line_index, raw_line) in text.lines().enumerate() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if line.trim().is_empty() {
            if draft.has_content() {
                entry_index += 1;
                if let Some(segment) = po_segment_from_draft(
                    draft,
                    entry_index,
                    source_file_name,
                    source_file_path,
                    &mut stats,
                )? {
                    segments.push(segment);
                }
                draft = PoEntryDraft::default();
            }
            continue;
        }

        parse_po_line(line, line_index + 1, &mut draft)?;
    }

    if draft.has_content() {
        entry_index += 1;
        if let Some(segment) = po_segment_from_draft(
            draft,
            entry_index,
            source_file_name,
            source_file_path,
            &mut stats,
        )? {
            segments.push(segment);
        }
    }

    Ok((segments, stats))
}

impl PoEntryDraft {
    fn has_content(&self) -> bool {
        self.msgctxt.is_some()
            || self.msgid.is_some()
            || self.msgstr.is_some()
            || self.msgid_plural.is_some()
            || self.plural_msgstr_count > 0
            || self.obsolete
            || !self.translator_comments.is_empty()
            || !self.extracted_comments.is_empty()
            || !self.references.is_empty()
            || !self.flags.is_empty()
    }

    fn append_to_current_field(
        &mut self,
        value: String,
        line_number: usize,
    ) -> Result<(), ApiError> {
        match self.current_field {
            Some(PoField::Msgctxt) => append_po_value(&mut self.msgctxt, value),
            Some(PoField::Msgid) => append_po_value(&mut self.msgid, value),
            Some(PoField::Msgstr) => append_po_value(&mut self.msgstr, value),
            Some(PoField::MsgidPlural) => append_po_value(&mut self.msgid_plural, value),
            Some(PoField::PluralMsgstr) => Ok(()),
            None => Err(po_parse_error(&format!(
                "PO line {line_number} has a string continuation without a field"
            ))),
        }
    }
}

fn append_po_value(target: &mut Option<String>, value: String) -> Result<(), ApiError> {
    let target = target
        .as_mut()
        .ok_or_else(|| po_parse_error("PO string continuation target is missing"))?;
    target.push_str(&value);
    Ok(())
}

fn parse_po_line(line: &str, line_number: usize, draft: &mut PoEntryDraft) -> Result<(), ApiError> {
    if let Some(rest) = line.strip_prefix("#~") {
        draft.obsolete = true;
        let stripped = rest.trim_start();
        if stripped.starts_with('"')
            || stripped.starts_with("msgctxt ")
            || stripped.starts_with("msgid ")
            || stripped.starts_with("msgid_plural ")
            || stripped.starts_with("msgstr")
        {
            let _ = parse_po_statement(stripped, line_number, draft);
        }
        return Ok(());
    }

    if line.starts_with('#') {
        parse_po_comment(line, draft);
        draft.current_field = None;
        return Ok(());
    }

    if line.trim_start().starts_with('"') {
        let value = parse_po_quoted_line(line.trim_start(), line_number)?;
        return draft.append_to_current_field(value, line_number);
    }

    parse_po_statement(line.trim_start(), line_number, draft)
}

fn parse_po_comment(line: &str, draft: &mut PoEntryDraft) {
    if let Some(rest) = line.strip_prefix("#.") {
        let comment = rest.trim().to_string();
        if !comment.is_empty() {
            draft.extracted_comments.push(comment);
        }
    } else if let Some(rest) = line.strip_prefix("#:") {
        draft.references.extend(
            rest.split_whitespace()
                .map(str::trim)
                .filter(|reference| !reference.is_empty())
                .map(ToString::to_string),
        );
    } else if let Some(rest) = line.strip_prefix("#,") {
        draft.flags.extend(
            rest.split(',')
                .map(str::trim)
                .filter(|flag| !flag.is_empty())
                .map(ToString::to_string),
        );
    } else if let Some(rest) = line.strip_prefix("# ") {
        let comment = rest.trim().to_string();
        if !comment.is_empty() {
            draft.translator_comments.push(comment);
        }
    } else if line == "#" {
        // Blank translator comments are harmless and do not need metadata.
    }
}

fn parse_po_statement(
    line: &str,
    line_number: usize,
    draft: &mut PoEntryDraft,
) -> Result<(), ApiError> {
    if let Some(rest) = line.strip_prefix("msgctxt ") {
        draft.msgctxt = Some(parse_po_quoted_line(rest.trim_start(), line_number)?);
        draft.current_field = Some(PoField::Msgctxt);
    } else if let Some(rest) = line.strip_prefix("msgid_plural ") {
        draft.msgid_plural = Some(parse_po_quoted_line(rest.trim_start(), line_number)?);
        draft.current_field = Some(PoField::MsgidPlural);
    } else if let Some(rest) = line.strip_prefix("msgid ") {
        draft.msgid = Some(parse_po_quoted_line(rest.trim_start(), line_number)?);
        draft.current_field = Some(PoField::Msgid);
    } else if line.starts_with("msgstr[") {
        let Some((_, rest)) = line.split_once(']') else {
            return Err(po_parse_error(&format!(
                "PO line {line_number} has malformed plural msgstr"
            )));
        };
        draft.plural_msgstr_count += 1;
        parse_po_quoted_line(rest.trim_start(), line_number)?;
        draft.current_field = Some(PoField::PluralMsgstr);
    } else if let Some(rest) = line.strip_prefix("msgstr ") {
        draft.msgstr = Some(parse_po_quoted_line(rest.trim_start(), line_number)?);
        draft.current_field = Some(PoField::Msgstr);
    } else {
        return Err(po_parse_error(&format!(
            "PO line {line_number} is not a supported gettext field"
        )));
    }

    Ok(())
}

fn parse_po_quoted_line(line: &str, line_number: usize) -> Result<String, ApiError> {
    if !line.starts_with('"') {
        return Err(po_parse_error(&format!(
            "PO line {line_number} must contain a quoted string"
        )));
    }

    let mut escaped = false;
    let mut closed = false;
    let mut raw = String::new();
    let mut tail = "";
    let mut chars = line[1..].char_indices().peekable();

    while let Some((index, character)) = chars.next() {
        if escaped {
            raw.push('\\');
            raw.push(character);
            escaped = false;
            continue;
        }

        if character == '\\' {
            escaped = true;
            continue;
        }

        if character == '"' {
            let close_index = index + 2;
            tail = &line[close_index..];
            closed = true;
            break;
        }

        raw.push(character);
    }

    if escaped {
        raw.push('\\');
    }

    if !closed {
        return Err(po_parse_error(&format!(
            "PO line {line_number} has an unclosed quoted string"
        )));
    }

    if !tail.trim().is_empty() {
        return Err(po_parse_error(&format!(
            "PO line {line_number} has unexpected text after quoted string"
        )));
    }

    po_unescape(&raw, line_number)
}

fn po_unescape(value: &str, line_number: usize) -> Result<String, ApiError> {
    let mut result = String::new();
    let mut chars = value.chars();

    while let Some(character) = chars.next() {
        if character != '\\' {
            result.push(character);
            continue;
        }

        let Some(escaped) = chars.next() else {
            return Err(po_parse_error(&format!(
                "PO line {line_number} has a dangling escape"
            )));
        };
        match escaped {
            'n' => result.push('\n'),
            'r' => result.push('\r'),
            't' => result.push('\t'),
            '"' => result.push('"'),
            '\\' => result.push('\\'),
            other => {
                result.push('\\');
                result.push(other);
            }
        }
    }

    Ok(result)
}

fn po_segment_from_draft(
    draft: PoEntryDraft,
    entry_index: usize,
    source_file_name: &str,
    source_file_path: &str,
    stats: &mut PoImportStats,
) -> Result<Option<SegmentImport>, ApiError> {
    if draft.obsolete {
        stats.skipped_obsolete_entries += 1;
        return Ok(None);
    }

    let Some(msgid) = draft.msgid else {
        return Err(po_parse_error("PO entry is missing msgid"));
    };

    if draft.msgid_plural.is_some() || draft.plural_msgstr_count > 0 {
        stats.skipped_plural_entries += 1;
        return Ok(None);
    }

    if msgid.is_empty() {
        stats.skipped_header_entries += 1;
        return Ok(None);
    }

    let translated_text = draft
        .msgstr
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let has_translated_text = translated_text.is_some();
    let context = draft.msgctxt.as_deref().unwrap_or("");
    let external_id_seed = format!("{context}\u{1f}{msgid}");
    let external_id = format!("po_{}", short_hash(external_id_seed.as_bytes()));
    let source_text_hash = short_hash(msgid.as_bytes());
    let stable_key = format!(
        "po:{source_file_name}:entry:{entry_index}:external:{external_id}:hash:{source_text_hash}"
    );
    let source_ref_json = serde_json::to_string(&PoSourceRef {
        format: "po",
        file_name: source_file_name,
        file_path: source_file_path,
        entry_index,
        row_number: entry_index,
        external_id: &external_id,
        msgctxt: draft.msgctxt.as_deref(),
        references: &draft.references,
        flags: &draft.flags,
        translator_comments: &draft.translator_comments,
        extracted_comments: &draft.extracted_comments,
        source_text_hash: &source_text_hash,
    })
    .map_err(|_| ApiError::internal("failed to build sourceRef JSON"))?;

    Ok(Some(SegmentImport {
        source_text: msgid,
        translated_text,
        translation_status: if has_translated_text {
            "needs_review"
        } else {
            "untranslated"
        },
        stable_key,
        source_ref_json,
        segment_type: "system",
    }))
}

fn po_parse_error(message: &str) -> ApiError {
    ApiError::bad_request("import_parse_failed", message)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TabularSourceRef<'a> {
    format: &'static str,
    file_name: &'a str,
    file_path: &'a str,
    row_number: usize,
    original_order: usize,
    external_id: Option<&'a str>,
    mapped_columns: TabularMappedColumns,
    speaker_label: Option<&'a str>,
    listener_label: Option<&'a str>,
    context_note: Option<&'a str>,
    imported_status: Option<&'a str>,
    source_text_hash: &'a str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TabularMappedColumns {
    source_text: String,
    translated_text: Option<String>,
    external_id: Option<String>,
    speaker: Option<String>,
    listener: Option<String>,
    context: Option<String>,
    segment_type: Option<String>,
    status: Option<String>,
}

const MAX_IMPORT_BYTES: u64 = 32 * 1024 * 1024;
const MAX_TABULAR_ROWS: usize = 100_000;
const MAX_TABULAR_COLUMNS: usize = 1024;
const MAX_TABULAR_FIELD_BYTES: usize = 1024 * 1024;
const MAX_TABULAR_CELLS: usize = 1_000_000;
const MAX_MAPPED_BYTES: usize = 64 * 1024 * 1024;

#[test]
fn xml_records_ignore_non_element_content() {
    let xlf = r#"<xliff version="1.2"><file><body>
      <!-- <trans-unit id="comment"><source>hidden</source></trans-unit> -->
      <![CDATA[<trans-unit id="cdata"><source>literal</source></trans-unit>]]>
      <trans-unit id="visible"><!-- <source>ignored</source> -->
        <source>one <!-- </source> --><![CDATA[<two>&amp;</source>]]> &amp; <g>three</g></source>
        <target><![CDATA[<target>literal</target>]]></target>
      </trans-unit></body></file></xliff>"#;
    let (rows, stats) = xliff12_segments_from_xml(xlf, "test.xlf", "test.xlf").unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(stats, Xliff12ImportStats::default());
    assert_eq!(rows[0].source_text, "one <two>&amp;</source> & three");
    assert_eq!(
        rows[0].translated_text.as_deref(),
        Some("<target>literal</target>")
    );
    assert_eq!(rows[0].translation_status, "needs_review");
    let reference: serde_json::Value = serde_json::from_str(&rows[0].source_ref_json).unwrap();
    assert_eq!(reference["entryIndex"], 1);
    assert_eq!(reference["transUnitId"], "visible");
}

#[test]
fn xml_records_preserve_xliff20_namespaces_and_notes() {
    let xlf = r#"<x:xliff xmlns:x="urn:oasis:names:tc:xliff:document:2.0" version="2.0">
      <x:file id="f"><x:unit id="u&amp;1">
        <?test <segment><source>hidden</source></segment> ?>
        <!-- <note>ignored</note> -->
        <x:notes><x:note><![CDATA[<segment><source>literal</source></segment>]]></x:note></x:notes>
        <x:segment><x:source>A&#x42;</x:source><!-- <target>ignored</target> --></x:segment>
      </x:unit></x:file></x:xliff>"#;
    let (rows, stats) = xliff20_segments_from_xml(xlf, "test.xlf", "test.xlf").unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(stats, Xliff20ImportStats::default());
    assert_eq!(rows[0].source_text, "AB");
    assert!(rows[0].translated_text.is_none());
    let reference: serde_json::Value = serde_json::from_str(&rows[0].source_ref_json).unwrap();
    assert_eq!(reference["unitId"], "u&1");
    assert_eq!(reference["segmentIndex"], 1);
    assert_eq!(
        reference["note"],
        "<segment><source>literal</source></segment>"
    );
}

#[test]
fn xml_records_ignore_tbx_comment_and_cdata_markup() {
    let tbx = r#"<martif><text><body>
      <!-- <termEntry><langSet xml:lang="ja"><tig><term>hidden</term></tig></langSet></termEntry> -->
      <![CDATA[<termEntry/>]]>
      <termEntry><langSet xml:lang="ja"><tig><!-- <term>ignored</term> -->
        <term><![CDATA[<one>]]></term></tig></langSet>
        <langSet xml:lang="en"><tig><term>two</term></tig></langSet>
      </termEntry></body></text></martif>"#;
    let (terms, stats) = tbx_terms_from_xml(tbx, "ja", "en").unwrap();
    assert_eq!(terms.len(), 1);
    assert_eq!(stats, TbxImportStats::default());
    assert_eq!(terms[0].source_term, "<one>");
    assert_eq!(terms[0].target_term.as_deref(), Some("two"));
}

#[test]
fn xml_entities_stop_at_malformed_references() {
    assert_eq!(collect_xml_text("a&amp;&#x41;&#66;").unwrap(), "a&AB");
    assert!(collect_xml_text("a&b&amp;").is_err());
    assert!(xml_root(r#"<unit id="bad&"/>"#, &["unit"]).is_err());
    assert!(collect_xml_text(&"&".repeat(100_000)).is_err());
}

#[test]
fn xml_import_validates_skipped_content_and_rejects_malformed_documents() {
    for invalid in [
        "<tbx><!-- private fixture</tbx>",
        "<tbx><![CDATA[private fixture</tbx>",
        "<tbx><ignored>&private;</ignored></tbx>",
        "<tbx><ignored attr='private&'/></tbx>",
        "<tbx><ignored></tbx>",
        "<tbx/><tbx/>",
        "<tbx/>private trailing data",
        "<!ENTITY private 'test'><tbx/>",
        "<!DOCTYPE tbx><tbx/>",
    ] {
        let error = tbx_terms_from_xml(invalid, "ja", "en").unwrap_err();
        assert_eq!(error.code, "import_parse_failed");
        assert!(!error.message.contains("private"));
    }
    let deep = format!("<tbx>{}{}</tbx>", "<a>".repeat(256), "</a>".repeat(256));
    assert_eq!(
        tbx_terms_from_xml(&deep, "ja", "en").unwrap_err().code,
        "import_limit_exceeded"
    );
}

#[test]
fn preview_keeps_only_samples_but_checks_the_entire_input() {
    let path =
        std::env::temp_dir().join(format!("milfiyu_preview_{}.csv", crate::current_millis()));
    fs::write(
        &path,
        "\u{feff}a,b\r\n\"one\r\ntwo\",x\r\n2\n3\n4\n5\n6,7,8",
    )
    .unwrap();
    let parsed = read_tabular_records(&path, ',', 6).unwrap();
    assert_eq!((parsed.rows.len(), parsed.total, parsed.width), (6, 7, 3));
    let preview = tabular_preview_from_records(parsed, "csv", "sample.csv".into(), true);
    assert_eq!(preview.total_data_rows, 6);
    assert_eq!(preview.sample_rows[0].cells[0], "one\r\ntwo");
    assert_eq!(preview.columns[0].name, "a");
    for body in [
        format!("1\n2\n3\n4\n5\n{}", "\t".repeat(MAX_TABULAR_COLUMNS)),
        "x".repeat(MAX_TABULAR_FIELD_BYTES + 1),
        "x\n".repeat(MAX_TABULAR_ROWS + 1),
    ] {
        fs::write(&path, body).unwrap();
        assert_eq!(
            read_tabular_records(&path, '\t', 5).err().unwrap().code,
            "import_limit_exceeded"
        );
    }
    fs::File::create(&path)
        .unwrap()
        .set_len(MAX_IMPORT_BYTES + 1)
        .unwrap();
    assert!(read_xml_source(&path).is_err());
    assert!(read_tabular_records(&path, ',', 5).is_err());
    fs::remove_file(path).unwrap();
}

fn import_limit() -> ApiError {
    ApiError::bad_request(
        "import_limit_exceeded",
        "source exceeds import size or record limits",
    )
}

fn source_read_error(error: std::io::Error) -> ApiError {
    if error.kind() == std::io::ErrorKind::InvalidData {
        ApiError::bad_request("invalid_utf8", "sourceFilePath must be UTF-8 text")
    } else {
        ApiError::bad_request("source_file_unreadable", "failed to read sourceFilePath")
    }
}

fn limited_source(path: &std::path::Path) -> Result<std::io::Take<BufReader<fs::File>>, ApiError> {
    let file = fs::File::open(path).map_err(source_read_error)?;
    if file.metadata().map_err(source_read_error)?.len() > MAX_IMPORT_BYTES {
        return Err(import_limit());
    }
    Ok(BufReader::new(file).take(MAX_IMPORT_BYTES + 1))
}

fn read_xml_source(path: &std::path::Path) -> Result<String, ApiError> {
    let mut input = limited_source(path)?;
    let mut text = String::new();
    input.read_to_string(&mut text).map_err(source_read_error)?;
    if input.limit() == 0 {
        return Err(import_limit());
    }
    if text.starts_with(UTF8_BOM) {
        text.remove(0);
    }
    Ok(text)
}

#[derive(Default)]
struct TabularRecords {
    rows: Vec<Vec<String>>,
    total: usize,
    width: usize,
    cells: usize,
}

impl TabularRecords {
    fn push(&mut self, row: Vec<String>, retain: usize) -> Result<(), ApiError> {
        self.total += 1;
        self.width = self.width.max(row.len());
        self.cells += row.len();
        if self.total > MAX_TABULAR_ROWS || self.cells > MAX_TABULAR_CELLS {
            return Err(import_limit());
        }
        if self.rows.len() < retain {
            self.rows.push(row);
        }
        Ok(())
    }
}

fn read_tabular_records(
    path: &std::path::Path,
    delimiter: char,
    retain: usize,
) -> Result<TabularRecords, ApiError> {
    let mut input = limited_source(path)?;
    let mut records = TabularRecords::default();
    let mut record = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut first = true;
    let mut line = String::new();
    loop {
        line.clear();
        if input.read_line(&mut line).map_err(source_read_error)? == 0 {
            break;
        }
        if input.limit() == 0 {
            return Err(import_limit());
        }
        let text = if first {
            line.strip_prefix(UTF8_BOM).unwrap_or(&line)
        } else {
            &line
        };
        first = false;
        let mut chars = text.chars().peekable();
        while let Some(character) = chars.next() {
            if in_quotes {
                if character == '"' {
                    if chars.peek() == Some(&'"') {
                        field.push('"');
                        chars.next();
                    } else {
                        in_quotes = false;
                    }
                } else {
                    field.push(character);
                }
            } else if character == '"' && field.is_empty() {
                in_quotes = true;
            } else if character == delimiter {
                record.push(std::mem::take(&mut field));
                if record.len() >= MAX_TABULAR_COLUMNS {
                    return Err(import_limit());
                }
            } else if matches!(character, '\r' | '\n') {
                if character == '\r' && chars.peek() == Some(&'\n') {
                    chars.next();
                }
                record.push(std::mem::take(&mut field));
                records.push(std::mem::take(&mut record), retain)?;
            } else {
                field.push(character);
            }
            if field.len() > MAX_TABULAR_FIELD_BYTES {
                return Err(import_limit());
            }
        }
    }
    if in_quotes {
        return Err(ApiError::bad_request(
            "import_parse_failed",
            "tabular import has an unclosed quoted field",
        ));
    }
    if !field.is_empty() || !record.is_empty() {
        record.push(field);
        records.push(record, retain)?;
    }
    Ok(records)
}

fn tabular_preview_from_records(
    parsed: TabularRecords,
    format: &'static str,
    source_file_name: String,
    has_header: bool,
) -> TabularImportPreviewResponse {
    let records = parsed.rows;
    let header = if has_header { records.first() } else { None };
    let max_columns = parsed.width;
    let columns = (0..max_columns)
        .map(|index| TabularPreviewColumn {
            index,
            name: header
                .and_then(|row| row.get(index))
                .filter(|value| !value.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| format!("Column {}", index + 1)),
        })
        .collect::<Vec<_>>();
    let data_start = usize::from(has_header && !records.is_empty());
    let sample_rows = records
        .iter()
        .enumerate()
        .skip(data_start)
        .take(5)
        .map(|(index, row)| TabularPreviewRow {
            row_number: index + 1,
            cells: row.clone(),
        })
        .collect();

    TabularImportPreviewResponse {
        format,
        source_file_name,
        has_header,
        columns,
        sample_rows,
        total_data_rows: parsed.total.saturating_sub(data_start),
        trace: TabularImportPreviewTrace {
            provider_called: false,
            persisted: false,
        },
    }
}

fn tabular_segments_from_records(
    records: Vec<Vec<String>>,
    source_file_name: &str,
    source_file_path: &str,
    format: &'static str,
    has_header: bool,
    mapping: &TabularColumnMapping,
) -> Result<(Vec<SegmentImport>, usize), ApiError> {
    if records.is_empty() {
        return Ok((Vec::new(), 0));
    }

    let header = if has_header { records.first() } else { None };
    let data_start = usize::from(has_header);
    let resolved = ResolvedTabularColumnMapping::resolve(mapping, header)?;
    let mapped_columns = resolved.mapped_columns(mapping, header);
    let mut segments = Vec::new();
    let mut skipped_rows = 0;
    let mut mapped_bytes = 0;

    for (record_index, record) in records.iter().enumerate().skip(data_start) {
        let row_number = record_index + 1;
        let source_text = resolved
            .source_text
            .value(record)
            .unwrap_or_default()
            .trim()
            .to_string();

        if source_text.is_empty() {
            skipped_rows += 1;
            continue;
        }

        let translated_text = resolved
            .translated_text
            .and_then(|column| column.value(record))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned);
        let has_translated_text = translated_text.is_some();
        let external_id = resolved
            .external_id
            .and_then(|column| column.value(record))
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let speaker_label = resolved
            .speaker
            .and_then(|column| column.value(record))
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let listener_label = resolved
            .listener
            .and_then(|column| column.value(record))
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let context_note = resolved
            .context
            .and_then(|column| column.value(record))
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let imported_status = resolved
            .status
            .and_then(|column| column.value(record))
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let segment_type = resolved
            .segment_type
            .and_then(|column| column.value(record))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(tabular_segment_type)
            .transpose()?
            .unwrap_or("unknown");
        let source_text_hash = short_hash(source_text.as_bytes());
        let external_key = external_id.unwrap_or("");
        let stable_key =
            format!("{format}:{source_file_name}:row:{row_number}:external:{external_key}:hash:{source_text_hash}");
        let source_ref_json = serde_json::to_string(&TabularSourceRef {
            format,
            file_name: source_file_name,
            file_path: source_file_path,
            row_number,
            original_order: segments.len() + 1,
            external_id,
            mapped_columns: mapped_columns.clone(),
            speaker_label,
            listener_label,
            context_note,
            imported_status,
            source_text_hash: &source_text_hash,
        })
        .map_err(|_| ApiError::internal("failed to build sourceRef JSON"))?;

        mapped_bytes += source_ref_json.len()
            + stable_key.len()
            + source_text.len()
            + translated_text.as_ref().map_or(0, String::len);
        if mapped_bytes > MAX_MAPPED_BYTES {
            return Err(import_limit());
        }
        segments.push(SegmentImport {
            source_text,
            translated_text,
            translation_status: if has_translated_text {
                "needs_review"
            } else {
                "untranslated"
            },
            stable_key,
            source_ref_json,
            segment_type,
        });
    }

    Ok((segments, skipped_rows))
}

#[derive(Debug, Clone, Copy)]
struct ResolvedTabularColumnMapping {
    source_text: usize,
    translated_text: Option<usize>,
    external_id: Option<usize>,
    speaker: Option<usize>,
    listener: Option<usize>,
    context: Option<usize>,
    segment_type: Option<usize>,
    status: Option<usize>,
}

impl ResolvedTabularColumnMapping {
    fn resolve(
        mapping: &TabularColumnMapping,
        header: Option<&Vec<String>>,
    ) -> Result<Self, ApiError> {
        Ok(Self {
            source_text: resolve_tabular_column(&mapping.source_text, header, "sourceText")?,
            translated_text: resolve_optional_tabular_column(
                &mapping.translated_text,
                header,
                "translatedText",
            )?,
            external_id: resolve_optional_tabular_column(
                &mapping.external_id,
                header,
                "externalId",
            )?,
            speaker: resolve_optional_tabular_column(&mapping.speaker, header, "speaker")?,
            listener: resolve_optional_tabular_column(&mapping.listener, header, "listener")?,
            context: resolve_optional_tabular_column(&mapping.context, header, "context")?,
            segment_type: resolve_optional_tabular_column(
                &mapping.segment_type,
                header,
                "segmentType",
            )?,
            status: resolve_optional_tabular_column(&mapping.status, header, "status")?,
        })
    }

    fn mapped_columns(
        &self,
        mapping: &TabularColumnMapping,
        header: Option<&Vec<String>>,
    ) -> TabularMappedColumns {
        TabularMappedColumns {
            source_text: column_label(self.source_text, &mapping.source_text, header),
            translated_text: mapped_label(self.translated_text, &mapping.translated_text, header),
            external_id: mapped_label(self.external_id, &mapping.external_id, header),
            speaker: mapped_label(self.speaker, &mapping.speaker, header),
            listener: mapped_label(self.listener, &mapping.listener, header),
            context: mapped_label(self.context, &mapping.context, header),
            segment_type: mapped_label(self.segment_type, &mapping.segment_type, header),
            status: mapped_label(self.status, &mapping.status, header),
        }
    }
}

fn resolve_optional_tabular_column(
    selector: &Option<TabularColumnSelector>,
    header: Option<&Vec<String>>,
    field_name: &str,
) -> Result<Option<usize>, ApiError> {
    selector
        .as_ref()
        .map(|selector| resolve_tabular_column(selector, header, field_name))
        .transpose()
}

fn resolve_tabular_column(
    selector: &TabularColumnSelector,
    header: Option<&Vec<String>>,
    field_name: &str,
) -> Result<usize, ApiError> {
    match selector {
        TabularColumnSelector::Index(index) => {
            if let Some(header) = header {
                if *index >= header.len() {
                    return Err(ApiError::bad_request(
                        "validation_error",
                        &format!("{field_name} index is outside the available columns"),
                    ));
                }
            }
            Ok(*index)
        }
        TabularColumnSelector::Name(name) => {
            if let Some(header) = header {
                header
                    .iter()
                    .position(|column| column == name || column.trim() == name.trim())
                    .ok_or_else(|| {
                        ApiError::bad_request(
                            "validation_error",
                            &format!("{field_name} column was not found in the header row"),
                        )
                    })
            } else {
                let parsed = name.trim().parse::<usize>().map_err(|_| {
                    ApiError::bad_request(
                        "validation_error",
                        &format!(
                            "{field_name} must be a zero-based numeric index when hasHeader=false"
                        ),
                    )
                })?;
                Ok(parsed)
            }
        }
    }
}

fn column_label(
    index: usize,
    selector: &TabularColumnSelector,
    header: Option<&Vec<String>>,
) -> String {
    match selector {
        TabularColumnSelector::Name(name) => name.clone(),
        TabularColumnSelector::Index(_) => header
            .and_then(|row| row.get(index))
            .filter(|value| !value.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| format!("Column {}", index + 1)),
    }
}

fn mapped_label(
    index: Option<usize>,
    selector: &Option<TabularColumnSelector>,
    header: Option<&Vec<String>>,
) -> Option<String> {
    Some(column_label(index?, selector.as_ref()?, header))
}

trait TabularRecordValue {
    fn value<'a>(&self, record: &'a [String]) -> Option<&'a str>;
}

impl TabularRecordValue for usize {
    fn value<'a>(&self, record: &'a [String]) -> Option<&'a str> {
        record.get(*self).map(String::as_str)
    }
}

fn tabular_segment_type(value: &str) -> Result<&'static str, ApiError> {
    match value {
        "unknown" => Ok("unknown"),
        "dialogue" => Ok("dialogue"),
        "narration" => Ok("narration"),
        "choice" => Ok("choice"),
        "system" => Ok("system"),
        _ => Err(ApiError::bad_request(
            "validation_error",
            "segmentType column must contain unknown, dialogue, narration, choice, or system",
        )),
    }
}

fn validate_tabular_file_name(
    source_file_name: &str,
    format: &TabularFormat,
) -> Result<(), ApiError> {
    let lower_name = source_file_name.to_ascii_lowercase();
    let valid = match format {
        TabularFormat::Csv => lower_name.ends_with(".csv"),
        TabularFormat::Tsv => lower_name.ends_with(".tsv"),
    };

    if valid {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "tabular import requires a .csv file for csv or a .tsv file for tsv",
        ))
    }
}

fn source_file_name_from_path(path: &PathBuf) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.trim().is_empty())
        .unwrap_or("source.txt")
        .to_string()
}

fn short_hash(bytes: &[u8]) -> String {
    let mut hash = 0xcbf29ce484222325_u64;

    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }

    format!("{hash:016x}")
}
