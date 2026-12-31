use rusqlite::{params, Connection, OpenFlags, Row};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

use crate::projects::{open_project, OpenProjectRequest};
use crate::{next_update_timestamp, validated_project_path, ApiError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SegmentListRequest {
    pub(crate) project_path: String,
    pub(crate) limit: i64,
    pub(crate) offset: i64,
    pub(crate) filters: Option<SegmentListFilters>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct SegmentListFilters {
    pub(crate) translation_status: Option<String>,
    pub(crate) segment_type: Option<String>,
    pub(crate) speaker_id: Option<String>,
    pub(crate) speaker_unset: bool,
    pub(crate) listener_id: Option<String>,
    pub(crate) listener_unset: bool,
    pub(crate) source_format: Option<String>,
    pub(crate) text_search: Option<String>,
    pub(crate) chapter_context_id: Option<String>,
    pub(crate) chapter_unset: bool,
    pub(crate) scene_context_id: Option<String>,
    pub(crate) scene_unset: bool,
}

impl SegmentListFilters {
    pub(crate) fn has_active_filter(&self) -> bool {
        self.translation_status.is_some()
            || self.segment_type.is_some()
            || self.speaker_id.is_some()
            || self.speaker_unset
            || self.listener_id.is_some()
            || self.listener_unset
            || self.source_format.is_some()
            || self.text_search.is_some()
            || self.chapter_context_id.is_some()
            || self.chapter_unset
            || self.scene_context_id.is_some()
            || self.scene_unset
    }

    fn has_work_context_filter(&self) -> bool {
        self.chapter_context_id.is_some()
            || self.chapter_unset
            || self.scene_context_id.is_some()
            || self.scene_unset
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SegmentUpdateRequest {
    pub(crate) project_path: String,
    pub(crate) segment_id: String,
    pub(crate) segment_type: Option<String>,
    pub(crate) speaker_id: Option<Option<String>>,
    pub(crate) listener_id: Option<Option<String>>,
    pub(crate) mapping_status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SegmentSourceCorrectionUpdateRequest {
    pub(crate) project_path: String,
    pub(crate) segment_id: String,
    pub(crate) corrected_source_text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SegmentSourceCorrectionClearRequest {
    pub(crate) project_path: String,
    pub(crate) segment_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SegmentReorderRequest {
    pub(crate) project_path: String,
    pub(crate) segment_ids: Vec<String>,
    pub(crate) action: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SegmentListResponse {
    pub(crate) segments: Vec<SegmentListItem>,
    pub(crate) total: i64,
    pub(crate) project_total: i64,
    pub(crate) limit: i64,
    pub(crate) offset: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SegmentReorderResponse {
    pub(crate) segments: Vec<SegmentListItem>,
    pub(crate) total: i64,
    pub(crate) order: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SegmentListItem {
    pub(crate) input_revision: i64,
    pub(crate) translation_revision: i64,
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) import_job_id: Option<String>,
    pub(crate) stable_key: String,
    pub(crate) import_order: i64,
    pub(crate) display_order: i64,
    pub(crate) source_text: String,
    pub(crate) imported_source_text: String,
    pub(crate) corrected_source_text: Option<String>,
    pub(crate) effective_source_text: String,
    pub(crate) has_source_correction: bool,
    pub(crate) source_correction_status: String,
    pub(crate) source_corrected_at: Option<String>,
    pub(crate) translated_text: Option<String>,
    pub(crate) source_language: String,
    pub(crate) target_language: String,
    pub(crate) segment_type: String,
    pub(crate) speaker_id: Option<String>,
    pub(crate) listener_id: Option<String>,
    pub(crate) mapping_status: String,
    pub(crate) translation_status: String,
    pub(crate) source_ref: serde_json::Value,
    pub(crate) chapter_context_id: Option<String>,
    pub(crate) chapter_context_name: Option<String>,
    pub(crate) chapter_context_status: Option<String>,
    pub(crate) scene_context_id: Option<String>,
    pub(crate) scene_context_name: Option<String>,
    pub(crate) scene_context_status: Option<String>,
    pub(crate) scene_context_scope_type: Option<String>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Clone)]
struct SegmentOrderInfo {
    id: String,
}

#[derive(Debug, Clone)]
struct WorkContextLabelCandidate {
    id: String,
    scope_type: String,
    name: String,
    status: String,
    start_segment_id: Option<String>,
    end_segment_id: Option<String>,
    insertion_order: usize,
}

#[derive(Debug, Clone)]
struct MatchedWorkContextLabel {
    id: String,
    name: String,
    status: String,
    scope_type: String,
    priority_rank: usize,
    range_len: usize,
    insertion_order: usize,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct SegmentWorkContextLabels {
    pub(crate) chapter_context_id: Option<String>,
    pub(crate) chapter_context_name: Option<String>,
    pub(crate) chapter_context_status: Option<String>,
    pub(crate) scene_context_id: Option<String>,
    pub(crate) scene_context_name: Option<String>,
    pub(crate) scene_context_status: Option<String>,
    pub(crate) scene_context_scope_type: Option<String>,
}

pub(crate) fn list_segments(request: SegmentListRequest) -> Result<SegmentListResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;
    let project_total = connection
        .query_row(
            "SELECT COUNT(*) FROM segments WHERE project_id = ?1",
            params![&project.project_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?;
    if let Some(filters) = request
        .filters
        .as_ref()
        .filter(|filters| filters.has_active_filter())
    {
        let mut segments = select_all_segment_items(&connection, &project.project_id)?;
        let has_work_context_filter = filters.has_work_context_filter();
        if has_work_context_filter {
            attach_work_context_labels(&connection, &project.project_id, &mut segments)?;
        }
        segments.retain(|segment| segment_matches_filters(segment, filters));
        let total = segments.len() as i64;
        let start = request.offset.min(total) as usize;
        let end = (request.offset + request.limit).min(total) as usize;
        let mut page_segments = segments[start..end].to_vec();

        if !has_work_context_filter {
            attach_work_context_labels(&connection, &project.project_id, &mut page_segments)?;
        }

        return Ok(SegmentListResponse {
            segments: page_segments,
            total,
            project_total,
            limit: request.limit,
            offset: request.offset,
        });
    }

    let total = project_total;
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                import_job_id,
                stable_key,
                import_order,
                display_order,
                source_text,
                corrected_source_text,
                source_correction_status,
                source_corrected_at,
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
            FROM segments
            WHERE project_id = ?1
            ORDER BY display_order ASC, import_order ASC, rowid ASC
            LIMIT ?2 OFFSET ?3",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut rows = statement
        .query(params![&project.project_id, request.limit, request.offset])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut segments = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?
    {
        segments.push(segment_item_from_row(row, &connection)?);
    }

    attach_work_context_labels(&connection, &project.project_id, &mut segments)?;

    Ok(SegmentListResponse {
        segments,
        total,
        project_total,
        limit: request.limit,
        offset: request.offset,
    })
}

fn select_all_segment_items(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<SegmentListItem>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                import_job_id,
                stable_key,
                import_order,
                display_order,
                source_text,
                corrected_source_text,
                source_correction_status,
                source_corrected_at,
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
            FROM segments
            WHERE project_id = ?1
            ORDER BY display_order ASC, import_order ASC, rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut rows = statement
        .query(params![project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut segments = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?
    {
        segments.push(segment_item_from_row(row, connection)?);
    }

    Ok(segments)
}

fn segment_matches_filters(segment: &SegmentListItem, filters: &SegmentListFilters) -> bool {
    if let Some(status) = filters.translation_status.as_deref() {
        if segment.translation_status != status {
            return false;
        }
    }

    if let Some(segment_type) = filters.segment_type.as_deref() {
        if segment.segment_type != segment_type {
            return false;
        }
    }

    if filters.speaker_unset
        && segment
            .speaker_id
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty())
    {
        return false;
    }

    if let Some(speaker_id) = filters.speaker_id.as_deref() {
        if segment.speaker_id.as_deref() != Some(speaker_id) {
            return false;
        }
    }

    if filters.listener_unset
        && segment
            .listener_id
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty())
    {
        return false;
    }

    if let Some(listener_id) = filters.listener_id.as_deref() {
        if segment.listener_id.as_deref() != Some(listener_id) {
            return false;
        }
    }

    if let Some(source_format) = filters.source_format.as_deref() {
        if source_ref_format(&segment.source_ref).as_deref() != Some(source_format) {
            return false;
        }
    }

    if let Some(search) = filters.text_search.as_deref() {
        let haystack = segment.effective_source_text.to_lowercase();
        if !haystack.contains(&search.to_lowercase()) {
            return false;
        }
    }

    if filters.chapter_unset
        && segment
            .chapter_context_id
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty())
    {
        return false;
    }

    if let Some(chapter_context_id) = filters.chapter_context_id.as_deref() {
        if segment.chapter_context_id.as_deref() != Some(chapter_context_id) {
            return false;
        }
    }

    if filters.scene_unset
        && segment
            .scene_context_id
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty())
    {
        return false;
    }

    if let Some(scene_context_id) = filters.scene_context_id.as_deref() {
        if segment.scene_context_id.as_deref() != Some(scene_context_id) {
            return false;
        }
    }

    true
}

pub(crate) fn source_ref_format(source_ref: &serde_json::Value) -> Option<String> {
    source_ref
        .get("format")
        .and_then(|value| value.as_str())
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty())
}

fn storage_error(_: rusqlite::Error) -> ApiError {
    ApiError::internal("failed to access segment input")
}

// Old projects are readable without a schema write, even in read-only mode.
pub(crate) fn has_input_revision(db: &Connection) -> Result<bool, ApiError> {
    db.prepare_cached("SELECT 1 FROM pragma_table_info('segments') WHERE name='input_revision'")
        .and_then(|mut s| s.exists([]))
        .map_err(storage_error)
}

pub(crate) fn input_revision(db: &Connection, project: &str, id: &str) -> Result<i64, ApiError> {
    if !has_input_revision(db)? {
        return Ok(0);
    }
    db.prepare_cached("SELECT input_revision FROM segments WHERE project_id=?1 AND id=?2")
        .and_then(|mut s| s.query_row(params![project, id], |r| r.get(0)))
        .map_err(storage_error)
}

pub(crate) fn check_input(expected: Option<i64>, actual: i64) -> Result<(), ApiError> {
    if expected.is_some_and(|v| v != actual) {
        return Err(ApiError::conflict(
            "segment_conflict",
            "segment input changed since it was loaded",
        ));
    }
    Ok(())
}

#[derive(Default)]
pub(crate) struct SegmentEdit {
    pub(crate) expected_input: Option<i64>,
    pub(crate) expected_translation: Option<i64>,
    // Omitted, clear, or replace (including the empty string).
    pub(crate) correction: Option<Option<String>>,
    pub(crate) translation: Option<super::translation::TranslationUpdateRequest>,
}

pub(crate) fn update_segment(request: SegmentUpdateRequest) -> Result<SegmentListItem, ApiError> {
    save_segment(request, SegmentEdit::default())
}

pub(crate) fn save_segment(
    request: SegmentUpdateRequest,
    edit: SegmentEdit,
) -> Result<SegmentListItem, ApiError> {
    use super::translation::history;
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let db_path = validated_project_path(&project.project_path)?.join("project.db");
    let mut db = crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(storage_error)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(storage_error)?;
    let id = &request.segment_id;
    let current = select_segment_item(&tx, &project.project_id, id)?;
    check_input(edit.expected_input, current.input_revision)?;
    history::check_revision(edit.expected_translation, current.translation_revision)?;

    let kind = request
        .segment_type
        .as_ref()
        .unwrap_or(&current.segment_type);
    let speaker = request.speaker_id.as_ref().unwrap_or(&current.speaker_id);
    let listener = request.listener_id.as_ref().unwrap_or(&current.listener_id);
    let mapping = request
        .mapping_status
        .as_ref()
        .unwrap_or(&current.mapping_status);
    let corrected = match &edit.correction {
        Some(text) => text
            .as_deref()
            .filter(|t| *t != current.imported_source_text),
        None => current.corrected_source_text.as_deref(),
    };
    let source_changed = corrected != current.corrected_source_text.as_deref();
    if source_changed
        || kind != &current.segment_type
        || speaker != &current.speaker_id
        || listener != &current.listener_id
        || mapping != &current.mapping_status
    {
        if !has_input_revision(&tx)? {
            tx.execute_batch(
                "ALTER TABLE segments ADD COLUMN input_revision INTEGER NOT NULL DEFAULT 0",
            )
            .map_err(storage_error)?;
        }
        let updated = next_update_timestamp(&current.updated_at);
        let corrected_at = if source_changed {
            corrected.map(|_| updated.as_str())
        } else {
            current.source_corrected_at.as_deref()
        };
        let status = if corrected.is_some() {
            "corrected"
        } else {
            "none"
        };
        let changed = tx.execute("UPDATE segments SET segment_type=?1,speaker_id=?2,listener_id=?3,
            mapping_status=?4,corrected_source_text=?5,source_correction_status=?6,source_corrected_at=?7,
            updated_at=?8,input_revision=input_revision+1 WHERE project_id=?9 AND id=?10",
            params![kind,speaker,listener,mapping,corrected,status,corrected_at,updated,project.project_id,id]).map_err(storage_error)?;
        if changed != 1 {
            return Err(ApiError::internal("segment was not saved"));
        }
    }
    if let Some(translation) = edit.translation {
        let row = super::translation::select_translation_record(&tx, &project.project_id, id)?;
        history::apply(
            &tx,
            &project,
            row,
            &history::Change::Edit(translation),
            None,
        )?;
    }
    let saved = select_segment_item(&tx, &project.project_id, id)?;
    tx.commit().map_err(storage_error)?;
    Ok(saved)
}

fn correct_source(
    project_path: String,
    segment_id: String,
    correction: Option<String>,
) -> Result<SegmentListItem, ApiError> {
    save_segment(
        SegmentUpdateRequest {
            project_path,
            segment_id,
            segment_type: None,
            speaker_id: None,
            listener_id: None,
            mapping_status: None,
        },
        SegmentEdit {
            correction: Some(correction),
            ..Default::default()
        },
    )
}

pub(crate) fn update_segment_source_correction(
    request: SegmentSourceCorrectionUpdateRequest,
) -> Result<SegmentListItem, ApiError> {
    correct_source(
        request.project_path,
        request.segment_id,
        Some(request.corrected_source_text),
    )
}

pub(crate) fn clear_segment_source_correction(
    request: SegmentSourceCorrectionClearRequest,
) -> Result<SegmentListItem, ApiError> {
    correct_source(request.project_path, request.segment_id, None)
}

pub(crate) fn reorder_segments(
    request: SegmentReorderRequest,
) -> Result<SegmentReorderResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let mut connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| ApiError::internal("failed to open project.db"))?;

    let rows = select_segment_order_rows(&connection, &project.project_id)?;
    let existing_ids = rows
        .iter()
        .map(|row| row.id.as_str())
        .collect::<HashSet<_>>();
    for segment_id in &request.segment_ids {
        if !existing_ids.contains(segment_id.as_str()) {
            return Err(ApiError::not_found(
                "segment_not_found",
                "segmentId does not exist in this project",
            ));
        }
    }

    let selected_ids = request
        .segment_ids
        .iter()
        .map(|segment_id| segment_id.as_str())
        .collect::<HashSet<_>>();
    let reordered = reordered_segment_ids(&rows, &selected_ids, &request.action);

    {
        let transaction = connection
            .transaction()
            .map_err(|_| ApiError::internal("failed to start segment reorder"))?;
        for (index, segment_id) in reordered.iter().enumerate() {
            transaction
                .execute(
                    "UPDATE segments
                    SET display_order = ?1
                    WHERE project_id = ?2 AND id = ?3",
                    params![index as i64 + 1, &project.project_id, segment_id],
                )
                .map_err(|_| ApiError::internal("failed to reorder segments"))?;
        }
        transaction
            .commit()
            .map_err(|_| ApiError::internal("failed to commit segment reorder"))?;
    }

    let segments = select_segment_items_ordered_by_display_order(&connection, &project.project_id)?;
    let total = segments.len() as i64;

    Ok(SegmentReorderResponse {
        segments,
        total,
        order: "display_order",
    })
}

#[derive(Debug, Clone)]
struct SegmentOrderRow {
    id: String,
}

fn reordered_segment_ids(
    rows: &[SegmentOrderRow],
    selected_ids: &HashSet<&str>,
    action: &str,
) -> Vec<String> {
    let mut ordered_ids = rows.iter().map(|row| row.id.clone()).collect::<Vec<_>>();

    match action {
        "move_up" => {
            for index in 1..ordered_ids.len() {
                if selected_ids.contains(ordered_ids[index].as_str())
                    && !selected_ids.contains(ordered_ids[index - 1].as_str())
                {
                    ordered_ids.swap(index, index - 1);
                }
            }
        }
        "move_down" => {
            for index in (0..ordered_ids.len().saturating_sub(1)).rev() {
                if selected_ids.contains(ordered_ids[index].as_str())
                    && !selected_ids.contains(ordered_ids[index + 1].as_str())
                {
                    ordered_ids.swap(index, index + 1);
                }
            }
        }
        _ => {}
    }

    ordered_ids
}

fn select_segment_order_rows(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<SegmentOrderRow>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT id
            FROM segments
            WHERE project_id = ?1
            ORDER BY display_order ASC, import_order ASC, rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut rows = statement
        .query(params![project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut segments = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?
    {
        segments.push(SegmentOrderRow {
            id: row.get(0).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read segments")
            })?,
        });
    }

    Ok(segments)
}

fn select_segment_items_ordered_by_display_order(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<SegmentListItem>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                import_job_id,
                stable_key,
                import_order,
                display_order,
                source_text,
                corrected_source_text,
                source_correction_status,
                source_corrected_at,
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
            FROM segments
            WHERE project_id = ?1
            ORDER BY display_order ASC, import_order ASC, rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut rows = statement
        .query(params![project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut segments = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?
    {
        segments.push(segment_item_from_row(row, connection)?);
    }

    attach_work_context_labels(connection, project_id, &mut segments)?;

    Ok(segments)
}

fn select_segment_item(
    connection: &Connection,
    project_id: &str,
    segment_id: &str,
) -> Result<SegmentListItem, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                import_job_id,
                stable_key,
                import_order,
                display_order,
                source_text,
                corrected_source_text,
                source_correction_status,
                source_corrected_at,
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
            FROM segments
            WHERE project_id = ?1 AND id = ?2",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segment"))?;
    let mut rows = statement
        .query(params![project_id, segment_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segment"))?;
    let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segment"))?
    else {
        return Err(ApiError::not_found(
            "segment_not_found",
            "segmentId does not exist in this project",
        ));
    };

    let mut segment = segment_item_from_row(row, connection)?;
    attach_work_context_labels(connection, project_id, std::slice::from_mut(&mut segment))?;

    Ok(segment)
}

fn segment_item_from_row(
    row: &Row<'_>,
    connection: &Connection,
) -> Result<SegmentListItem, ApiError> {
    let source_ref_json: String = row
        .get(18)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?;
    let source_ref = serde_json::from_str(&source_ref_json).map_err(|_| {
        ApiError::bad_request(
            "invalid_source_ref_json",
            "segment source_ref_json must be valid JSON",
        )
    })?;

    let imported_source_text: String = row
        .get(6)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?;
    let corrected_source_text: Option<String> = row
        .get(7)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?;
    let effective_source_text = corrected_source_text
        .clone()
        .unwrap_or_else(|| imported_source_text.clone());
    let has_source_correction = corrected_source_text.is_some();

    let id: String = row
        .get(0)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segment"))?;
    let project_id: String = row
        .get(1)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segment"))?;
    Ok(SegmentListItem {
        input_revision: input_revision(connection, &project_id, &id)?,
        translation_revision: super::translation::history::revision(connection, &project_id, &id)?,
        id,
        project_id,
        import_job_id: row
            .get(2)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        stable_key: row
            .get(3)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        import_order: row
            .get(4)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        display_order: row
            .get(5)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        source_text: effective_source_text.clone(),
        imported_source_text,
        corrected_source_text,
        effective_source_text,
        has_source_correction,
        source_correction_status: row
            .get(8)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        source_corrected_at: row
            .get(9)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        translated_text: row
            .get(10)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        source_language: row
            .get(11)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        target_language: row
            .get(12)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        segment_type: row
            .get(13)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        speaker_id: row
            .get(14)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        listener_id: row
            .get(15)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        mapping_status: row
            .get(16)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        translation_status: row
            .get(17)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        source_ref,
        chapter_context_id: None,
        chapter_context_name: None,
        chapter_context_status: None,
        scene_context_id: None,
        scene_context_name: None,
        scene_context_status: None,
        scene_context_scope_type: None,
        created_at: row
            .get(19)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        updated_at: row
            .get(20)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
    })
}

fn attach_work_context_labels(
    connection: &Connection,
    project_id: &str,
    segments: &mut [SegmentListItem],
) -> Result<(), ApiError> {
    if segments.is_empty() {
        return Ok(());
    }

    let labels_by_segment_id = load_segment_work_context_labels(connection, project_id)?;

    for segment in segments {
        if let Some(labels) = labels_by_segment_id.get(segment.id.as_str()) {
            segment.chapter_context_id = labels.chapter_context_id.clone();
            segment.chapter_context_name = labels.chapter_context_name.clone();
            segment.chapter_context_status = labels.chapter_context_status.clone();
            segment.scene_context_id = labels.scene_context_id.clone();
            segment.scene_context_name = labels.scene_context_name.clone();
            segment.scene_context_status = labels.scene_context_status.clone();
            segment.scene_context_scope_type = labels.scene_context_scope_type.clone();
        }
    }

    Ok(())
}

pub(crate) fn load_segment_work_context_labels(
    connection: &Connection,
    project_id: &str,
) -> Result<HashMap<String, SegmentWorkContextLabels>, ApiError> {
    let segment_order = load_segment_order_info(connection, project_id)?;
    let order_by_segment_id: HashMap<&str, usize> = segment_order
        .iter()
        .enumerate()
        .map(|(index, segment)| (segment.id.as_str(), index))
        .collect();
    let contexts = load_active_work_context_label_candidates(connection, project_id)?;
    let mut labels_by_segment_id = HashMap::new();

    for (segment_order_index, segment) in segment_order.iter().enumerate() {
        let mut chapter_match: Option<MatchedWorkContextLabel> = None;
        let mut scene_match: Option<MatchedWorkContextLabel> = None;

        for context in &contexts {
            let Some((range_start, range_end)) = work_context_range(context, &order_by_segment_id)
            else {
                continue;
            };

            if segment_order_index < range_start || segment_order_index > range_end {
                continue;
            }

            let label = MatchedWorkContextLabel {
                id: context.id.clone(),
                name: context.name.clone(),
                status: context.status.clone(),
                scope_type: context.scope_type.clone(),
                priority_rank: work_context_priority_rank(&context.status),
                range_len: range_end - range_start + 1,
                insertion_order: context.insertion_order,
            };

            match context.scope_type.as_str() {
                "chapter" => choose_preferred_label(&mut chapter_match, label),
                "scene" | "selection" => choose_preferred_label(&mut scene_match, label),
                _ => {}
            }
        }

        let mut labels = SegmentWorkContextLabels::default();

        if let Some(label) = chapter_match {
            labels.chapter_context_id = Some(label.id);
            labels.chapter_context_name = Some(label.name);
            labels.chapter_context_status = Some(label.status);
        }

        if let Some(label) = scene_match {
            labels.scene_context_id = Some(label.id);
            labels.scene_context_name = Some(label.name);
            labels.scene_context_status = Some(label.status);
            labels.scene_context_scope_type = Some(label.scope_type);
        }

        if labels.chapter_context_id.is_some() || labels.scene_context_id.is_some() {
            labels_by_segment_id.insert(segment.id.clone(), labels);
        }
    }

    Ok(labels_by_segment_id)
}

fn load_segment_order_info(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<SegmentOrderInfo>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT id
            FROM segments
            WHERE project_id = ?1
            ORDER BY display_order ASC, import_order ASC, rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut rows = statement
        .query(params![project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut segments = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?
    {
        segments.push(SegmentOrderInfo {
            id: row.get(0).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read segments")
            })?,
        });
    }

    Ok(segments)
}

fn load_active_work_context_label_candidates(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<WorkContextLabelCandidate>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                scope_type,
                name,
                status,
                start_segment_id,
                end_segment_id
            FROM work_contexts
            WHERE project_id = ?1
              AND scope_type IN ('chapter', 'scene', 'selection')
              AND status IN ('confirmed', 'manual_fixed')
            ORDER BY rowid ASC",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to query work contexts")
        })?;
    let mut rows = statement.query(params![project_id]).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query work contexts")
    })?;
    let mut contexts = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read work contexts"))?
    {
        let insertion_order = contexts.len();
        contexts.push(WorkContextLabelCandidate {
            id: row.get(0).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?,
            scope_type: row.get(1).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?,
            name: row.get(2).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?,
            status: row.get(3).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?,
            start_segment_id: row.get(4).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?,
            end_segment_id: row.get(5).map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?,
            insertion_order,
        });
    }

    Ok(contexts)
}

fn work_context_range(
    context: &WorkContextLabelCandidate,
    order_by_segment_id: &HashMap<&str, usize>,
) -> Option<(usize, usize)> {
    let start_segment_id = context.start_segment_id.as_deref()?;
    let end_segment_id = context.end_segment_id.as_deref()?;
    let start_order = order_by_segment_id.get(start_segment_id).copied()?;
    let end_order = order_by_segment_id.get(end_segment_id).copied()?;

    Some((start_order.min(end_order), start_order.max(end_order)))
}

fn choose_preferred_label(
    current: &mut Option<MatchedWorkContextLabel>,
    candidate: MatchedWorkContextLabel,
) {
    let should_replace = current.as_ref().is_none_or(|existing| {
        work_context_label_sort_key(&candidate) < work_context_label_sort_key(existing)
    });

    if should_replace {
        *current = Some(candidate);
    }
}

fn work_context_label_sort_key(label: &MatchedWorkContextLabel) -> (usize, usize, usize) {
    (label.priority_rank, label.range_len, label.insertion_order)
}

fn work_context_priority_rank(status: &str) -> usize {
    match status {
        "manual_fixed" => 0,
        _ => 1,
    }
}
