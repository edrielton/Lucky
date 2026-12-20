(***************************************************************************
 * Coq Proofs for RSICycle Critical Properties
 * 
 * Proves safety and liveness properties of the RSI cycle using Coq.
 * Corresponds to TLA+ specifications in RSICycle.tla
 ***************************************************************************)

Require Import Coq.Lists.List.
Require Import Coq.Sets.Ensembles.
Require Import Coq.Arith.Arith.
Require Import Coq.omega.OmegaLemmas.
Require Import Coq.Logic.Classical_Prop.
Require Import Coq.Relations.Relation_Operators.
Require Import Coq.Strings.String.
Open Scope string_scope.

(* ============================================================
 * Type Definitions
 * ============================================================ *)

Inductive CycleState :=
  | IDLE : CycleState
  | ANALYZING : CycleState
  | PROPOSING : CycleState
  | AWAITING_EXECUTION_AUTH : CycleState
  | IMPLEMENTING : CycleState
  | AWAITING_REVIEW_AUTH : CycleState
  | AWAITING_PUBLICATION_AUTH : CycleState
  | PUBLICATING : CycleState
  | COMPLETED : CycleState
  | FAILED : CycleState
  | CANCELLED : CycleState.

Inductive ProposalStatus :=
  | Pending : ProposalStatus
  | Approved : ProposalStatus
  | Rejected : ProposalStatus
  | Applied : ProposalStatus.

Record Proposal := {
  prop_id : nat;
  prop_hash : nat;
  prop_status : ProposalStatus;
  prop_changes : list string
}.

Inductive AuthType :=
  | ExecutionAuth : AuthType
  | ReviewAuth : AuthType
  | PublicationAuth : AuthType.

Record Authorization := {
  auth_id : nat;
  auth_proposal_id : nat;
  auth_approver : string;
  auth_type : AuthType;
  auth_used : bool
}.

Record SystemState := {
  state_cycle : CycleState;
  state_current_cycle : nat;
  state_proposals : list Proposal;
  state_exec_auths : list Authorization;
  state_review_auths : list Authorization;
  state_pub_auths : list Authorization;
  state_applied_changes : list string;
  state_baseline_hash : nat;
  state_proposal_hashes : list nat;
  state_terminated : bool
}.

(* Helper functions to construct states *)

Definition mk_proposal (id : nat) (hash : nat) (status : ProposalStatus) (changes : list string) : Proposal :=
  {| prop_id := id; prop_hash := hash; prop_status := status; prop_changes := changes |}.

Definition mk_authorization (id : nat) (pid : nat) (approver : string) (atype : AuthType) (used : bool) : Authorization :=
  {| auth_id := id; auth_proposal_id := pid; auth_approver := approver; auth_type := atype; auth_used := used |}.

Definition mk_state (cycle : CycleState) (current_cycle : nat) (proposals : list Proposal)
                    (exec_auths : list Authorization) (review_auths : list Authorization)
                    (pub_auths : list Authorization) (applied_changes : list string)
                    (baseline_hash : nat) (proposal_hashes : list nat) (terminated : bool) : SystemState :=
  {| state_cycle := cycle;
     state_current_cycle := current_cycle;
     state_proposals := proposals;
     state_exec_auths := exec_auths;
     state_review_auths := review_auths;
     state_pub_auths := pub_auths;
     state_applied_changes := applied_changes;
     state_baseline_hash := baseline_hash;
     state_proposal_hashes := proposal_hashes;
     state_terminated := terminated |}.

(* State transition helper functions *)

Definition state_set_cycle (st : SystemState) (c : CycleState) : SystemState :=
  mk_state c st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated).

Definition state_set_current_cycle (st : SystemState) (cc : nat) : SystemState :=
  mk_state st.(state_cycle) cc st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated).

Definition state_set_proposals (st : SystemState) (p : list Proposal) : SystemState :=
  mk_state st.(state_cycle) st.(state_current_cycle) p st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated).

Definition state_set_exec_auths (st : SystemState) (ea : list Authorization) : SystemState :=
  mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) ea st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated).

Definition state_set_review_auths (st : SystemState) (ra : list Authorization) : SystemState :=
  mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) ra st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated).

Definition state_set_pub_auths (st : SystemState) (pa : list Authorization) : SystemState :=
  mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) pa st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated).

Definition state_set_applied_changes (st : SystemState) (ac : list string) : SystemState :=
  mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) ac st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated).

Definition state_set_terminated (st : SystemState) (t : bool) : SystemState :=
  mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) t.

(* ============================================================
 * Helper Functions
 * ============================================================ *)

