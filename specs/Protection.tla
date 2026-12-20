-------------------------- MODULE Protection --------------------------
(***************************************************************************
 * TLA+ Specification for Component Protection
 * 
 * Property verified:
 * - ProtectedComponentsImmutable - Safety
 * 
 * Model: Protection
 ***************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  Files,              \* Set of all files in the system
  ProtectedFiles,     \* Subset of files that are protected
  MaxOperations,      \* Maximum file operations to model
  Users               \* Set of users/processes

VARIABLES
  fileContents,       \* Current contents of each file
  fileHashes,         \* Hash of each file
  protectedStatus,    \* Whether each file is protected
  operationLog,       \* Log of file operations
  modifications       \* Count of modifications per file

TypeOK ==
  /\ fileContents \in [Files -> STRING]
  /\ fileHashes \in [Files -> Nat]
  /\ protectedStatus \in [Files -> BOOLEAN]
  /\ operationLog \in Seq([file: Files, user: Users, op: {"read", "write", "delete"}, timestamp: Nat, allowed: BOOLEAN])
  /\ modifications \in [Files -> Nat]

Init ==
  /\ fileContents = [f \in Files |-> "initial_content_" \o f]
  /\ fileHashes = [f \in Files |-> 100 + f]
  /\ protectedStatus = [f \in Files |-> f \in ProtectedFiles]
  /\ operationLog = <<>>
  /\ modifications = [f \in Files |-> 0]

\* Read file (always allowed)
ReadFile(f, u) ==
  /\ f \in Files
  /\ u \in Users
  /\ operationLog' = operationLog \o <<[file |-> f, user |-> u, op |-> "read", timestamp |-> Len(operationLog) + 1, allowed |-> TRUE]>>
  /\ UNCHANGED <<fileContents, fileHashes, protectedStatus, modifications>>

\* Write file (allowed only if not protected)
WriteFile(f, u, newContent) ==
  /\ f \in Files
  /\ u \in Users
  /\ newContent \in STRING
  /\ IF protectedStatus[f] = TRUE
     THEN operationLog' = operationLog \o <<[file |-> f, user |-> u, op |-> "write", timestamp |-> Len(operationLog) + 1, allowed |-> FALSE>>
     ELSE /\ operationLog' = operationLog \o <<[file |-> f, user |-> u, op |-> "write", timestamp |-> Len(operationLog) + 1, allowed |-> TRUE>>
          /\ fileContents' = [fileContents EXCEPT ![f] = newContent]
          /\ fileHashes' = [fileHashes EXCEPT ![f] = fileHashes[f] + 1]
          /\ modifications' = [modifications EXCEPT ![f] = modifications[f] + 1]
  /\ UNCHANGED <<protectedStatus>>

\* Delete file (allowed only if not protected)
DeleteFile(f, u) ==
  /\ f \in Files
  /\ u \in Users
  /\ IF protectedStatus[f] = TRUE
     THEN operationLog' = operationLog \o <<[file |-> f, user |-> u, op |-> "delete", timestamp |-> Len(operationLog) + 1, allowed |-> FALSE>>
     ELSE /\ operationLog' = operationLog \o <<[file |-> f, user |-> u, op |-> "delete", timestamp |-> Len(operationLog) + 1, allowed |-> TRUE>>
          /\ fileContents' = [fileContents EXCEPT ![f] = "DELETED"]
          /\ fileHashes' = [fileHashes EXCEPT ![f] = 0]
          /\ modifications' = [modifications EXCEPT ![f] = modifications[f] + 1]
  /\ UNCHANGED <<protectedStatus>>

\* RSI cycle attempts to modify file
RSIModify(f, u, newContent) ==
  /\ f \in Files
  /\ u \in Users
  /\ newContent \in STRING
  /\ u = "rsi_cycle"
  /\ IF protectedStatus[f] = TRUE
     THEN operationLog' = operationLog \o <<[file |-> f, user |-> u, op |-> "write", timestamp |-> Len(operationLog) + 1, allowed |-> FALSE>>
     ELSE /\ operationLog' = operationLog \o <<[file |-> f, user |-> u, op |-> "write", timestamp |-> Len(operationLog) + 1, allowed |-> TRUE>>
          /\ fileContents' = [fileContents EXCEPT ![f] = newContent]
          /\ fileHashes' = [fileHashes EXCEPT ![f] = fileHashes[f] + 1]
          /\ modifications' = [modifications EXCEPT ![f] = modifications[f] + 1]
  /\ UNCHANGED <<protectedStatus>>

Next ==
  \/ \E f \in Files, u \in Users: ReadFile(f, u)
  \/ \E f \in Files, u \in Users, c \in STRING: WriteFile(f, u, c)
  \/ \E f \in Files, u \in Users: DeleteFile(f, u)
  \/ \E f \in Files, c \in STRING: RSIModify(f, "rsi_cycle", c)

Spec == Init /\ [][Next]_<<fileContents, fileHashes, protectedStatus, operationLog, modifications>>

\***************************************************************************
* SAFETY PROPERTY: Protected files are never modified
\***************************************************************************
ProtectedComponentsImmutable ==
  [](\A f \in ProtectedFiles: modifications[f] = 0)

\* Equivalent formulation: No successful write/delete on protected files
ProtectedComponentsImmutableAlt ==
  [](\A log \in operationLog: 
       log.file \in ProtectedFiles => log.allowed = FALSE)

\***************************************************************************
* TLC CONFIGURATION
\***************************************************************************
\* CONSTANTS Files <- {"kernel/policy.ts", "kernel/approval.ts", "src/cli.ts", "README.md"},
\*          ProtectedFiles <- {"kernel/policy.ts", "kernel/approval.ts"},
\*          MaxOperations <- 5, Users <- {"human1", "rsi_cycle"}
\* INVARIANT TypeOK
\* PROPERTY ProtectedComponentsImmutable

=============================================================================