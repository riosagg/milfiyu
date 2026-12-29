use std::time::Duration;

use rusqlite::{params, Connection, OpenFlags, Row};
use serde::Serialize;

use crate::projects::{open_project, OpenProjectRequest};
use crate::{
    current_millis, current_timestamp, is_constraint_violation, next_update_timestamp, short_hash,
    validated_project_path, ApiError,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RelationCreateRequest {
    pub(crate) project_path: String,
    pub(crate) speaker_character_id: String,
    pub(crate) listener_character_id: String,
    pub(crate) relation_label: Option<String>,
    pub(crate) addressing: Option<String>,
    pub(crate) tone_note: Option<String>,
    pub(crate) translation_note: Option<String>,
    pub(crate) status: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RelationListRequest {
    pub(crate) project_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RelationUpdateRequest {
    pub(crate) project_path: String,
    pub(crate) relation_id: String,
    pub(crate) speaker_character_id: Option<String>,
    pub(crate) listener_character_id: Option<String>,
    pub(crate) relation_label: Option<Option<String>>,
    pub(crate) addressing: Option<Option<String>>,
    pub(crate) tone_note: Option<Option<String>>,
    pub(crate) translation_note: Option<Option<String>>,
    pub(crate) status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RelationDeleteRequest {
    pub(crate) project_path: String,
    pub(crate) relation_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RelationRecord {
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) speaker_character_id: String,
    pub(crate) listener_character_id: String,
    pub(crate) relation_label: Option<String>,
    pub(crate) addressing: Option<String>,
    pub(crate) tone_note: Option<String>,
    pub(crate) translation_note: Option<String>,
    pub(crate) status: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RelationListResponse {
    pub(crate) relations: Vec<RelationRecord>,
    pub(crate) total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RelationDeleteResponse {
    pub(crate) deleted_relation_id: String,
    pub(crate) trace: RelationDeleteTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RelationDeleteTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

pub(crate) fn create_relation(request: RelationCreateRequest) -> Result<RelationRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_relation_write_connection(&db_path, "create")?;
    let now = current_timestamp();
    let speaker_character_id =
        normalized_required_relation_id(request.speaker_character_id, "speakerCharacterId")?;
    let listener_character_id =
        normalized_required_relation_id(request.listener_character_id, "listenerCharacterId")?;
    let relation_id = format!(
        "rel_{}_{}",
        current_millis(),
        short_hash(format!("{speaker_character_id}->{listener_character_id}").as_bytes())
    );
    let insert_result = connection.execute(
        "INSERT INTO character_relations (
            id,
            project_id,
            speaker_character_id,
            listener_character_id,
            relation_label,
            addressing,
            tone_note,
            translation_note,
            status,
            created_at,
            updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            &relation_id,
            &project.project_id,
            &speaker_character_id,
            &listener_character_id,
            &request.relation_label,
            &request.addressing,
            &request.tone_note,
            &request.translation_note,
            &request.status,
            &now,
            &now
        ],
    );

    if let Err(error) = insert_result {
        if is_constraint_violation(&error) {
            return Err(ApiError::conflict(
                "duplicate_character_relation",
                "speakerCharacterId and listenerCharacterId already exist in this project",
            ));
        }

        return Err(ApiError::internal("failed to create character relation"));
    }

    select_relation_record(&connection, &project.project_id, &relation_id)
}

pub(crate) fn list_relations(
    request: RelationListRequest,
) -> Result<RelationListResponse, ApiError> {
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
            "SELECT COUNT(*) FROM character_relations WHERE project_id = ?1",
            params![&project.project_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?;
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                speaker_character_id,
                listener_character_id,
                relation_label,
                addressing,
                tone_note,
                translation_note,
                status,
                created_at,
                updated_at
            FROM character_relations
            WHERE project_id = ?1
            ORDER BY speaker_character_id ASC, listener_character_id ASC, rowid ASC",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to query character relations")
        })?;
    let mut rows = statement.query(params![&project.project_id]).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query character relations")
    })?;
    let mut relations = Vec::new();

    while let Some(row) = rows.next().map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to read character relations")
    })? {
        relations.push(relation_record_from_row(row)?);
    }

    Ok(RelationListResponse { relations, total })
}