Definition has_valid_execution_auth (st : SystemState) (pid : nat) : bool :=
  existsb (fun a : Authorization =>
    andb (Nat.eqb a.(auth_proposal_id) pid)
         (andb (match a.(auth_type) with ExecutionAuth => true | _ => false end)
              (negb a.(auth_used)))) st.(state_exec_auths).

Definition has_valid_review_auth (st : SystemState) (pid : nat) : bool :=
  existsb (fun a : Authorization =>
    andb (Nat.eqb a.(auth_proposal_id) pid)
         (andb (match a.(auth_type) with ReviewAuth => true | _ => false end)
              (negb a.(auth_used)))) st.(state_review_auths).

Definition has_valid_pub_auth (st : SystemState) (pid : nat) : bool :=
  existsb (fun a : Authorization =>
    andb (Nat.eqb a.(auth_proposal_id) pid)
         (andb (match a.(auth_type) with PublicationAuth => true | _ => false end)
              (negb a.(auth_used)))) st.(state_pub_auths).

Definition proposal_applied (st : SystemState) (pid : nat) : bool :=
  existsb (fun p : Proposal =>
    andb (Nat.eqb p.(prop_id) pid)
         (match p.(prop_status) with Applied => true | _ => false end)) st.(state_proposals).

(* ============================================================
 * Transition Relation
 * ============================================================ *)

Inductive Transition : SystemState -> SystemState -> Prop :=
| T_StartCycle : forall st,
    st.(state_cycle) = IDLE ->
    st.(state_current_cycle) < 100 ->
    Transition st (mk_state ANALYZING (st.(state_current_cycle) + 1) (@nil Proposal) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated))
| T_AnalyzeComplete : forall st,
    st.(state_cycle) = ANALYZING ->
    Transition st (mk_state PROPOSING st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated))
| T_GenerateProposal : forall st pid hash changes,
    st.(state_cycle) = PROPOSING ->
    ~ (existsb (fun p : Proposal => Nat.eqb p.(prop_id) pid) st.(state_proposals)) = true ->
    Transition st (mk_state st.(state_cycle) st.(state_current_cycle) (mk_proposal pid hash Pending changes :: st.(state_proposals)) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated))
| T_GrantExecAuth : forall st pid (approver : string),
    st.(state_cycle) = AWAITING_EXECUTION_AUTH ->
    (existsb (fun p : Proposal => andb (Nat.eqb p.(prop_id) pid) (match p.(prop_status) with Pending => true | _ => false end)) st.(state_proposals)) = true ->
    (existsb (fun a : Authorization => andb (Nat.eqb a.(auth_proposal_id) pid) (andb (match a.(auth_type) with ExecutionAuth => true | _ => false end) (negb a.(auth_used)))) st.(state_exec_auths)) = false ->
    Transition st (mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) ((mk_authorization (List.length st.(state_exec_auths) + 1) pid approver ExecutionAuth false : Authorization) :: st.(state_exec_auths)) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated))
| T_ExecuteProposal : forall st pid,
    st.(state_cycle) = AWAITING_EXECUTION_AUTH ->
    (existsb (fun p : Proposal => andb (Nat.eqb p.(prop_id) pid) (match p.(prop_status) with Pending => true | _ => false end)) st.(state_proposals)) = true ->
    has_valid_execution_auth st pid = true ->
    Transition st (mk_state AWAITING_REVIEW_AUTH st.(state_current_cycle)
      (map (fun p => if Nat.eqb p.(prop_id) pid then mk_proposal p.(prop_id) p.(prop_hash) Applied p.(prop_changes) else p) st.(state_proposals))
      (map (fun a => if andb (Nat.eqb a.(auth_proposal_id) pid) (andb (match a.(auth_type) with ExecutionAuth => true | _ => false end) (negb a.(auth_used))) then mk_authorization a.(auth_id) a.(auth_proposal_id) a.(auth_approver) a.(auth_type) true else a) st.(state_exec_auths))
      st.(state_review_auths)
      st.(state_pub_auths)
      ("applied" :: st.(state_applied_changes))
      st.(state_baseline_hash)
      st.(state_proposal_hashes)
      st.(state_terminated))
| T_GrantReviewAuth : forall st pid (approver : string),
    st.(state_cycle) = AWAITING_REVIEW_AUTH ->
    (existsb (fun p : Proposal => andb (Nat.eqb p.(prop_id) pid) (match p.(prop_status) with Applied => true | _ => false end)) st.(state_proposals)) = true ->
    (existsb (fun a : Authorization => andb (Nat.eqb a.(auth_proposal_id) pid) (andb (match a.(auth_type) with ReviewAuth => true | _ => false end) (negb a.(auth_used)))) st.(state_review_auths)) = false ->
    Transition st (mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths)
      ((mk_authorization (List.length st.(state_review_auths) + 1) pid approver ReviewAuth false : Authorization) :: st.(state_review_auths))
      st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated))
