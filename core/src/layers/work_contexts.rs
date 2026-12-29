use std::time::Duration;

use rusqlite::{params, Connection, OpenFlags, Row};
use serde::Serialize;

use crate::projects::{open_project, OpenProjectRequest};
use crate::{
    current_millis, current_timestamp, next_update_timestamp, short_hash, validated_project_path,
    ApiError,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkContextCreateRequest {
    pub(crate) project_path: String,
    pub(crate) scope_type: String,
    pub(crate) name: String,
    pub(crate) summary: Option<String>,
    pub(crate) tone_note: Option<String>,
    pub(crate) narration_note: Option<String>,
    pub(crate) translation_note: Option<String>,
    pub(crate) status: String,
    pub(crate) start_segment_id: Option<String>,
    pub(crate) end_segment_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkContextListRequest {
    pub(crate) project_path: String,
    pub(crate) scope_type: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkContextUpdateRequest {
    pub(crate) project_path: String,
    pub(crate) work_context_id: String,
    pub(crate) scope_type: Option<String>,
    pub(crate) name: Option<String>,
    pub(crate) summary: Option<Option<String>>,
    pub(crate) tone_note: Option<Option<String>>,
    pub(crate) narration_note: Option<Option<String>>,
    pub(crate) translation_note: Option<Option<String>>,
    pub(crate) status: Option<String>,
    pub(crate) start_segment_id: Option<Option<String>>,
    pub(crate) end_segment_id: Option<Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorkContextDeleteRequest {
    pub(crate) project_path: String,
    pub(crate) work_context_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkContextRecord {
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) scope_type: String,
    pub(crate) name: String,
    pub(crate) summary: Option<String>,
    pub(crate) tone_note: Option<String>,
    pub(crate) narration_note: Option<String>,
    pub(crate) translation_note: Option<String>,
    pub(crate) status: String,
    pub(crate) start_segment_id: Option<String>,
    pub(crate) end_segment_id: Option<String>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkContextListResponse {
    pub(crate) work_contexts: Vec<WorkContextRecord>,
    pub(crate) total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkContextDeleteResponse {
    pub(crate) deleted_work_context_id: String,
    pub(crate) trace: WorkContextDeleteTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkContextDeleteTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

pub(crate) fn create_work_context(
    request: WorkContextCreateRequest,
) -> Result<WorkContextRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_work_context_write_connection(&db_path, "create")?;
    let now = current_timestamp();
    let scope_type = normalized_work_context_scope_type(request.scope_type)?;
    let name = normalized_work_context_name(request.name)?;
    let status = normalized_work_context_status(request.status)?;
    let work_context_id = format!(
        "ctx_{}_{}",
        current_millis(),
        short_hash(format!("{scope_type}:{name}").as_bytes())
    );

    connection
        .execute(
            "INSERT INTO work_contexts (
                id,
                project_id,
                scope_type,
                name,
                summary,
                tone_note,
                narration_note,
                translation_note,
                status,
                start_segment_id,
                end_segment_id,
                created_at,
                updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                &work_context_id,
                &project.project_id,
                &scope_type,
                &name,
                &request.summary,
                &request.tone_note,
                &request.narration_note,
                &request.translation_note,
                &status,
                &request.start_segment_id,
                &request.end_segment_id,
                &now,
                &now
            ],
        )
        .map_err(|_| ApiError::internal("failed to create work context"))?;

    select_work_context_record(&connection, &project.project_id, &work_context_id)
}

pub(crate) fn list_work_contexts(
    request: WorkContextListRequest,
) -> Result<WorkContextListResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;

    let (total, work_contexts) = if let Some(scope_type) = request.scope_type {
        let total = connection
            .query_row(
                "SELECT COUNT(*) FROM work_contexts WHERE project_id = ?1 AND scope_type = ?2",
                params![&project.project_id, &scope_type],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?;
        let work_contexts = query_work_contexts(
            &connection,
            "WHERE wc.project_id = ?1 AND wc.scope_type = ?2",
            params![&project.project_id, &scope_type],
        )?;

        (total, work_contexts)
    } else {
        let total = connection
            .query_row(
                "SELECT COUNT(*) FROM work_contexts WHERE project_id = ?1",
                params![&project.project_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read work contexts")
            })?;
        let work_contexts = query_work_contexts(
            &connection,
            "WHERE wc.project_id = ?1",
            params![&project.project_id],
        )?;

        (total, work_contexts)
    };

    Ok(WorkContextListResponse {
        work_contexts,
        total,
    })
}

pub(crate) fn update_work_context(
    request: WorkContextUpdateRequest,
) -> Result<WorkContextRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_work_context_write_connection(&db_path, "update")?;
    let existing =
        select_work_context_record(&connection, &project.project_id, &request.work_context_id)?;
    let scope_type = match request.scope_type {
        Some(scope_type) => normalized_work_context_scope_type(scope_type)?,
        None => existing.scope_type,
    };
    let name = match request.name {
        Some(name) => normalized_work_context_name(name)?,
        None => existing.name,
    };
    let summary = request.summary.unwrap_or(existing.summary);
    let tone_note = request.tone_note.unwrap_or(existing.tone_note);
    let narration_note = request.narration_note.unwrap_or(existing.narration_note);
    let translation_note = request
        .translation_note
        .unwrap_or(existing.translation_note);
    let status = match request.status {
        Some(status) => normalized_work_context_status(status)?,
        None => existing.status,
    };
    let start_segment_id = request
        .start_segment_id
        .unwrap_or(existing.start_segment_id);
    let end_segment_id = request.end_segment_id.unwrap_or(existing.end_segment_id);
    let updated_at = next_update_timestamp(&existing.updated_at);

    connection
        .execute(
            "UPDATE work_contexts
            SET
                scope_type = ?1,
                name = ?2,
                summary = ?3,
                tone_note = ?4,
                narration_note = ?5,
                translation_note = ?6,
                status = ?7,
                start_segment_id = ?8,
                end_segment_id = ?9,
                updated_at = ?10
            WHERE project_id = ?11 AND id = ?12",
            params![
                scope_type,
                name,
                summary,
                tone_note,
                narration_note,
                translation_note,
                status,
                start_segment_id,
                end_segment_id,
                updated_at,
                &project.project_id,
                &request.work_context_id
            ],
        )
        .map_err(|_| ApiError::internal("failed to update work context"))?;

    select_work_context_record(&connection, &project.project_id, &request.work_context_id)
}

pub(crate) fn delete_work_context(
    request: WorkContextDeleteRequest,
) -> Result<WorkContextDeleteResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_work_context_write_connection(&db_path, "delete")?;
    select_work_context_record(&connection, &project.project_id, &request.work_context_id)?;

    let deleted = connection
        .execute(
            "DELETE FROM work_contexts WHERE project_id = ?1 AND id = ?2",
            params![&project.project_id, &request.work_context_id],
        )
        .map_err(|_| ApiError::internal("failed to delete work context"))?;

    if deleted == 0 {
        return Err(ApiError::not_found(
            "work_context_not_found",
            "workContextId does not exist in this project",
        ));
    }

    Ok(WorkContextDeleteResponse {
        deleted_work_context_id: request.work_context_id,
        trace: WorkContextDeleteTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

fn open_work_context_write_connection(
    db_path: &std::path::Path,
    action: &str,
) -> Result<Connection, ApiError> {
    let connection =
        crate::storage::open_project_database(db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| ApiError::internal("failed to open project.db"))?;
    connection
        .busy_timeout(Duration::from_millis(1_000))
        .map_err(|_| ApiError::internal(&format!("failed to prepare work context {action}")))?;

    Ok(connection)
}

fn query_work_contexts<P>(
    connection: &Connection,
    where_clause: &str,
    params: P,
) -> Result<Vec<WorkContextRecord>, ApiError>
where
    P: rusqlite::Params,
{
    let sql = format!(
        "SELECT
            wc.id,
            wc.project_id,
            wc.scope_type,
            wc.name,
            wc.summary,
            wc.tone_note,
            wc.narration_note,
            wc.translation_note,
            wc.status,
            wc.start_segment_id,
            wc.end_segment_id,
            wc.created_at,
            wc.updated_at
        FROM work_contexts wc
        LEFT JOIN segments start_segment
          ON start_segment.project_id = wc.project_id
         AND start_segment.id = wc.start_segment_id
        LEFT JOIN segments end_segment
          ON end_segment.project_id = wc.project_id
         AND end_segment.id = wc.end_segment_id
        {where_clause}
        ORDER BY
          CASE wc.scope_type
            WHEN 'project' THEN 0
            WHEN 'chapter' THEN 1
            WHEN 'scene' THEN 2
            WHEN 'selection' THEN 3
            ELSE 4
          END ASC,
          CASE WHEN start_segment.display_order IS NULL THEN 1 ELSE 0 END ASC,
          start_segment.display_order ASC,
          start_segment.import_order ASC,
          start_segment.rowid ASC,
          CASE WHEN end_segment.display_order IS NULL THEN 1 ELSE 0 END ASC,
          end_segment.display_order ASC,
          end_segment.import_order ASC,
          end_segment.rowid ASC,
          lower(wc.name) ASC,
          wc.rowid ASC"
    );
    let mut statement = connection.prepare(&sql).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query work contexts")
    })?;
    let mut rows = statement.query(params).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query work contexts")
    })?;
    let mut work_contexts = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read work contexts"))?
    {
        work_contexts.push(work_context_record_from_row(row)?);
    }

    Ok(work_contexts)
}

fn select_work_context_record(
    connection: &Connection,
    project_id: &str,
    work_context_id: &str,
) -> Result<WorkContextRecord, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                scope_type,
                name,
                summary,
                tone_note,
                narration_note,
                translation_note,
                status,
                start_segment_id,
                end_segment_id,
                created_at,
                updated_at
            FROM work_contexts
            WHERE project_id = ?1 AND id = ?2",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read work context"))?;
    let mut rows = statement
        .query(params![project_id, work_context_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read work context"))?;
    let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read work context"))?
    else {
        return Err(ApiError::not_found(
            "work_context_not_found",
            "workContextId does not exist in this project",
        ));
    };

    work_context_record_from_row(row)
}

fn work_context_record_from_row(row: &Row<'_>) -> Result<WorkContextRecord, ApiError> {
    Ok(WorkContextRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        project_id: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        scope_type: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        name: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        summary: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        tone_note: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        narration_note: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        translation_note: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        status: row.get(8).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        start_segment_id: row.get(9).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        end_segment_id: row.get(10).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        created_at: row.get(11).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        updated_at: row.get(12).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
    })
}

fn normalized_work_context_name(value: String) -> Result<String, ApiError> {
    let trimmed = value.trim().to_string();

    if trimmed.is_empty() {
        Err(ApiError::bad_request(
            "validation_error",
            "name must not be empty",
        ))
    } else {
        Ok(trimmed)
    }
}

fn normalized_work_context_scope_type(value: String) -> Result<String, ApiError> {
    let trimmed = value.trim().to_string();

    if is_allowed_work_context_scope_type(&trimmed) {
        Ok(trimmed)
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "scopeType must be one of project, chapter, scene, selection",
        ))
    }
}

fn normalized_work_context_status(value: String) -> Result<String, ApiError> {
    let trimmed = value.trim().to_string();

    if is_allowed_work_context_status(&trimmed) {
        Ok(trimmed)
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "status must be one of raw_imported, needs_review, confirmed, manual_fixed",
        ))
    }
}

pub(crate) fn is_allowed_work_context_scope_type(value: &str) -> bool {
    matches!(value, "project" | "chapter" | "scene" | "selection")
}

pub(crate) fn is_allowed_work_context_status(value: &str) -> bool {
    matches!(
        value,
        "raw_imported" | "needs_review" | "confirmed" | "manual_fixed"
    )
}
