//! Keep the bundled Core tied to this Desktop process even on abrupt termination.
use std::{
    mem::size_of_val,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    process::Child,
};
use windows::Win32::{
    Foundation::HANDLE,
    System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    },
};

pub fn attach(child: &Child) -> windows::core::Result<OwnedHandle> {
    // No name or inheritable handle. Desktop holds the only job handle.
    let raw = unsafe { CreateJobObjectW(None, None)? };
    // SAFETY: CreateJobObjectW returned a new, valid handle. Transfer ownership once.
    let job = unsafe { OwnedHandle::from_raw_handle(raw.0) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: Both handles and the correctly sized limits struct stay live for these calls.
    // Use the original child handle so a recycled PID cannot target another process.
    unsafe {
        SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            size_of_val(&limits) as u32,
        )?;
        AssignProcessToJobObject(raw, HANDLE(child.as_raw_handle()))?;
    }
    Ok(job)
}