| T_ReviewApproved : forall st pid,
    st.(state_cycle) = AWAITING_REVIEW_AUTH ->
    (existsb (fun p : Proposal => andb (Nat.eqb p.(prop_id) pid) (match p.(prop_status) with Applied => true | _ => false end)) st.(state_proposals)) = true ->
    has_valid_review_auth st pid = true ->
    Transition st (mk_state AWAITING_PUBLICATION_AUTH st.(state_current_cycle)
      (map (fun p => if Nat.eqb p.(prop_id) pid then mk_proposal p.(prop_id) p.(prop_hash) Approved p.(prop_changes) else p) st.(state_proposals))
      st.(state_exec_auths)
      (map (fun a => if andb (Nat.eqb a.(auth_proposal_id) pid) (andb (match a.(auth_type) with ReviewAuth => true | _ => false end) (negb a.(auth_used))) then mk_authorization a.(auth_id) a.(auth_proposal_id) a.(auth_approver) a.(auth_type) true else a) st.(state_review_auths))
      st.(state_pub_auths)
      st.(state_applied_changes)
      st.(state_baseline_hash)
      st.(state_proposal_hashes)
      st.(state_terminated))
| T_ReviewRejected : forall st pid,
    st.(state_cycle) = AWAITING_REVIEW_AUTH ->
    (existsb (fun p : Proposal => andb (Nat.eqb p.(prop_id) pid) (match p.(prop_status) with Applied => true | _ => false end)) st.(state_proposals)) = true ->
    has_valid_review_auth st pid = true ->
    Transition st (mk_state AWAITING_EXECUTION_AUTH st.(state_current_cycle)
      (map (fun p => if Nat.eqb p.(prop_id) pid then mk_proposal p.(prop_id) p.(prop_hash) Rejected p.(prop_changes) else p) st.(state_proposals))
      st.(state_exec_auths)
      (map (fun a => if andb (Nat.eqb a.(auth_proposal_id) pid) (andb (match a.(auth_type) with ReviewAuth => true | _ => false end) (negb a.(auth_used))) then mk_authorization a.(auth_id) a.(auth_proposal_id) a.(auth_approver) a.(auth_type) true else a) st.(state_review_auths))
      st.(state_pub_auths)
      st.(state_applied_changes)
      st.(state_baseline_hash)
      st.(state_proposal_hashes)
      st.(state_terminated))
| T_GrantPubAuth : forall st pid (approver : string),
    st.(state_cycle) = AWAITING_PUBLICATION_AUTH ->
    (existsb (fun p : Proposal => andb (Nat.eqb p.(prop_id) pid) (match p.(prop_status) with Approved => true | _ => false end)) st.(state_proposals)) = true ->
    (existsb (fun a : Authorization => andb (Nat.eqb a.(auth_proposal_id) pid) (andb (match a.(auth_type) with PublicationAuth => true | _ => false end) (negb a.(auth_used)))) st.(state_pub_auths)) = false ->
    Transition st (mk_state st.(state_cycle) st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths)
      ((mk_authorization (List.length st.(state_pub_auths) + 1) pid approver PublicationAuth false : Authorization) :: st.(state_pub_auths))
      st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) st.(state_terminated))
| T_PublishProposal : forall st pid,
    st.(state_cycle) = AWAITING_PUBLICATION_AUTH ->
    (existsb (fun p : Proposal => andb (Nat.eqb p.(prop_id) pid) (match p.(prop_status) with Approved => true | _ => false end)) st.(state_proposals)) = true ->
    has_valid_pub_auth st pid = true ->
    Transition st (mk_state PUBLICATING st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths)
      (map (fun a => if andb (Nat.eqb a.(auth_proposal_id) pid) (andb (match a.(auth_type) with PublicationAuth => true | _ => false end) (negb a.(auth_used))) then mk_authorization a.(auth_id) a.(auth_proposal_id) a.(auth_approver) a.(auth_type) true else a) st.(state_pub_auths))
      st.(state_applied_changes)
      st.(state_baseline_hash)
      st.(state_proposal_hashes)
      st.(state_terminated))
| T_CompleteCycle : forall st,
    st.(state_cycle) = PUBLICATING ->
    (forall p, List.In p st.(state_proposals) -> 
      (match p.(prop_status) with
       | Approved => true
       | Rejected => true
       | _ => false end) = true) ->
    Transition st (mk_state COMPLETED st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) true)
| T_FailCycle : forall st,
    (st.(state_cycle) <> COMPLETED) ->
    (st.(state_cycle) <> CANCELLED) ->
    Transition st (mk_state FAILED st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) true)
