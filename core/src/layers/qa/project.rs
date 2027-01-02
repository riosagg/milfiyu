//! Bounded, read-only steps for a single current-settings project check.
pub(crate) mod sessions;
use super::{
    checkers::Passage, report_configured, saved_state, ApiError, CurrentQaRequest, QaConfiguration,
    QaReport, QaRules, QaTarget,
};
use crate::layers::{
    context_preview::{qa_references, QaReferences},
    dialogue::{japanese, SpanScanner},
    names::NameIndex,
};
use crate::projects::{open_project, OpenProjectRequest};
use crate::{storage::open_project_database, validated_project_path};
use rusqlite::{Connection, OpenFlags};

pub(crate) const BATCH_SIZE: usize = 500;

#[derive(PartialEq, Eq, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Source,
    Dialogue,
    Check,
    Done,
}

pub(crate) struct ProjectQa {
    db: Connection,
    version: i64,
    order: Vec<(i64, String)>,
    config: QaConfiguration,
    rules: QaRules,
    refs: QaReferences,
    source: SpanScanner,
    passages: Vec<Passage>,
    phase: Phase,
    offset: usize,
}

pub(crate) enum Step {
    Preparing,
    Checked(QaReport),
    Done,
}

fn db_error(_: rusqlite::Error) -> ApiError {
    ApiError::bad_request("invalid_project_db", "failed to read project QA data")
}

fn version(db: &Connection) -> Result<i64, ApiError> {
    db.query_row("PRAGMA data_version", [], |row| row.get(0))
        .map_err(db_error)
}