pub(crate) fn update_relation(request: RelationUpdateRequest) -> Result<RelationRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_relation_write_connection(&db_path, "update")?;
    let existing = select_relation_record(&connection, &project.project_id, &request.relation_id)?;
    let speaker_character_id = match request.speaker_character_id {
        Some(value) => normalized_required_relation_id(value, "speakerCharacterId")?,
        None => existing.speaker_character_id,
    };
    let listener_character_id = match request.listener_character_id {
        Some(value) => normalized_required_relation_id(value, "listenerCharacterId")?,
        None => existing.listener_character_id,
    };
    let relation_label = request.relation_label.unwrap_or(existing.relation_label);
    let addressing = request.addressing.unwrap_or(existing.addressing);
    let tone_note = request.tone_note.unwrap_or(existing.tone_note);
    let translation_note = request
        .translation_note
        .unwrap_or(existing.translation_note);
    let status = request.status.unwrap_or(existing.status);
    let updated_at = next_update_timestamp(&existing.updated_at);
    let update_result = connection.execute(
        "UPDATE character_relations
        SET
            speaker_character_id = ?1,
            listener_character_id = ?2,
            relation_label = ?3,
            addressing = ?4,
            tone_note = ?5,
            translation_note = ?6,
            status = ?7,
            updated_at = ?8
        WHERE project_id = ?9 AND id = ?10",
        params![
            speaker_character_id,
            listener_character_id,
            relation_label,
            addressing,
            tone_note,
            translation_note,
            status,
            updated_at,
            &project.project_id,
            &request.relation_id
        ],
    );

    if let Err(error) = update_result {
        if is_constraint_violation(&error) {
            return Err(ApiError::conflict(
                "duplicate_character_relation",
                "speakerCharacterId and listenerCharacterId already exist in this project",
            ));
        }

        return Err(ApiError::internal("failed to update character relation"));
    }

    select_relation_record(&connection, &project.project_id, &request.relation_id)
}

pub(crate) fn delete_relation(
    request: RelationDeleteRequest,
) -> Result<RelationDeleteResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_relation_write_connection(&db_path, "delete")?;
    select_relation_record(&connection, &project.project_id, &request.relation_id)?;

    let deleted = connection
        .execute(
            "DELETE FROM character_relations WHERE project_id = ?1 AND id = ?2",
            params![&project.project_id, &request.relation_id],
        )
        .map_err(|_| ApiError::internal("failed to delete character relation"))?;

    if deleted == 0 {
        return Err(ApiError::not_found(
            "character_relation_not_found",
            "relationId does not exist in this project",
        ));
    }

    Ok(RelationDeleteResponse {
        deleted_relation_id: request.relation_id,
        trace: RelationDeleteTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

fn open_relation_write_connection(
    db_path: &std::path::Path,
    action: &str,
) -> Result<Connection, ApiError> {
    let connection =
        crate::storage::open_project_database(db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| ApiError::internal("failed to open project.db"))?;
    connection
        .busy_timeout(Duration::from_millis(1_000))
        .map_err(|_| {
            ApiError::internal(&format!("failed to prepare character relation {action}"))
        })?;

    Ok(connection)
}

fn select_relation_record(
    connection: &Connection,
    project_id: &str,
    relation_id: &str,
) -> Result<RelationRecord, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                speaker_character_id,
                listener_character_id,
                relation_label,
                addressing,
                tone_note,
                translation_note,
                status,
                created_at,
                updated_at
            FROM character_relations
            WHERE project_id = ?1 AND id = ?2",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relation")
        })?;
    let mut rows = statement
        .query(params![project_id, relation_id])
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relation")
        })?;
    let Some(row) = rows.next().map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to read character relation")
    })?
    else {
        return Err(ApiError::not_found(
            "character_relation_not_found",
            "relationId does not exist in this project",
        ));
    };

    relation_record_from_row(row)
}

fn relation_record_from_row(row: &Row<'_>) -> Result<RelationRecord, ApiError> {
    Ok(RelationRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        project_id: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        speaker_character_id: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        listener_character_id: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        relation_label: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        addressing: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        tone_note: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        translation_note: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        status: row.get(8).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        created_at: row.get(9).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        updated_at: row.get(10).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
    })
}

fn normalized_required_relation_id(
    value: String,
    field_name: &'static str,
) -> Result<String, ApiError> {
    let trimmed = value.trim().to_string();

    if trimmed.is_empty() {
        Err(ApiError::bad_request(
            "validation_error",
            &format!("{field_name} must not be empty"),
        ))
    } else {
        Ok(trimmed)
    }
}

pub(crate) fn is_allowed_relation_status(value: &str) -> bool {
    matches!(
        value,
        "raw_imported" | "needs_review" | "confirmed" | "manual_fixed"
    )
}
