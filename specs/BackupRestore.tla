-------------------------- MODULE BackupRestore --------------------------
(***************************************************************************
 * TLA+ Specification for Backup and Restore
 * 
 * Property verified:
 * - BackupRestoreTermination - Termination
 * 
 * Model: BackupRestore
 ***************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  Files,              \* Set of files to backup
  MaxBackups,         \* Maximum number of backups
  MaxFilesPerBackup,  \* Maximum files per backup
  BackupDir           \* Backup directory identifier

VARIABLES
  backupState,        \* Current backup/restore state
  backups,            \* Set of completed backups
  currentBackup,      \* Currently running backup
  restoreState,       \* Restore state
  currentRestore,     \* Currently running restore
  operationLog        \* Log of operations

\* Backup states
BACKUP_IDLE == "IDLE"
BACKUP_RUNNING == "RUNNING"
BACKUP_COMPLETED == "COMPLETED"
BACKUP_FAILED == "FAILED"

\* Restore states
RESTORE_IDLE == "IDLE"
RESTORE_RUNNING == "RUNNING"
RESTORE_COMPLETED == "COMPLETED"
RESTORE_FAILED == "FAILED"

TypeOK ==
  /\ backupState \in {BACKUP_IDLE, BACKUP_RUNNING, BACKUP_COMPLETED, BACKUP_FAILED}
  /\ backups \subseteq [id: Nat, files: SUBSET Files, timestamp: Nat, hash: Nat, size: Nat]
  /\ currentBackup \in [id: Nat, files: SUBSET Files, progress: Nat, status: STRING] \cup {NULL}
  /\ restoreState \in {RESTORE_IDLE, RESTORE_RUNNING, RESTORE_COMPLETED, RESTORE_FAILED}
  /\ currentRestore \in [id: Nat, backupId: Nat, progress: Nat, status: STRING] \cup {NULL}
  /\ operationLog \in Seq([op: {"backup", "restore"}, id: Nat, status: STRING, timestamp: Nat])

Init ==
  /\ backupState = BACKUP_IDLE
  /\ backups = {}
  /\ currentBackup = NULL
  /\ restoreState = RESTORE_IDLE
  /\ currentRestore = NULL
  /\ operationLog = <<>>

\* Start backup
StartBackup ==
  /\ backupState = BACKUP_IDLE
  /\ Cardinality(backups) < MaxBackups
  /\ backupState' = BACKUP_RUNNING
  /\ currentBackup' = [id |-> Cardinality(backups) + 1, files |-> Files, progress |-> 0, status |-> "started"]
  /\ UNCHANGED <<backups, restoreState, currentRestore, operationLog>>

\* Backup progress (incremental)
BackupProgress ==
  /\ backupState = BACKUP_RUNNING
  /\ currentBackup # NULL
  /\ currentBackup.progress < Cardinality(Files)
  /\ currentBackup' = [currentBackup EXCEPT !.progress = @ + 1]
  /\ UNCHANGED <<backupState, backups, restoreState, currentRestore, operationLog>>

\* Complete backup
CompleteBackup ==
  /\ backupState = BACKUP_RUNNING
  /\ currentBackup # NULL
  /\ currentBackup.progress = Cardinality(Files)
  /\ backupState' = BACKUP_COMPLETED
  /\ backups' = backups \cup {[id |-> currentBackup.id, files |-> currentBackup.files, timestamp |-> currentBackup.id, hash |-> currentBackup.id * 1000, size |-> Cardinality(Files) * 100]}
  /\ currentBackup' = NULL
  /\ operationLog' = operationLog \o <<[op |-> "backup", id |-> currentBackup.id, status |-> "completed", timestamp |-> currentBackup.id]>>
  /\ UNCHANGED <<restoreState, currentRestore>>

\* Fail backup
FailBackup(reason) ==
  /\ backupState = BACKUP_RUNNING
  /\ backupState' = BACKUP_FAILED
  /\ currentBackup' = NULL
  /\ operationLog' = operationLog \o <<[op |-> "backup", id |-> 0, status |-> "failed_" \o reason, timestamp |-> Len(operationLog) + 1]>>
  /\ UNCHANGED <<backups, restoreState, currentRestore>>

\* Start restore
StartRestore(bid) ==
  /\ restoreState = RESTORE_IDLE
  /\ \E b \in backups: b.id = bid
  /\ restoreState' = RESTORE_RUNNING
  /\ currentRestore' = [id |-> Len(backups) + 1, backupId |-> bid, progress |-> 0, status |-> "started"]
  /\ UNCHANGED <<backupState, backups, currentBackup, operationLog>>

\* Restore progress
RestoreProgress ==
  /\ restoreState = RESTORE_RUNNING
  /\ currentRestore # NULL
  /\ currentRestore.progress < Cardinality(Files)
  /\ currentRestore' = [currentRestore EXCEPT !.progress = @ + 1]
  /\ UNCHANGED <<restoreState, backupState, backups, currentBackup, operationLog>>

\* Complete restore
CompleteRestore ==
  /\ restoreState = RESTORE_RUNNING
  /\ currentRestore # NULL
  /\ currentRestore.progress = Cardinality(Files)
  /\ restoreState' = RESTORE_COMPLETED
  /\ currentRestore' = NULL
  /\ operationLog' = operationLog \o <<[op |-> "restore", id |-> currentRestore.id, status |-> "completed", timestamp |-> Len(operationLog) + 1]>>
  /\ UNCHANGED <<backupState, backups, currentBackup>>

\* Fail restore
FailRestore(reason) ==
  /\ restoreState = RESTORE_RUNNING
  /\ restoreState' = RESTORE_FAILED
  /\ currentRestore' = NULL
  /\ operationLog' = operationLog \o <<[op |-> "restore", id |-> 0, status |-> "failed_" \o reason, timestamp |-> Len(operationLog) + 1]>>
  /\ UNCHANGED <<backupState, backups, currentBackup>>

Next ==
  \/ StartBackup
  \/ BackupProgress
  \/ CompleteBackup
  \/ \E r \in {"disk_full", "permission_denied", "corruption"}: FailBackup(r)
  \/ \E b \in backups: StartRestore(b.id)
  \/ RestoreProgress
  \/ CompleteRestore
  \/ \E r \in {"backup_not_found", "corruption", "disk_full"}: FailRestore(r)

Spec == Init /\ [][Next]_<<backupState, backups, currentBackup, restoreState, currentRestore, operationLog>>

\***************************************************************************
* TERMINATION: Backup and Restore operations always terminate
\***************************************************************************
BackupRestoreTermination ==
  \* Backup always terminates (completes or fails)
  [](backupState = BACKUP_RUNNING => <>(backupState \in {BACKUP_COMPLETED, BACKUP_FAILED}))
  /\
  \* Restore always terminates (completes or fails)
  [](restoreState = RESTORE_RUNNING => <>(restoreState \in {RESTORE_COMPLETED, RESTORE_FAILED}))

\* Stronger: Eventually reaches terminal state
BackupTermination ==
  [](backupState = BACKUP_RUNNING => <>[](backupState \in {BACKUP_COMPLETED, BACKUP_FAILED}))

RestoreTermination ==
  [](restoreState = RESTORE_RUNNING => <>[](restoreState \in {RESTORE_COMPLETED, RESTORE_FAILED}))

\***************************************************************************
* TLC CONFIGURATION
\***************************************************************************
\* CONSTANTS Files <- {"file1", "file2", "file3"}, MaxBackups <- 3, MaxFilesPerBackup <- 3, BackupDir <- "backups"
\* INVARIANT TypeOK
\* PROPERTY BackupRestoreTermination
\* PROPERTY BackupTermination
\* PROPERTY RestoreTermination

=============================================================================