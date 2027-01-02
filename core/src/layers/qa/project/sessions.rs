//! Short-lived, pull-based project QA. The HTTP server owns the sessions.
//! No background worker, project write or transaction between requests.
use super::{
    ApiError, CurrentQaRequest, Phase, ProjectQa, QaConfiguration, QaReport, Step, BATCH_SIZE,
};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

const MAX_SESSIONS: usize = 2;
const IDLE: Duration = Duration::from_secs(120);

#[derive(Default)]
pub(crate) struct Sessions(Mutex<HashMap<String, Session>>);

struct Session {
    task: ProjectQa,
    cursor: usize,
    touched: Instant,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Start {
    project_path: String,
    qa_config: QaConfiguration,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Advance {
    session_id: String,
    cursor: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Close {
    session_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress<'a> {
    session_id: &'a str,
    cursor: usize,
    total: usize,
    phase: Phase,
    offset: usize,
    done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    report: Option<QaReport>,
}

fn invalid() -> ApiError {
    ApiError::bad_request("validation_error", "invalid project QA request")
}

fn parse<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, ApiError> {
    serde_json::from_slice(body).map_err(|_| invalid())
}

fn check_id(id: &str) -> Result<(), ApiError> {
    if id.len() != 32
        || !id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(invalid());
    }
    Ok(())
}

fn busy() -> ApiError {
    ApiError::conflict("qa_busy", "another project QA operation is active")
}

impl Session {
    fn response(&self, id: &str, report: Option<QaReport>) -> Result<String, ApiError> {
        let total = self.task.order.len();
        let done = self.task.phase == Phase::Done || total == 0;
        serde_json::to_string(&Progress {
            session_id: id,
            cursor: self.cursor,
            total,
            done,
            phase: if done { Phase::Done } else { self.task.phase },
            offset: if done { total } else { self.task.offset },
            report,
        })
        .map_err(|_| ApiError::internal("cannot serialize QA progress"))
    }
}

impl Sessions {
    // Called by the nonblocking accept loop even if the UI disappears.
    pub(crate) fn expire(&self, now: Instant) {
        if let Ok(mut sessions) = self.0.try_lock() {
            sessions.retain(|_, s| now.saturating_duration_since(s.touched) < IDLE);
        }
    }

    pub(crate) fn start(&self, body: &[u8]) -> Result<String, ApiError> {
        let request: Start = parse(body)?;
        let mut sessions = self
            .0
            .lock()
            .map_err(|_| ApiError::internal("cannot access project QA"))?;
        sessions.retain(|_, s| s.touched.elapsed() < IDLE);
        if sessions.len() >= MAX_SESSIONS {
            return Err(busy());
        }
        let mut random = [0u8; 16];
        SystemRandom::new()
            .fill(&mut random)
            .map_err(|_| ApiError::internal("cannot start QA"))?;
        let id = format!("{:032x}", u128::from_be_bytes(random));
        if sessions.contains_key(&id) {
            return Err(busy());
        }
        let task = ProjectQa::start(
            CurrentQaRequest {
                project_path: request.project_path,
                segment_ids: None,
                qa_config: Some(request.qa_config),
                rules: None,
            },
            false,
        )?;
        let session = Session {
            task,
            cursor: 0,
            touched: Instant::now(),
        };
        let response = session.response(&id, None)?;
        if !session.task.order.is_empty() {
            sessions.insert(id, session);
        }
        Ok(response)
    }

    pub(crate) fn step(&self, body: &[u8]) -> Result<String, ApiError> {
        let Advance {
            session_id: id,
            cursor,
        } = parse(body)?;
        check_id(&id)?;
        let mut sessions = self
            .0
            .lock()
            .map_err(|_| ApiError::internal("cannot access project QA"))?;
        sessions.retain(|_, s| s.touched.elapsed() < IDLE);
        let session = sessions.get(&id).ok_or_else(|| {
            ApiError::not_found("qa_session_not_found", "project QA session ended")
        })?;
        if session.cursor != cursor {
            return Err(ApiError::conflict(
                "qa_cursor_mismatch",
                "unexpected project QA step",
            ));
        }
        // Remove before advancing. Failed reads must never leave a resumable task.
        let mut session = sessions.remove(&id).expect("checked under the same lock");
        let report = match session.task.step(BATCH_SIZE)? {
            Step::Preparing => None,
            Step::Checked(report) => Some(report),
            Step::Done => return Err(ApiError::internal("unexpected project QA end")),
        };
        session.cursor += 1;
        let response = session.response(&id, report)?;
        if session.task.phase != Phase::Done {
            session.touched = Instant::now();
            sessions.insert(id, session);
        }
        Ok(response)
    }

    pub(crate) fn close(&self, body: &[u8]) -> Result<String, ApiError> {
        let Close { session_id: id } = parse(body)?;
        check_id(&id)?;
        self.0
            .lock()
            .map_err(|_| ApiError::internal("cannot close QA"))?
            .remove(&id);
        Ok(r#"{"closed":true}"#.into())
    }
}
