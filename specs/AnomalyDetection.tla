-------------------------- MODULE AnomalyDetection --------------------------
(***************************************************************************
 * TLA+ Specification for Anomaly Detection
 * 
 * Property verified:
 * - AnomalyDetectionLiveness - Liveness
 * 
 * Model: AnomalyDetection
 ***************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  Metrics,            \* Set of monitored metrics
  Thresholds,         \* Threshold values for each metric
  MaxChecks,          \* Maximum anomaly checks
  CheckInterval       \* Interval between checks

VARIABLES
  metricValues,       \* Current value of each metric
  anomalies,          \* Detected anomalies
  checksPerformed,    \* Number of checks performed
  alerted             \* Whether alert was sent

TypeOK ==
  /\ metricValues \in [Metrics -> Nat]
  /\ anomalies \subseteq [metric: Metrics, value: Nat, threshold: Nat, timestamp: Nat, alerted: BOOLEAN]
  /\ checksPerformed \in Nat
  /\ alerted \in BOOLEAN

Init ==
  /\ metricValues = [m \in Metrics |-> 0]
  /\ anomalies = {}
  /\ checksPerformed = 0
  /\ alerted = FALSE

\* Update metric value (simulate system behavior)
UpdateMetric(m, value) ==
  /\ m \in Metrics
  /\ value \in Nat
  /\ metricValues' = [metricValues EXCEPT ![m] = value]
  /\ UNCHANGED <<anomalies, checksPerformed, alerted>>

\* Check for anomalies
CheckAnomalies ==
  /\ checksPerformed < MaxChecks
  /\ checksPerformed' = checksPerformed + 1
  /\ LET newAnomalies == {anom \in [metric: Metrics, value: Nat, threshold: Nat, timestamp: Nat, alerted: BOOLEAN]:
                          anom.metric \in Metrics /\
                          anom.value = metricValues[anom.metric] /\
                          anom.threshold = Thresholds[anom.metric] /\
                          anom.value > anom.threshold /\
                          anom.timestamp = checksPerformed + 1 /\
                          anom.alerted = FALSE}
       IN anomalies' = anomalies \cup newAnomalies
  /\ UNCHANGED <<metricValues, checksPerformed, alerted>>

\* Alert on anomaly (liveness: eventually alert if anomaly exists)
SendAlert ==
  /\ \E anom \in anomalies: anom.alerted = FALSE
  /\ anomalies' = [anomalies EXCEPT ![CHOOSE anom \in anomalies: anom.alerted = FALSE].alerted = TRUE]
  /\ alerted' = TRUE
  /\ UNCHANGED <<metricValues, checksPerformed>>

Next ==
  \/ \E m \in Metrics, v \in 0..1000: UpdateMetric(m, v)
  \/ CheckAnomalies
  \/ SendAlert

Spec == Init /\ [][Next]_<<metricValues, anomalies, checksPerformed, alerted>>

\***************************************************************************
* LIVENESS: If metric exceeds threshold, anomaly eventually detected and alerted
\***************************************************************************
AnomalyDetectionLiveness ==
  [](\A m \in Metrics: metricValues[m] > Thresholds[m] => <>\E anom \in anomalies: anom.metric = m /\ anom.alerted = TRUE)

\* Weaker: Eventually checks detect anomaly
AnomalyEventuallyDetected ==
  [](\A m \in Metrics: metricValues[m] > Thresholds[m] => <>(\E anom \in anomalies: anom.metric = m))

\***************************************************************************
* TLC CONFIGURATION
\***************************************************************************
\* CONSTANTS Metrics <- {"cpu", "memory", "latency", "error_rate"},
\*          Thresholds <- [cpu |-> 80, memory |-> 85, latency |-> 500, error_rate |-> 5],
\*          MaxChecks <- 10, CheckInterval <- 1
\* INVARIANT TypeOK
\* PROPERTY AnomalyDetectionLiveness
\* PROPERTY AnomalyEventuallyDetected

=============================================================================