impl ProjectQa {
    // The original endpoint uses a bounded probe and still rejects 501 targets.
    pub(crate) fn start(request: CurrentQaRequest, single_batch: bool) -> Result<Self, ApiError> {
        if request.segment_ids.is_some() {
            return Err(ApiError::bad_request(
                "validation_error",
                "project QA cannot take a selection",
            ));
        }
        let (rules, config) = request.configuration()?;
        let project = open_project(OpenProjectRequest {
            project_path: request.project_path,
        })?;
        let path = validated_project_path(&project.project_path)?.join("project.db");
        let db =
            open_project_database(&path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(db_error)?;
        let version = version(&db)?;
        super::validate_project_configuration(&project.project_path, &config)?;
        let limit = if single_batch {
            (BATCH_SIZE + 1) as i64
        } else {
            -1
        };
        let order = db
            .prepare(
                "SELECT rowid, id FROM segments WHERE project_id=?1
             ORDER BY display_order, import_order, rowid LIMIT ?2",
            )
            .map_err(db_error)?
            .query_map(rusqlite::params![project.project_id, limit], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        if single_batch && order.len() > BATCH_SIZE {
            return Err(super::target_limit());
        }
        let names = config.needs("character_names");
        let refs = if order.is_empty() {
            QaReferences::default()
        } else {
            qa_references(
                &db,
                &project.project_id,
                names,
                names || config.needs("applied_mandatory_terms"),
            )?
        };
        let phase = if !order.is_empty()
            && japanese(&project.target_language)
            && config.needs("saved_dialogue")
        {
            Phase::Source
        } else {
            Phase::Check
        };
        let task = Self {
            db,
            version,
            order,
            config,
            rules,
            refs,
            phase,
            offset: 0,
            source: SpanScanner::default(),
            passages: Vec::new(),
        };
        task.verify()?;
        Ok(task)
    }

    fn verify(&self) -> Result<(), ApiError> {
        if version(&self.db)? != self.version {
            return Err(super::state_changed());
        }
        Ok(())
    }

    // No transaction or statement survives a step. Discard this task on error.
    pub(crate) fn step(&mut self, size: usize) -> Result<Step, ApiError> {
        if !(1..=BATCH_SIZE).contains(&size) {
            return Err(ApiError::bad_request(
                "validation_error",
                "invalid QA batch size",
            ));
        }
        if self.phase == Phase::Done {
            return Ok(Step::Done);
        }
        self.verify()?;
        let end = (self.offset + size).min(self.order.len());
        let result = self.read_batch(end)?;
        self.verify()?;
        self.offset = end;
        if end == self.order.len() {
            self.offset = 0;
            self.phase = match self.phase {
                Phase::Source if !self.source.spans.is_empty() => {
                    self.passages
                        .resize_with(self.source.spans.len(), Passage::default);
                    Phase::Dialogue
                }
                Phase::Source | Phase::Dialogue => Phase::Check,
                Phase::Check | Phase::Done => Phase::Done,
            };
        }
        Ok(result)
    }

    fn read_batch(&mut self, end: usize) -> Result<Step, ApiError> {
        let batch = &self.order[self.offset..end];
        let db = self.db.transaction().map_err(db_error)?;
        if self.phase == Phase::Source {
            let mut query = db.prepare("SELECT COALESCE(corrected_source_text,source_text) FROM segments WHERE rowid=?1 AND id=?2").map_err(db_error)?;
            for (key, id) in batch {
                let line: String = query.query_row((key, id), |r| r.get(0)).map_err(db_error)?;
                self.source.push(&line);
            }
            return Ok(Step::Preparing);
        }

        let mut names = NameIndex::default();
        let use_source = self.phase == Phase::Check
            && (!self.refs.names.is_empty() || !self.refs.terms.is_empty());
        if use_source {
            for (name, target) in &self.refs.names {
                names.add(name, target);
            }
        }
        let mut query = db
            .prepare(
                "SELECT display_order, translated_text, translation_status,
             CASE WHEN ?3 THEN COALESCE(corrected_source_text,source_text) END
             FROM segments WHERE rowid=?1 AND id=?2",
            )
            .map_err(db_error)?;
        let mut segments = Vec::new();
        let spans = &self.source.spans;
        let mut pos = spans.partition_point(|s| *s.end() < self.offset);
        for (i, (key, id)) in (self.offset..end).zip(batch) {
            while pos < spans.len() && *spans[pos].end() < i {
                pos += 1;
            }
            let span = spans.get(pos).filter(|s| s.contains(&i));
            if self.phase == Phase::Dialogue && span.is_none() {
                continue;
            }
            let (order, text, status, source): (i64, Option<String>, String, Option<String>) =
                query
                    .query_row((key, id, use_source), |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                    })
                    .map_err(db_error)?;
            let state = saved_state(&status);
            if self.phase == Phase::Dialogue {
                let available = text
                    .as_deref()
                    .filter(|s| state == "available" && !s.trim().is_empty());
                self.passages[pos].push(i, id, available, &self.config);
                continue;
            }

            let source = source.as_deref().unwrap_or_default();
            let mandatory_terms: Vec<_> = self
                .refs
                .terms
                .iter()
                .filter(|(term, _)| source.contains(term))
                .cloned()
                .collect();
            let target = QaTarget {
                segment_id: id.clone(),
                display_order_number: Some(order),
                names: names.matches(source, &mandatory_terms),
                mandatory_terms,
                dialogue: Some(
                    span.map(|s| self.passages[pos].evidence(i, s, &self.config))
                        .unwrap_or_default(),
                ),
            };
            segments.push(super::check_saved(
                &target,
                text.as_deref(),
                state,
                &self.config,
            ));
        }

        if self.phase == Phase::Dialogue {
            return Ok(Step::Preparing);
        }
        let ids: Vec<_> = batch.iter().map(|(_, id)| id.clone()).collect();
        if !segments.iter().map(|row| &row.segment_id).eq(&ids) {
            return Err(ApiError::internal("unexpected project QA segment order"));
        }
        Ok(Step::Checked(report_configured(
            "current_settings",
            "saved_current",
            self.rules.clone(),
            segments,
            &ids,
            self.config.clone(),
        )))
    }
}

pub(super) fn single_batch(request: CurrentQaRequest) -> Result<QaReport, ApiError> {
    let mut task = ProjectQa::start(request, true)?;
    loop {
        match task.step(BATCH_SIZE)? {
            Step::Preparing => continue,
            Step::Checked(report) => return Ok(report),
            Step::Done => return Err(ApiError::internal("missing project QA report")),
        }
    }
}
