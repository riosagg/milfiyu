use std::time::Duration;

use rusqlite::{params, Connection, OpenFlags, Row};
use serde::Serialize;

use crate::projects::{open_project, OpenProjectRequest};
use crate::{
    current_millis, current_timestamp, is_constraint_violation, next_update_timestamp, short_hash,
    validated_project_path, ApiError,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CharacterCreateRequest {
    pub(crate) project_path: String,
    pub(crate) display_name: String,
    pub(crate) target_name: Option<String>,
    pub(crate) aliases: Vec<String>,
    pub(crate) role: Option<String>,
    pub(crate) profile: Option<String>,
    pub(crate) speech_style: Option<String>,
    pub(crate) first_person: Option<String>,
    pub(crate) second_person: Option<String>,
    pub(crate) status: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CharacterListRequest {
    pub(crate) project_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CharacterUpdateRequest {
    pub(crate) project_path: String,
    pub(crate) character_id: String,
    pub(crate) display_name: Option<String>,
    pub(crate) target_name: Option<Option<String>>,
    pub(crate) aliases: Option<Vec<String>>,
    pub(crate) role: Option<Option<String>>,
    pub(crate) profile: Option<Option<String>>,
    pub(crate) speech_style: Option<Option<String>>,
    pub(crate) first_person: Option<Option<String>>,
    pub(crate) second_person: Option<Option<String>>,
    pub(crate) status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CharacterDeleteRequest {
    pub(crate) project_path: String,
    pub(crate) character_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CharacterRecord {
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) display_name: String,
    pub(crate) target_name: Option<String>,
    pub(crate) aliases: Vec<String>,
    pub(crate) role: Option<String>,
    pub(crate) profile: Option<String>,
    pub(crate) speech_style: Option<String>,
    pub(crate) first_person: Option<String>,
    pub(crate) second_person: Option<String>,
    pub(crate) status: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CharacterListResponse {
    pub(crate) characters: Vec<CharacterRecord>,
    pub(crate) total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CharacterDeleteResponse {
    pub(crate) deleted_character_id: String,
    pub(crate) trace: CharacterDeleteTrace,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CharacterDeleteTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

pub(crate) fn create_character(
    request: CharacterCreateRequest,
) -> Result<CharacterRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_character_write_connection(&db_path, "create")?;
    let now = current_timestamp();
    let character_id = format!(
        "char_{}_{}",
        current_millis(),
        short_hash(request.display_name.as_bytes())
    );
    let aliases = normalized_aliases(request.aliases);
    let aliases_json = aliases_json(&aliases)?;
    let insert_result = connection.execute(
        "INSERT INTO characters (
            id,
            project_id,
            display_name,
            target_name,
            aliases_json,
            role,
            profile,
            speech_style,
            first_person,
            second_person,
            status,
            created_at,
            updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            &character_id,
            &project.project_id,
            &request.display_name,
            &request.target_name,
            aliases_json,
            &request.role,
            &request.profile,
            &request.speech_style,
            &request.first_person,
            &request.second_person,
            &request.status,
            &now,
            &now
        ],
    );

    if let Err(error) = insert_result {
        if is_constraint_violation(&error) {
            return Err(ApiError::conflict(
                "duplicate_character",
                "displayName already exists in this project",
            ));
        }

        return Err(ApiError::internal("failed to create character"));
    }

    select_character_record(&connection, &project.project_id, &character_id)
}

pub(crate) fn list_characters(
    request: CharacterListRequest,
) -> Result<CharacterListResponse, ApiError> {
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
            "SELECT COUNT(*) FROM characters WHERE project_id = ?1",
            params![&project.project_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read characters"))?;
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                display_name,
                target_name,
                aliases_json,
                role,
                profile,
                speech_style,
                first_person,
                second_person,
                status,
                created_at,
                updated_at
            FROM characters
            WHERE project_id = ?1
            ORDER BY rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query characters"))?;
    let mut rows = statement
        .query(params![&project.project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query characters"))?;
    let mut characters = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read characters"))?
    {
        characters.push(character_record_from_row(row)?);
    }

    Ok(CharacterListResponse { characters, total })
}

pub(crate) fn update_character(
    request: CharacterUpdateRequest,
) -> Result<CharacterRecord, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_character_write_connection(&db_path, "update")?;
    let existing =
        select_character_record(&connection, &project.project_id, &request.character_id)?;
    let display_name = request.display_name.unwrap_or(existing.display_name);
    let target_name = request.target_name.unwrap_or(existing.target_name);
    let aliases = normalized_aliases(request.aliases.unwrap_or(existing.aliases));
    let role = request.role.unwrap_or(existing.role);
    let profile = request.profile.unwrap_or(existing.profile);
    let speech_style = request.speech_style.unwrap_or(existing.speech_style);
    let first_person = request.first_person.unwrap_or(existing.first_person);
    let second_person = request.second_person.unwrap_or(existing.second_person);
    let status = request.status.unwrap_or(existing.status);
    let updated_at = next_update_timestamp(&existing.updated_at);
    let aliases_json = aliases_json(&aliases)?;
    let update_result = connection.execute(
        "UPDATE characters
        SET
            display_name = ?1,
            target_name = ?2,
            aliases_json = ?3,
            role = ?4,
            profile = ?5,
            speech_style = ?6,
            first_person = ?7,
            second_person = ?8,
            status = ?9,
            updated_at = ?10
        WHERE project_id = ?11 AND id = ?12",
        params![
            display_name,
            target_name,
            aliases_json,
            role,
            profile,
            speech_style,
            first_person,
            second_person,
            status,
            updated_at,
            &project.project_id,
            &request.character_id
        ],
    );

    if let Err(error) = update_result {
        if is_constraint_violation(&error) {
            return Err(ApiError::conflict(
                "duplicate_character",
                "displayName already exists in this project",
            ));
        }

        return Err(ApiError::internal("failed to update character"));
    }

    select_character_record(&connection, &project.project_id, &request.character_id)
}

pub(crate) fn delete_character(
    request: CharacterDeleteRequest,
) -> Result<CharacterDeleteResponse, ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection = open_character_write_connection(&db_path, "delete")?;
    select_character_record(&connection, &project.project_id, &request.character_id)?;
    let reference_count =
        character_reference_count(&connection, &project.project_id, &request.character_id)?;

    if reference_count > 0 {
        return Err(ApiError::conflict(
            "character_referenced",
            "character is referenced by existing data and cannot be permanently deleted",
        ));
    }

    let deleted = connection
        .execute(
            "DELETE FROM characters WHERE project_id = ?1 AND id = ?2",
            params![&project.project_id, &request.character_id],
        )
        .map_err(|_| ApiError::internal("failed to delete character"))?;

    if deleted == 0 {
        return Err(ApiError::not_found(
            "character_not_found",
            "characterId does not exist in this project",
        ));
    }

    Ok(CharacterDeleteResponse {
        deleted_character_id: request.character_id,
        trace: CharacterDeleteTrace {
            provider_called: false,
            persisted: true,
        },
    })
}

fn open_character_write_connection(
    db_path: &std::path::Path,
    action: &str,
) -> Result<Connection, ApiError> {
    let connection =
        crate::storage::open_project_database(db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| ApiError::internal("failed to open project.db"))?;
    connection
        .busy_timeout(Duration::from_millis(1_000))
        .map_err(|_| ApiError::internal(&format!("failed to prepare character {action}")))?;

    Ok(connection)
}

fn select_character_record(
    connection: &Connection,
    project_id: &str,
    character_id: &str,
) -> Result<CharacterRecord, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                project_id,
                display_name,
                target_name,
                aliases_json,
                role,
                profile,
                speech_style,
                first_person,
                second_person,
                status,
                created_at,
                updated_at
            FROM characters
            WHERE project_id = ?1 AND id = ?2",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read character"))?;
    let mut rows = statement
        .query(params![project_id, character_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read character"))?;
    let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read character"))?
    else {
        return Err(ApiError::not_found(
            "character_not_found",
            "characterId does not exist in this project",
        ));
    };

    character_record_from_row(row)
}

fn character_reference_count(
    connection: &Connection,
    project_id: &str,
    character_id: &str,
) -> Result<i64, ApiError> {
    connection
        .query_row(
            "SELECT
                (SELECT COUNT(*) FROM segments
                    WHERE project_id = ?1 AND (speaker_id = ?2 OR listener_id = ?2))
                +
                (SELECT COUNT(*) FROM character_relations
                    WHERE project_id = ?1 AND (speaker_character_id = ?2 OR listener_character_id = ?2))",
            params![project_id, character_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to check character references"))
}

fn character_record_from_row(row: &Row<'_>) -> Result<CharacterRecord, ApiError> {
    let aliases_json: String = row
        .get(4)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read characters"))?;
    let aliases = aliases_from_json(&aliases_json)?;

    Ok(CharacterRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        project_id: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        display_name: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        target_name: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        aliases,
        role: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        profile: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        speech_style: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        first_person: row.get(8).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        second_person: row.get(9).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        status: row.get(10).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        created_at: row.get(11).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        updated_at: row.get(12).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
    })
}

pub(crate) fn normalized_aliases(aliases: Vec<String>) -> Vec<String> {
    aliases
        .into_iter()
        .filter_map(|alias| {
            let alias = alias.trim();

            if alias.is_empty() {
                None
            } else {
                Some(alias.to_string())
            }
        })
        .collect()
}

fn aliases_json(aliases: &[String]) -> Result<String, ApiError> {
    serde_json::to_string(aliases).map_err(|_| ApiError::internal("failed to serialize aliases"))
}

fn aliases_from_json(raw: &str) -> Result<Vec<String>, ApiError> {
    let value: serde_json::Value = serde_json::from_str(raw).map_err(|_| {
        ApiError::bad_request(
            "invalid_aliases_json",
            "character aliases_json must be a JSON array of strings",
        )
    })?;
    let Some(values) = value.as_array() else {
        return Err(ApiError::bad_request(
            "invalid_aliases_json",
            "character aliases_json must be a JSON array of strings",
        ));
    };
    let mut aliases = Vec::new();

    for value in values {
        let Some(alias) = value.as_str() else {
            return Err(ApiError::bad_request(
                "invalid_aliases_json",
                "character aliases_json must be a JSON array of strings",
            ));
        };
        aliases.push(alias.to_string());
    }

    Ok(aliases)
}

pub(crate) fn is_allowed_character_status(value: &str) -> bool {
    matches!(
        value,
        "raw_imported" | "ai_suggested" | "needs_review" | "confirmed" | "manual_fixed"
    )
}
