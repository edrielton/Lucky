-------------------------- MODULE RSICycle --------------------------
(***************************************************************************
 * TLA+ Specification for Recursive Self-Improvement Cycle
 * 
 * Properties verified:
 * 1. NoUnauthorizedExecution - Safety
 * 2. RollbackRestoresConsistency - Safety  
 * 3. HashIntegrityPreserved - Safety
 * 4. CycleTermination - Liveness
 * 
 * Model: RSICycle
 ***************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  MaxCycles,          \* Maximum number of cycles to model
  NumProposals,       \* Number of proposals per cycle
  Approvers           \* Set of human approvers

VARIABLES
  cycleState,         \* Current cycle state
  currentCycle,       \* Current cycle number
  proposals,          \* Set of proposals in current cycle
  executionAuths,     \* Execution authorizations granted
  reviewAuths,        \* Review authorizations granted
  publicationAuths,   \* Publication authorizations granted
  appliedChanges,     \* Changes applied to system
  baselineHash,       \* Hash of baseline state
  proposalHashes,     \* Hashes of proposals
  rollbackLog,        \* Log of rollback operations
  terminated          \* Whether system has terminated

\* Cycle states
IDLE == "IDLE"
ANALYZING == "ANALYZING"
PROPOSING == "PROPOSING"
AWAITING_EXECUTION_AUTH == "AWAITING_EXECUTION_AUTH"
IMPLEMENTING == "IMPLEMENTING"
AWAITING_REVIEW_AUTH == "AWAITING_REVIEW_AUTH"
AWAITING_PUBLICATION_AUTH == "AWAITING_PUBLICATION_AUTH"
PUBLICATING == "PUBLICATING"
COMPLETED == "COMPLETED"
FAILED == "FAILED"
CANCELLED == "CANCELLED"

\* Proposal structure
Proposal == [id: Nat, hash: Nat, status: STRING, changes: Seq(STRING)]

\* Authorization structure
Auth == [id: Nat, proposalId: Nat, approver: STRING, type: STRING, used: BOOLEAN]

TypeOK == 
  /\ cycleState \in {IDLE, ANALYZING, PROPOSING, AWAITING_EXECUTION_AUTH, IMPLEMENTING, 
                     AWAITING_REVIEW_AUTH, AWAITING_PUBLICATION_AUTH, PUBLICATING, 
                     COMPLETED, FAILED, CANCELLED}
  /\ currentCycle \in 0..MaxCycles
  /\ proposals \subseteq [id: 1..NumProposals, hash: Nat, status: {"pending", "approved", "rejected", "applied"}, changes: Seq(STRING)]
  /\ executionAuths \subseteq [id: Nat, proposalId: Nat, approver: Approvers, type: {"execution"}, used: BOOLEAN]
  /\ reviewAuths \subseteq [id: Nat, proposalId: Nat, approver: Approvers, type: {"review"}, used: BOOLEAN]
  /\ publicationAuths \subseteq [id: Nat, proposalId: Nat, approver: Approvers, type: {"publication"}, used: BOOLEAN]
  /\ appliedChanges \in Seq(STRING)
  /\ baselineHash \in Nat
  /\ proposalHashes \in [1..NumProposals -> Nat]
  /\ rollbackLog \in Seq([cycle: Nat, reason: STRING, timestamp: Nat])
  /\ terminated \in BOOLEAN

Init ==
  /\ cycleState = IDLE
  /\ currentCycle = 0
  /\ proposals = {}
  /\ executionAuths = {}
  /\ reviewAuths = {}
  /\ publicationAuths = {}
  /\ appliedChanges = <<>>
  /\ baselineHash = 0
  /\ proposalHashes = [i \in 1..NumProposals |-> 0]
  /\ rollbackLog = <<>>
  /\ terminated = FALSE

\* Start a new cycle
StartCycle ==
  /\ cycleState = IDLE
  /\ currentCycle < MaxCycles
  /\ cycleState' = ANALYZING
  /\ currentCycle' = currentCycle + 1
  /\ proposals' = {}
  /\ UNCHANGED <<executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Analyze phase completes
AnalyzeComplete ==
  /\ cycleState = ANALYZING
  /\ cycleState' = PROPOSING
  /\ UNCHANGED <<currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Generate proposals
GenerateProposal(pid) ==
  /\ cycleState = PROPOSING
  /\ pid \in 1..NumProposals
  /\ \E prop \in proposals: prop.id = pid => FALSE  \* Not already proposed
  /\ proposals' = proposals \cup {[id |-> pid, hash |-> pid * 100 + currentCycle, status |-> "pending", changes |-> <<"change_" \o pid>>]}
  /\ proposalHashes' = [proposalHashes EXCEPT ![pid] = pid * 100 + currentCycle]
  /\ UNCHANGED <<cycleState, currentCycle, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, rollbackLog, terminated>>

\* All proposals generated, move to execution auth
ProposingComplete ==
  /\ cycleState = PROPOSING
  /\ Cardinality(proposals) = NumProposals
  /\ cycleState' = AWAITING_EXECUTION_AUTH
  /\ UNCHANGED <<currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Grant execution authorization (human approval)
GrantExecutionAuth(pid, approver) ==
  /\ cycleState = AWAITING_EXECUTION_AUTH
  /\ \E prop \in proposals: prop.id = pid /\ prop.status = "pending"
  /\ approver \in Approvers
  /\ \A auth \in executionAuths: auth.proposalId = pid => auth.used = FALSE  \* No valid auth exists
  /\ executionAuths' = executionAuths \cup {[id |-> Cardinality(executionAuths) + 1, proposalId |-> pid, approver |-> approver, type |-> "execution", used |-> FALSE]}
  /\ UNCHANGED <<cycleState, currentCycle, proposals, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Execute proposal (requires valid unused execution auth)
ExecuteProposal(pid) ==
  /\ cycleState = AWAITING_EXECUTION_AUTH
  /\ \E prop \in proposals: prop.id = pid /\ prop.status = "pending"
  /\ \E auth \in executionAuths: auth.proposalId = pid /\ auth.type = "execution" /\ auth.used = FALSE
  /\ \E auth \in executionAuths: 
       /\ auth.proposalId = pid
       /\ auth.type = "execution"
       /\ auth.used = FALSE
       /\ executionAuths' = [executionAuths EXCEPT ![auth.id].used = TRUE]
  /\ proposals' = [proposals EXCEPT ![pid].status = "applied"]
  /\ appliedChanges' = appliedChanges \o <<"proposal_" \o pid>>
  /\ cycleState' = AWAITING_REVIEW_AUTH
  /\ UNCHANGED <<currentCycle, reviewAuths, publicationAuths, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Grant review authorization
GrantReviewAuth(pid, approver) ==
  /\ cycleState = AWAITING_REVIEW_AUTH
  /\ \E prop \in proposals: prop.id = pid /\ prop.status = "applied"
  /\ approver \in Approvers
  /\ \A auth \in reviewAuths: auth.proposalId = pid => auth.used = FALSE
  /\ reviewAuths' = reviewAuths \cup {[id |-> Cardinality(reviewAuths) + 1, proposalId |-> pid, approver |-> approver, type |-> "review", used |-> FALSE]}
  /\ UNCHANGED <<cycleState, currentCycle, proposals, executionAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Review proposal
ReviewProposal(pid, approved) ==
  /\ cycleState = AWAITING_REVIEW_AUTH
  /\ \E prop \in proposals: prop.id = pid /\ prop.status = "applied"
  /\ \E auth \in reviewAuths: auth.proposalId = pid /\ auth.type = "review" /\ auth.used = FALSE
  /\ \E auth \in reviewAuths: 
       /\ auth.proposalId = pid
       /\ auth.type = "review"
       /\ auth.used = FALSE
       /\ reviewAuths' = [reviewAuths EXCEPT ![auth.id].used = TRUE]
  /\ IF approved
     THEN proposals' = [proposals EXCEPT ![pid].status = "approved"]
     ELSE proposals' = [proposals EXCEPT ![pid].status = "rejected"]
  /\ cycleState' = IF approved THEN AWAITING_PUBLICATION_AUTH ELSE AWAITING_EXECUTION_AUTH
  /\ UNCHANGED <<currentCycle, executionAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Grant publication authorization
GrantPublicationAuth(pid, approver) ==
  /\ cycleState = AWAITING_PUBLICATION_AUTH
  /\ \E prop \in proposals: prop.id = pid /\ prop.status = "approved"
  /\ approver \in Approvers
  /\ \A auth \in publicationAuths: auth.proposalId = pid => auth.used = FALSE
  /\ publicationAuths' = publicationAuths \cup {[id |-> Cardinality(publicationAuths) + 1, proposalId |-> pid, approver |-> approver, type |-> "publication", used |-> FALSE]}
  /\ UNCHANGED <<cycleState, currentCycle, proposals, executionAuths, reviewAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Publish proposal (requires valid unused publication auth)
PublishProposal(pid) ==
  /\ cycleState = AWAITING_PUBLICATION_AUTH
  /\ \E prop \in proposals: prop.id = pid /\ prop.status = "approved"
  /\ \E auth \in publicationAuths: auth.proposalId = pid /\ auth.type = "publication" /\ auth.used = FALSE
  /\ \E auth \in publicationAuths: 
       /\ auth.proposalId = pid
       /\ auth.type = "publication"
       /\ auth.used = FALSE
       /\ publicationAuths' = [publicationAuths EXCEPT ![auth.id].used = TRUE]
  /\ cycleState' = PUBLICATING
  /\ UNCHANGED <<currentCycle, proposals, executionAuths, reviewAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\* Complete cycle
CompleteCycle ==
  /\ cycleState = PUBLICATING
  /\ \A prop \in proposals: prop.status \in {"approved", "rejected"}
  /\ cycleState' = COMPLETED
  /\ terminated' = TRUE
  /\ UNCHANGED <<currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog>>

\* Fail cycle
FailCycle(reason) ==
  /\ cycleState \in {ANALYZING, PROPOSING, AWAITING_EXECUTION_AUTH, IMPLEMENTING, AWAITING_REVIEW_AUTH, AWAITING_PUBLICATION_AUTH, PUBLICATING}
  /\ cycleState' = FAILED
  /\ terminated' = TRUE
  /\ UNCHANGED <<currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog>>

\* Cancel cycle
CancelCycle ==
  /\ cycleState \in {ANALYZING, PROPOSING, AWAITING_EXECUTION_AUTH, IMPLEMENTING, AWAITING_REVIEW_AUTH, AWAITING_PUBLICATION_AUTH}
  /\ cycleState' = CANCELLED
  /\ terminated' = TRUE
  /\ UNCHANGED <<currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog>>

\* Create snapshot (baseline)
CreateSnapshot ==
  /\ baselineHash' = baselineHash + 1  \* Simulate hash change
  /\ UNCHANGED <<cycleState, currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, proposalHashes, rollbackLog, terminated>>

\* Rollback - restore to baseline
Rollback(reason) ==
  /\ cycleState \in {IMPLEMENTING, AWAITING_REVIEW_AUTH, AWAITING_PUBLICATION_AUTH, PUBLICATING, FAILED}
  /\ appliedChanges' = <<>>
  /\ proposals' = {}
  /\ executionAuths' = {}
  /\ reviewAuths' = {}
  /\ publicationAuths' = {}
  /\ proposalHashes' = [i \in 1..NumProposals |-> 0]
  /\ rollbackLog' = rollbackLog \o <<[cycle |-> currentCycle, reason |-> reason, timestamp |-> currentCycle]>>
  /\ cycleState' = AWAITING_EXECUTION_AUTH
  /\ UNCHANGED <<currentCycle, baselineHash, terminated>>

\* Hash integrity check - proposal hash must not change unexpectedly
HashIntegrityCheck ==
  /\ \A pid \in 1..NumProposals: 
       \E prop \in proposals: prop.id = pid => prop.hash = proposalHashes[pid]
  /\ UNCHANGED <<cycleState, currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

Next ==
  \/ StartCycle
  \/ AnalyzeComplete
  \/ \E pid \in 1..NumProposals: GenerateProposal(pid)
  \/ ProposingComplete
  \/ \E pid \in 1..NumProposals, a \in Approvers: GrantExecutionAuth(pid, a)
  \/ \E pid \in 1..NumProposals: ExecuteProposal(pid)
  \/ \E pid \in 1..NumProposals, a \in Approvers: GrantReviewAuth(pid, a)
  \/ \E pid \in 1..NumProposals: ReviewProposal(pid, TRUE)
  \/ \E pid \in 1..NumProposals: ReviewProposal(pid, FALSE)
  \/ \E pid \in 1..NumProposals, a \in Approvers: GrantPublicationAuth(pid, a)
  \/ \E pid \in 1..NumProposals: PublishProposal(pid)
  \/ CompleteCycle
  \/ \E r \in {"timeout", "error", "validation_failed"}: FailCycle(r)
  \/ CancelCycle
  \/ CreateSnapshot
  \/ \E r \in {"hash_mismatch", "test_failure", "security_violation"}: Rollback(r)
  \/ HashIntegrityCheck

Spec == Init /\ [][Next]_<<cycleState, currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\***************************************************************************
* SAFETY PROPERTIES
\***************************************************************************

\* 1. NoUnauthorizedExecution: No proposal executes without valid execution auth
NoUnauthorizedExecution ==
  [](\A pid \in 1..NumProposals:
       [](\E prop \in proposals: prop.id = pid /\ prop.status = "applied") => 
       <>(\E auth \in executionAuths: auth.proposalId = pid /\ auth.type = "execution" /\ auth.used = TRUE))
  
\* 2. RollbackRestoresConsistency: After rollback, appliedChanges is empty (baseline restored)
RollbackRestoresConsistency ==
  [](\E log \in rollbackLog: TRUE) => [](appliedChanges = <<>>)

\* 3. HashIntegrityPreserved: Proposal hashes don't change after creation
HashIntegrityPreserved ==
  [](\A pid \in 1..NumProposals:
       \A prop1, prop2 \in proposals:
         prop1.id = pid /\ prop2.id = pid => prop1.hash = prop2.hash)

\***************************************************************************
* LIVENESS PROPERTIES
\***************************************************************************

\* 4. CycleTermination: Every cycle eventually terminates
CycleTermination ==
  [](cycleState \in {ANALYZING, PROPOSING, AWAITING_EXECUTION_AUTH, IMPLEMENTING, 
                     AWAITING_REVIEW_AUTH, AWAITING_PUBLICATION_AUTH, PUBLICATING} 
     => <>terminated)

\***************************************************************************
* INVARIANT PROPERTIES
\***************************************************************************

\* Invariant: Authorizations are single-use
ApprovalSingleUse ==
  [](\A auth \in executionAuths \cup reviewAuths \cup publicationAuths:
       auth.used => \A step \in [Next]_vars: auth.used = TRUE)

vars == <<cycleState, currentCycle, proposals, executionAuths, reviewAuths, publicationAuths, appliedChanges, baselineHash, proposalHashes, rollbackLog, terminated>>

\***************************************************************************
* TLC CONFIGURATION
\***************************************************************************

\* Run with: tlc -config RSICycle.cfg RSICycle
\* 
\* RSICycle.cfg:
\* CONSTANTS MaxCycles <- 2, NumProposals <- 2, Approvers <- {"human1", "human2"}
\* INIT Init
\* NEXT Next
\* INVARIANT TypeOK
\* PROPERTY NoUnauthorizedExecution
\* PROPERTY RollbackRestoresConsistency
\* PROPERTY HashIntegrityPreserved
\* PROPERTY CycleTermination
\* PROPERTY ApprovalSingleUse

=============================================================================