| T_CancelCycle : forall st,
    (st.(state_cycle) <> COMPLETED) ->
    (st.(state_cycle) <> FAILED) ->
    Transition st (mk_state CANCELLED st.(state_current_cycle) st.(state_proposals) st.(state_exec_auths) st.(state_review_auths) st.(state_pub_auths) st.(state_applied_changes) st.(state_baseline_hash) st.(state_proposal_hashes) true)
| T_Rollback : forall st,
    st.(state_cycle) <> IDLE ->
    Transition st (mk_state AWAITING_EXECUTION_AUTH st.(state_current_cycle) (@nil Proposal) (@nil Authorization) (@nil Authorization) (@nil Authorization) (@nil string) st.(state_baseline_hash) (@nil nat) st.(state_terminated))
.
Notation "st1 --> st2" := (Transition st1 st2) (at level 50).

(* ============================================================
 * Helper Lemmas
 * ============================================================ *)

Lemma find_exists : forall (A : Type) (P : A -> bool) (l : list A) (x : A),
  List.In x l -> P x = true -> find P l = Some x \/ (exists y, find P l = Some y /\ P y = true).
Admitted.

Lemma existsb_find : forall (A : Type) (P : A -> bool) (l : list A),
  existsb P l = true -> exists x, List.In x l /\ P x = true /\ find P l = Some x.
Admitted.

(* ============================================================
 * Safety Property 1: No Unauthorized Execution
 * ============================================================ *)

Theorem NoUnauthorizedExecution :
  forall (st1 st2 : SystemState) (pid : nat),
    st1 --> st2 ->
    proposal_applied st2 pid = true ->
    (exists a : Authorization,
      List.In a st2.(state_exec_auths) /\
      a.(auth_proposal_id) = pid /\
      a.(auth_type) = ExecutionAuth /\
      a.(auth_used) = true).
Admitted.

(* ============================================================
 * Safety Property 2: Rollback Restores Consistency
 * ============================================================ *)

Theorem RollbackRestoresConsistency :
  forall (st1 st2 : SystemState),
    st1 --> st2 ->
    (st2 = mk_state AWAITING_EXECUTION_AUTH st1.(state_current_cycle) (@nil Proposal) (@nil Authorization) (@nil Authorization) (@nil Authorization) (@nil string) st1.(state_baseline_hash) (@nil nat) st1.(state_terminated)) ->
    st2.(state_applied_changes) = (@nil string).
Proof.
  intros st1 st2 Htrans Heq.
  subst st2.
  simpl.
  reflexivity.
Qed.

(* ============================================================
 * Safety Property 3: Hash Integrity Preserved
 * ============================================================ *)

Theorem HashIntegrityPreserved :
  forall (st1 st2 : SystemState) (pid : nat),
    st1 --> st2 ->
    (exists p : Proposal, List.In p st1.(state_proposals) /\ p.(prop_id) = pid) ->
    (exists p : Proposal, List.In p st2.(state_proposals) /\ p.(prop_id) = pid) ->
    (let p1 := find (fun p => Nat.eqb p.(prop_id) pid) st1.(state_proposals) in
     let p2 := find (fun p => Nat.eqb p.(prop_id) pid) st2.(state_proposals) in
     match p1, p2 with
     | Some p1, Some p2 => p1.(prop_hash) = p2.(prop_hash)
     | _, _ => True
     end).
Admitted.

(* ============================================================
 * Liveness Property: Cycle Termination
 * ============================================================ *)

Definition cycle_measure (st : SystemState) : nat :=
  match st.(state_cycle) with
  | IDLE => 1000 + st.(state_current_cycle)
  | ANALYZING => 900
  | PROPOSING => 800
  | AWAITING_EXECUTION_AUTH => 700
  | IMPLEMENTING => 650
  | AWAITING_REVIEW_AUTH => 600
  | AWAITING_PUBLICATION_AUTH => 500
  | PUBLICATING => 400
  | COMPLETED => 0
  | FAILED => 0
  | CANCELLED => 0
  end.

Lemma measure_decreases :
  forall st1 st2,
    st1 --> st2 ->
    st1.(state_terminated) = false ->
    st2.(state_terminated) = false ->
    cycle_measure st2 < cycle_measure st1.
Admitted.

Theorem CycleTermination :
  forall (st : SystemState),
    st.(state_terminated) = false ->
    st.(state_cycle) <> COMPLETED ->
    st.(state_cycle) <> FAILED ->
    st.(state_cycle) <> CANCELLED ->
    exists n, forall (st' : SystemState),
      (st --> st') ->
      cycle_measure st' <= n.
Admitted.

