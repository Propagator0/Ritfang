use std::{fmt, io, path::PathBuf};

pub type Result<T> = std::result::Result<T, Error>;

/// Everything that can go wrong. The messages are shown to the writer as they
/// are, so they are written for a person.
#[derive(Debug)]
pub enum Error {
    AlreadyExists(PathBuf),
    NotAProject(PathBuf),
    InUse,
    TooNew(u32),
    Damaged { path: PathBuf, why: String },
    NoSuchDocument,
    NoSuchThought,
    EmptyTitle,
    InsideItself,
    TooDeep,
    NoSuchSnapshot,
    BackupInsideProject,
    NotABackup { path: PathBuf, why: String },
    Io { path: PathBuf, source: io::Error },
}

impl Error {
    pub(crate) fn io(path: impl Into<PathBuf>, source: io::Error) -> Self {
        Error::Io { path: path.into(), source }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::AlreadyExists(p) => write!(f, "There is already something at {}.", p.display()),
            Error::NotAProject(p) => write!(
                f,
                "{} is not a Ritfang project: it has no project.json inside.",
                p.display()
            ),
            Error::InUse => write!(f, "This project is already open in another Ritfang window."),
            Error::TooNew(v) => write!(
                f,
                "This project was saved by a newer Ritfang (format {v}). Update Ritfang to open it."
            ),
            Error::Damaged { path, why } => {
                write!(f, "{} could not be understood: {why}", path.display())
            }
            Error::NoSuchDocument => write!(f, "That document is not in this project."),
            Error::NoSuchThought => write!(f, "That thought is no longer in the inbox."),
            Error::EmptyTitle => write!(f, "The project needs a name."),
            Error::InsideItself => write!(f, "A document can't be moved inside itself."),
            Error::TooDeep => {
                write!(f, "That would be more than {} levels deep.", crate::tree::MAX_DEPTH)
            }
            Error::NoSuchSnapshot => write!(f, "That snapshot no longer exists."),
            Error::BackupInsideProject => {
                write!(f, "Backups can't be kept inside the project they are protecting.")
            }
            Error::NotABackup { path, why } => {
                write!(f, "{} is not a Ritfang backup: {why}", path.display())
            }
            Error::Io { path, source } => write!(f, "{}: {source}", path.display()),
        }
    }
}

impl std::error::Error for Error {}
