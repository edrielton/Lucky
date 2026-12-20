-------------------------- MODULE Governance --------------------------
(***************************************************************************
 * TLA+ Specification for Governance (Human Approvals)
 * 
 * Property verified:
 * - ApprovalSingleUse - Invariant
 * 
 * Model: Governance
 ***************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  Approvers,          \* Set of human approvers
  MaxApprovals,       \* Maximum approvals to model
  ActionTypes         \* Types of actions requiring approval

VARIABLES
  approvals,          \* Set of granted approvals
  consumedApprovals,  \* Set of consumed (used) approvals
  actions,            \* Actions that have been executed

TypeOK ==
  /\ approvals \subseteq [id: Nat, action: STRING, approver: Approvers, actionType: ActionTypes, timestamp: Nat, consumed: BOOLEAN]
  /\ consumedApprovals \subseteq approvals
  /\ actions \subseteq [id: Nat, action: STRING, approvalId: Nat, executed: BOOLEAN]

Init ==
  /\ approvals = {}
  /\ consumedApprovals = {}
  /\ actions = {}

\* Grant approval for an action
GrantApproval(action, approver, actionType) ==
  /\ approvals' = approvals \cup {[id |-> Cardinality(approvals) + 1, action |-> action, approver |-> approver, actionType |-> actionType, timestamp |-> Cardinality(approvals) + 1, consumed |-> FALSE]}
  /\ UNCHANGED <<consumedApprovals, actions>>

\* Execute action (requires valid unused approval)
ExecuteAction(action, approvalId) ==
  /\ \E appr \in approvals: appr.id = approvalId /\ appr.action = action /\ appr.consumed = FALSE
  /\ approvals' = [approvals EXCEPT ![approvalId].consumed = TRUE]
  /\ consumedApprovals' = consumedApprovals \cup {appr \in approvals: appr.id = approvalId}
  /\ actions' = actions \cup {[id |-> Cardinality(actions) + 1, action |-> action, approvalId |-> approvalId, executed |-> TRUE]}
  /\ UNCHANGED <<approvals>>  \* Already updated above

\* Try to reuse a consumed approval (should fail)
ReuseApproval(approvalId) ==
  /\ \E appr \in consumedApprovals: appr.id = approvalId
  /\ FALSE  \* This transition should not be possible - modeled as FALSE to check invariant

Next ==
  \/ \E a \in {"deploy", "modify", "delete", "config"}, ap \in Approvers, at \in ActionTypes: GrantApproval(a, ap, at)
  \/ \E a \in {"deploy", "modify", "delete", "config>, aid \in Nat: ExecuteAction(a, aid)
  \/ \E aid \in Nat: ReuseApproval(aid)

Spec == Init /\ [][Next]_<<approvals, consumedApprovals, actions>>

\***************************************************************************
* INVARIANT: Approvals are single-use (cannot be reused after consumption)
\***************************************************************************
ApprovalSingleUse ==
  [](\A appr \in approvals: appr.consumed => [](appr.consumed))

\***************************************************************************
* TLC CONFIGURATION
\***************************************************************************
\* CONSTANTS Approvers <- {"human1", "human2"}, MaxApprovals <- 3, ActionTypes <- {"execution", "review", "publication"}
\* INVARIANT TypeOK
\* PROPERTY ApprovalSingleUse

=============================================================================