use std::time::Duration;

use rusqlite::{params, Connection, OpenFlags, Row};
use serde::Serialize;

use crate::projects::{open_project, OpenProjectRequest};
use crate::{
    current_millis, current_timestamp, is_constraint_violation, next_update_timestamp, short_hash,
    validated_project_path, ApiError,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GlossaryCreateRequest {
    pub(crate) project_path: String,
    pub(crate) source_term: String,
    pub(crate) target_term: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) note: Option<String>,
    pub(crate) status: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GlossaryListRequest {
    pub(crate) project_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GlossaryUpdateRequest {
    pub(crate) project_path: String,
    pub(crate) glossary_term_id: String,
    pub(crate) source_term: Option<String>,
    pub(crate) target_term: Option<Option<String>>,
    pub(crate) category: Option<Option<String>>,
    pub(crate) note: Option<Option<String>>,
    pub(crate) status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GlossaryDeleteRequest {
    pub(crate) project_path: String,
    pub(crate) glossary_term_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GlossaryTermRecord {
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) source_term: String,
    pub(crate) target_term: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) note: Option<String>,
    pub(crate) status: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GlossaryListResponse {
    pub(crate) glossary: Vec<GlossaryTermRecord>,
    pub(crate) total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GlossaryDeleteResponse {
    pub(crate) deleted_glossary_term_id: String,
    pub(crate) trace: GlossaryDeleteTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GlossaryDeleteTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

pub(crate) fn create_glossary_term(
    request: GlossaryCreateRequest,
) -> Result<GlossaryTermRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_glossary_write_connection(&db_path, "create")?;
    let now = current_timestamp();
    let source_term = request.source_term.trim().to_string();
    if source_term.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "sourceTerm must not be empty",
        ));
    }
    let glossary_term_id = format!(
        "term_{}_{}",
        current_millis(),
        short_hash(source_term.as_bytes())
    );
    let insert_result = connection.execute(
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
            &glossary_term_id,
            &project.project_id,
            &source_term,
            &request.target_term,
            &request.category,
            &request.note,
            &request.status,
            &now,
            &now
        ],
    );

    if let Err(error) = insert_result {
        if is_constraint_violation(&error) {
            return Err(ApiError::conflict(
                "duplicate_glossary_term",
                "sourceTerm already exists in this project",
            ));
        }

        return Err(ApiError::internal("failed to create glossary term"));
    }

    select_glossary_term_record(&connection, &project.project_id, &glossary_term_id)
}

pub(crate) fn list_glossary_terms(
    request: GlossaryListRequest,
) -> Result<GlossaryListResponse, ApiError> {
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
            "SELECT COUNT(*) FROM glossary_terms WHERE project_id = ?1",
            params![&project.project_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?;
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                source_term,
                target_term,
                category,
                note,
                status,
                created_at,
                updated_at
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
    let mut glossary = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read glossary terms"))?
    {
        glossary.push(glossary_term_record_from_row(row)?);
    }

    Ok(GlossaryListResponse { glossary, total })
}

pub(crate) fn update_glossary_term(
    request: GlossaryUpdateRequest,
) -> Result<GlossaryTermRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_glossary_write_connection(&db_path, "update")?;
    let existing =
        select_glossary_term_record(&connection, &project.project_id, &request.glossary_term_id)?;
    let source_term = request
        .source_term
        .map(|source_term| source_term.trim().to_string())
        .unwrap_or(existing.source_term);
    if source_term.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "sourceTerm must not be empty",
        ));
    }
    let target_term = request.target_term.unwrap_or(existing.target_term);
    let category = request.category.unwrap_or(existing.category);
    let note = request.note.unwrap_or(existing.note);
    let status = request.status.unwrap_or(existing.status);
    let updated_at = next_update_timestamp(&existing.updated_at);
    let update_result = connection.execute(
        "UPDATE glossary_terms
        SET
            source_term = ?1,
            target_term = ?2,
            category = ?3,
            note = ?4,
            status = ?5,
            updated_at = ?6
        WHERE project_id = ?7 AND id = ?8",
        params![
            source_term,
            target_term,
            category,
            note,
            status,
            updated_at,
            &project.project_id,
            &request.glossary_term_id
        ],
    );

    if let Err(error) = update_result {
        if is_constraint_violation(&error) {
            return Err(ApiError::conflict(
                "duplicate_glossary_term",
                "sourceTerm already exists in this project",
            ));
        }

        return Err(ApiError::internal("failed to update glossary term"));
    }

    select_glossary_term_record(&connection, &project.project_id, &request.glossary_term_id)
}

pub(crate) fn delete_glossary_term(
    request: GlossaryDeleteRequest,
) -> Result<GlossaryDeleteResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_glossary_write_connection(&db_path, "delete")?;
    select_glossary_term_record(&connection, &project.project_id, &request.glossary_term_id)?;

    let deleted = connection
        .execute(
            "DELETE FROM glossary_terms WHERE project_id = ?1 AND id = ?2",
            params![&project.project_id, &request.glossary_term_id],
        )
        .map_err(|_| ApiError::internal("failed to delete glossary term"))?;

    if deleted == 0 {
        return Err(ApiError::not_found(
            "glossary_term_not_found",
            "glossaryTermId does not exist in this project",
        ));
    }

    Ok(GlossaryDeleteResponse {
        deleted_glossary_term_id: request.glossary_term_id,
        trace: GlossaryDeleteTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

fn open_glossary_write_connection(
    db_path: &std::path::Path,
    action: &str,
) -> Result<Connection, ApiError> {
    let connection =
        crate::storage::open_project_database(db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| ApiError::internal("failed to open project.db"))?;
    connection
        .busy_timeout(Duration::from_millis(1_000))
        .map_err(|_| ApiError::internal(&format!("failed to prepare glossary term {action}")))?;

    Ok(connection)
}

fn select_glossary_term_record(
    connection: &Connection,
    project_id: &str,
    glossary_term_id: &str,
) -> Result<GlossaryTermRecord, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                source_term,
                target_term,
                category,
                note,
                status,
                created_at,
                updated_at
            FROM glossary_terms
            WHERE project_id = ?1 AND id = ?2",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read glossary term"))?;
    let mut rows = statement
        .query(params![project_id, glossary_term_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read glossary term"))?;
    let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read glossary term"))?
    else {
        return Err(ApiError::not_found(
            "glossary_term_not_found",
            "glossaryTermId does not exist in this project",
        ));
    };

    glossary_term_record_from_row(row)
}

fn glossary_term_record_from_row(row: &Row<'_>) -> Result<GlossaryTermRecord, ApiError> {
    Ok(GlossaryTermRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        project_id: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        source_term: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        target_term: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        category: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        note: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        status: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        created_at: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        updated_at: row.get(8).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
    })
}

pub(crate) fn is_allowed_glossary_status(value: &str) -> bool {
    matches!(
        value,
        "raw_imported" | "needs_review" | "confirmed" | "manual_fixed"
    )
}
