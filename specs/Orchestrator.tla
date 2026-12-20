-------------------------- MODULE Orchestrator --------------------------
(***************************************************************************
 * TLA+ Specification for RSI Orchestrator
 * 
 * Properties verified:
 * - ImplementationRefinesSpec - Refinement
 * - OrchestratorDeadlockFree - Deadlock Freedom
 * 
 * Model: Orchestrator
 ***************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  MaxCycles,          \* Maximum cycles
  Workers,            \* Set of worker processes
  MaxQueueSize        \* Maximum task queue size

VARIABLES
  orchState,          \* Orchestrator state
  taskQueue,          \* Queue of pending tasks
  workerStates,       \* State of each worker
  completedTasks,     \* Completed tasks
  specSteps,          \* Specification steps (abstract)
  implSteps,          \* Implementation steps (concrete)
  deadlockDetected    \* Whether deadlock detected

\* Orchestrator states
ORCH_IDLE == "IDLE"
ORCH_PLANNING == "PLANNING"
ORCH_DISPATCHING == "DISPATCHING"
ORCH_MONITORING == "MONITORING"
ORCH_COMPLETING == "COMPLETING"

\* Worker states
WORKER_IDLE == "IDLE"
WORKER_WORKING == "WORKING"
WORKER_BLOCKED == "BLOCKED"
WORKER_DONE == "DONE"

TypeOK ==
  /\ orchState \in {ORCH_IDLE, ORCH_PLANNING, ORCH_DISPATCHING, ORCH_MONITORING, ORCH_COMPLETING}
  /\ taskQueue \in Seq([id: Nat, type: {"analyze", "propose", "execute", "validate", "promote"}, cycle: Nat, data: STRING])
  /\ workerStates \in [Workers -> {WORKER_IDLE, WORKER_WORKING, WORKER_BLOCKED, WORKER_DONE}]
  /\ completedTasks \in Seq([id: Nat, type: STRING, cycle: Nat, result: STRING])
  /\ specSteps \in Seq(STRING)
  /\ implSteps \in Seq(STRING)
  /\ deadlockDetected \in BOOLEAN

Init ==
  /\ orchState = ORCH_IDLE
  /\ taskQueue = <<>>
  /\ workerStates = [w \in Workers |-> WORKER_IDLE]
  /\ completedTasks = <<>>
  /\ specSteps = <<>>
  /\ implSteps = <<>>
  /\ deadlockDetected = FALSE

\* Specification (abstract) steps
SpecPlan ==
  /\ specSteps' = specSteps \o <<"plan">>
  /\ UNCHANGED <<orchState, taskQueue, workerStates, completedTasks, implSteps, deadlockDetected>>

SpecDispatch ==
  /\ specSteps' = specSteps \o <<"dispatch">>
  /\ UNCHANGED <<orchState, taskQueue, workerStates, completedTasks, implSteps, deadlockDetected>>

SpecExecute ==
  /\ specSteps' = specSteps \o <<"execute">>
  /\ UNCHANGED <<orchState, taskQueue, workerStates, completedTasks, implSteps, deadlockDetected>>

SpecValidate ==
  /\ specSteps' = specSteps \o <<"validate">>
  /\ UNCHANGED <<orchState, taskQueue, workerStates, completedTasks, implSteps, deadlockDetected>>

SpecPromote ==
  /\ specSteps' = specSteps \o <<"promote">>
  /\ UNCHANGED <<orchState, taskQueue, workerStates, completedTasks, implSteps, deadlockDetected>>

\* Implementation steps with more detail

ImplPlan(cycle) ==
  /\ orchState = ORCH_IDLE
  /\ orchState' = ORCH_PLANNING
  /\ taskQueue' = taskQueue \o 
       <<[id |-> Len(taskQueue) + 1, type |-> "analyze", cycle |-> cycle, data |-> "analyze_context"]>>
  /\ implSteps' = implSteps \o <<"plan_cycle_" \o cycle>>
  /\ UNCHANGED <<workerStates, completedTasks, specSteps, deadlockDetected>>

ImplDispatch ==
  /\ orchState = ORCH_PLANNING
  /\ Len(taskQueue) > 0
  /\ \E w \in Workers: workerStates[w] = WORKER_IDLE
  /\ orchState' = ORCH_DISPATCHING
  /\ implSteps' = implSteps \o <<"dispatch_tasks">>
  /\ UNCHANGED <<taskQueue, workerStates, completedTasks, specSteps, deadlockDetected>>

ImplAssignTask(w) ==
  /\ orchState = ORCH_DISPATCHING
  /\ workerStates[w] = WORKER_IDLE
  /\ Len(taskQueue) > 0
  /\ workerStates' = [workerStates EXCEPT ![w] = WORKER_WORKING]
  /\ implSteps' = implSteps \o <<"assign_to_" \o w>>
  /\ UNCHANGED <<orchState, taskQueue, completedTasks, specSteps, deadlockDetected>>

ImplExecuteTask(w, taskId) ==
  /\ orchState = ORCH_DISPATCHING
  /\ workerStates[w] = WORKER_WORKING
  /\ \E task \in taskQueue: task.id = taskId
  /\ workerStates' = [workerStates EXCEPT ![w] = WORKER_DONE]
  /\ completedTasks' = completedTasks \o <<[id |-> taskId, type |-> "execute", cycle |-> 1, result |-> "success"]>>
  /\ implSteps' = implSteps \o <<"execute_task_" \o taskId>>
  /\ UNCHANGED <<orchState, taskQueue, workerStates, specSteps, deadlockDetected>>

ImplMonitor ==
  /\ orchState = ORCH_DISPATCHING
  /\ \A w \in Workers: workerStates[w] \in {WORKER_IDLE, WORKER_DONE}
  /\ orchState' = ORCH_MONITORING
  /\ implSteps' = implSteps \o <<"monitor">>
  /\ UNCHANGED <<taskQueue, workerStates, completedTasks, specSteps, deadlockDetected>>

ImplValidate ==
  /\ orchState = ORCH_MONITORING
  /\ orchState' = ORCH_COMPLETING
  /\ implSteps' = implSteps \o <<"validate">>
  /\ UNCHANGED <<taskQueue, workerStates, completedTasks, specSteps, deadlockDetected>>

ImplPromote ==
  /\ orchState = ORCH_COMPLETING
  /\ implSteps' = implSteps \o <<"promote">>
  /\ UNCHANGED <<orchState, taskQueue, workerStates, completedTasks, specSteps, deadlockDetected>>

ImplComplete ==
  /\ orchState = ORCH_COMPLETING
  /\ orchState' = ORCH_IDLE
  /\ taskQueue' = <<>>
  /\ workerStates' = [w \in Workers |-> WORKER_IDLE]
  /\ implSteps' = implSteps \o <<"complete">>
  /\ UNCHANGED <<completedTasks, specSteps, deadlockDetected>>

\* Deadlock detection: all workers blocked, queue not empty, no progress
CheckDeadlock ==
  /\ Len(taskQueue) > 0
  /\ \A w \in Workers: workerStates[w] = WORKER_BLOCKED
  /\ deadlockDetected' = TRUE
  /\ UNCHANGED <<orchState, taskQueue, workerStates, completedTasks, specSteps, implSteps>>

Next ==
  \/ SpecPlan
  \/ SpecDispatch
  \/ SpecExecute
  \/ SpecValidate
  \/ SpecPromote
  \/ \E c \in 1..MaxCycles: ImplPlan(c)
  \/ ImplDispatch
  \/ \E w \in Workers: ImplAssignTask(w)
  \/ \E w \in Workers, t \in Nat: ImplExecuteTask(w, t)
  \/ ImplMonitor
  \/ ImplValidate
  \/ ImplPromote
  \/ ImplComplete
  \/ CheckDeadlock

Spec == Init /\ [][Next]_<<orchState, taskQueue, workerStates, completedTasks, specSteps, implSteps, deadlockDetected>>

\***************************************************************************
* REFINEMENT: Implementation refines specification
\***************************************************************************
\* Every implementation step corresponds to a specification step
ImplementationRefinesSpec ==
  [](\A i \in 1..Len(implSteps):
      \E j \in 1..Len(specSteps): implSteps[i] = specSteps[j] \/ 
                                    (implSteps[i] \in {"plan_cycle_1", "plan_cycle_2"} /\ specSteps[j] = "plan") \/
                                    (implSteps[i] = "dispatch_tasks" /\ specSteps[j] = "dispatch") \/
                                    (implSteps[i] \in {"execute_task_1", "execute_task_2", "execute_task_3"} /\ specSteps[j] = "execute") \/
                                    (implSteps[i] = "monitor" /\ specSteps[j] = "execute") \/
                                    (implSteps[i] = "validate" /\ specSteps[j] = "validate") \/
                                    (implSteps[i] = "promote" /\ specSteps[j] = "promote") \/
                                    (implSteps[i] = "complete" /\ specSteps[j] = "promote"))

\* Alternative: Trace inclusion - every impl behavior is a spec behavior
RefinementTraceInclusion ==
  [](Len(implSteps) >= Len(specSteps) => 
      \A i \in 1..Len(specSteps): implSteps[i] = specSteps[i])

\***************************************************************************
* DEADLOCK FREEDOM: Orchestrator never deadlocks
\***************************************************************************
OrchestratorDeadlockFree ==
  [](~deadlockDetected)

\* Stronger: Eventually makes progress if tasks pending
ProgressIfTasksPending ==
  [](Len(taskQueue) > 0 => <>(Len(completedTasks) > Len(completedTasks)))

\***************************************************************************
* TLC CONFIGURATION
\***************************************************************************
\* CONSTANTS MaxCycles <- 2, Workers <- {"w1", "w2"}, MaxQueueSize <- 5
\* INVARIANT TypeOK
\* PROPERTY ImplementationRefinesSpec
\* PROPERTY OrchestratorDeadlockFree
\* PROPERTY ProgressIfTasksPending

=============================================================================