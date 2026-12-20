(***************************************************************************
 * Coq Proofs for Governance (Approval Single Use)
 * 
 * Proves that human approvals are single-use and cannot be reused.
 ***************************************************************************)

Require Import Coq.Lists.List.
Require Import Coq.Sets.Ensembles.
Require Import Coq.Arith.Arith.
Require Import Coq.omega.Omega.

(* ============================================================
 * Type Definitions
 * ============================================================ *)

Inductive ActionType :=
  | Execution : ActionType
  | Review : ActionType
  | Publication : ActionType.

Record Approval := {
  appr_id : nat;
  appr_action : string;
  appr_approver : string;
  appr_type : ActionType;
  appr_timestamp : nat;
  appr_consumed : bool
}.

Record SystemState := {
  approvals : list Approval;
  consumed_approvals : list Approval;
  actions : list (string * nat)  (* (action, approval_id) *)
}.

(* ============================================================
 * Transition Relation
 * ============================================================ *)

Inductive Transition : SystemState -> SystemState -> Prop :=
| T_GrantApproval : forall st action approver atype,
    Transition st {| approvals := {| appr_id := length st.(approvals) + 1;
                                    appr_action := action;
                                    appr_approver := approver;
                                    appr_type := atype;
                                    appr_timestamp := length st.(approvals) + 1;
                                    appr_consumed := false |} :: st.(approvals);
                     consumed_approvals := st.(consumed_approvals);
                     actions := st.(actions) |}
| T_ExecuteAction : forall st action aid,
    In {| appr_id := aid; appr_action := action; appr_consumed := false; .. |} st.(approvals) ->
    Transition st {| approvals := map (fun a => if Nat.eqb a.(appr_id) aid then {| appr_consumed := true; .. a |} else a) st.(approvals);
                     consumed_approvals := {| appr_id := aid; appr_action := action; appr_consumed := true; .. |} :: st.(consumed_approvals);
                     actions := (action, aid) :: st.(actions) |}
| T_ReuseApproval : forall st aid,
    In {| appr_id := aid; appr_consumed := true; .. |} st.(consumed_approvals) ->
    False ->  (* This transition is impossible - models the invariant *)
    Transition st st.

Notation "st1 --> st2" := (Transition st1 st2) (at level 50).

(* ============================================================
 * Invariant: Approvals are Single-Use
 * ============================================================ *)

(* Once an approval is consumed, it stays consumed *)
Theorem ApprovalSingleUse :
  forall (st1 st2 : SystemState) (aid : nat),
    st1 --> st2 ->
    (exists a : Approval, In a st1.(approvals) /\ a.(appr_id) = aid /\ a.(appr_consumed) = true) ->
    (forall a : Approval, In a st2.(approvals) -> a.(appr_id) = aid -> a.(appr_consumed) = true).
Proof.
  intros st1 st2 aid Htrans Hconsumed.
  intros a Hin.
  inversion Htrans; subst; simpl in *; try contradiction.
  - (* T_GrantApproval *)
    (* New approval is added with consumed = false *)
    (* Existing approvals unchanged *)
    destruct Hin as [a' | a'] eqn:Heq; simpl in *.
    + (* It's the new one - but new one has consumed = false, contradiction with hypothesis *)
      exfalso. simpl in Hconsumed. destruct Hconsumed as [a'' [Hin' [Heq' Hcons]]].
      simpl in Hin'. injection Heq' as H; subst. simpl in Hcons. contradiction.
    + (* It's an existing one *)
      apply Hconsumed. exact (a', Hin', Heq').
  - (* T_ExecuteAction *)
    (* The approval with id = aid is marked as consumed *)
    destruct Hin as [a' | a'] eqn:Heq.
    + (* It's the one being consumed *)
      subst a. simpl in Heq. injection Heq as H. subst.
      reflexivity.
    + (* It's a different one *)
      apply Hconsumed. exact (a', Hin, Heq).
  - (* T_ReuseApproval *)
    exfalso. exact H.
Qed.

(* ============================================================
 * Stronger: No Transition Can Reuse a Consumed Approval
 * ============================================================ *)

Theorem NoReuseOfConsumedApproval :
  forall (st1 st2 : SystemState) (aid : nat),
    st1 --> st2 ->
    (exists a : Approval, In a st1.(consumed_approvals) /\ a.(appr_id) = aid) ->
    ~ (exists a : Approval, In a st2.(approvals) /\ a.(appr_id) = aid /\ a.(appr_consumed) = false).
Proof.
  intros st1 st2 aid Htrans Hconsumed.
  intros Hreuse.
  inversion Htrans; subst; simpl in *; try contradiction.
  - (* T_GrantApproval *)
    (* New approval added with consumed = false, but it has new ID *)
    destruct Hreuse as [a [Hin [Heq Hcons]]].
    destruct Hin as [a' | a'] eqn:Heq'.
    + (* It's the new approval *)
      simpl in Heq. injection Heq as H. subst.
      simpl in Hconsumed. destruct Hconsumed as [a'' [Hin' [Heq' Hcons']]].
      simpl in Hin'. injection Heq' as H'. subst.
      omega.
    + (* It's an existing approval - but existing ones don't change consumed status *)
      exfalso. apply H. exact (a', Hin, Heq).
  - (* T_ExecuteAction *)
    (* The approval is marked as consumed (true), not false *)
    destruct Hreuse as [a [Hin [Heq Hcons]]].
    destruct Hin as [a' | a'] eqn:Heq'.
    + (* It's the one that was consumed *)
      subst a. simpl in Heq. injection Heq as H. subst.
      simpl in Hcons. contradiction.
    + (* It's a different approval *)
      exfalso. apply H. exact (a', Hin, Heq).
  - (* T_ReuseApproval *)
    exfalso. exact H.
Qed.

(* ============================================================
 * Liveness: Every Granted Approval Can Eventually Be Used
 * ============================================================ *)

(* This would require a fairness assumption *)

Admitted.
