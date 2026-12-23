/** Chaos Engineering Integration (P9.3).
 * Integração com Litmus, Chaos Mesh, e ferramentas de injeção de falhas. */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";

/** Tipos de experimento de chaos. */
export type ChaosExperimentType = 
  | "pod_failure" 
  | "network_latency" 
  | "network_partition" 
  | "cpu_stress" 
  | "memory_stress" 
  | "disk_fill" 
  | "dns_failure" 
  | "clock_drift" 
  | "process_kill" 
  | "custom";

/** Status do experimento. */
export type ChaosStatus = "pending" | "running" | "completed" | "failed" | "aborted" | "paused";

/** Configuração do experimento. */
export interface ChaosExperimentConfig {
  /** ID único. */
  id: string;
  /** Nome legível. */
  name: string;
  /** Descrição. */
  description: string;
  /** Tipo de falha. */
  type: ChaosExperimentType;
  /** Namespace alvo. */
  namespace: string;
  /** Seletor de pods/serviços. */
  targetSelector: TargetSelector;
  /** Parâmetros do experimento. */
  parameters: ChaosParameters;
  /** Duração (segundos). */
  durationSeconds: number;
  /** Critérios de abort. */
  abortConditions: AbortCondition[];
  /** Métricas de sucesso. */
  successCriteria: SuccessCriterion[];
  /** Agendamento (cron). */
  schedule?: string;
  /** Labels. */
  labels: Record<string, string>;
}

/** Seletor de alvo. */
export interface TargetSelector {
  /** Tipo de alvo. */
  type: "pod" | "deployment" | "statefulset" | "daemonset" | "service" | "namespace";
  /** Labels para seleção. */
  labelSelectors: Record<string, string>;
  /** Nomes específicos (opcional). */
  names?: string[];
  /** Modo de seleção. */
  mode: "one" | "all" | "percentage" | "fixed-count";
  /** Valor para modo percentage/fixed-count. */
  value?: number;
}

/** Parâmetros específicos do experimento. */
export interface ChaosParameters {
  /** Para network_latency. */
  latencyMs?: number;
  jitterMs?: number;
  /** Para network_partition. */
  direction?: "egress" | "ingress" | "both";
  /** Para cpu_stress. */
  cpuPercent?: number;
  workers?: number;
  /** Para memory_stress. */
  memoryPercent?: number;
  /** Para disk_fill. */
  diskPercent?: number;
  path?: string;
  /** Para dns_failure. */
  dnsServer?: string;
  /** Para clock_drift. */
  offsetSeconds?: number;
  /** Para process_kill. */
  signal?: string;
  /** Parâmetros customizados. */
  custom?: Record<string, any>;
}

/** Condição de abort. */
export interface AbortCondition {
  /** Métrica a monitorar. */
  metric: string;
  /** Operador. */
  operator: ">" | "<" | ">=" | "<=" | "==" | "!=";
  /** Valor limite. */
  threshold: number;
  /** Janela de avaliação (segundos). */
  windowSeconds: number;
}

/** Critério de sucesso. */
export interface SuccessCriterion {
  /** Métrica. */
  metric: string;
  /** Operador. */
  operator: ">" | "<" | ">=" | "<=" | "==" | "!=";
  /** Valor esperado. */
  threshold: number;
  /** Descrição. */
  description: string;
}

/** Resultado do experimento. */
export interface ChaosExperimentResult {
  id: string;
  experimentId: string;
  experimentName: string;
  status: ChaosStatus;
  startTime: string;
  endTime?: string;
  durationSeconds: number;
  targetSelector: TargetSelector;
  parameters: ChaosParameters;
  events: ChaosEvent[];
  metrics: ChaosMetric[];
  verdict: "pass" | "fail" | "inconclusive";
  analysis: string;
}

/** Evento durante experimento. */
export interface ChaosEvent {
  timestamp: string;
  type: "started" | "injected" | "abort_triggered" | "recovery" | "completed" | "error";
  message: string;
  details?: Record<string, any>;
}

/** Métrica coletada. */
export interface ChaosMetric {
  name: string;
  timestamp: string;
  value: number;
  labels: Record<string, string>;
}

/** Gerenciador de Chaos Engineering. */
export class ChaosEngineeringManager {
  private db: DatabaseSync;
  private experiments: Map<string, ChaosExperimentConfig> = new Map();
  private runningExperiments: Map<string, ChaosExperimentResult> = new Map();
  private kubeconfig: string;

  constructor(db: DatabaseSync, kubeconfig?: string) {
    this.db = db;
    this.kubeconfig = kubeconfig || process.env.KUBECONFIG || "";
    this.initializeSchema();
    this.loadExperiments();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chaos_experiments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        type TEXT NOT NULL,
        namespace TEXT NOT NULL,
        target_selector TEXT NOT NULL,
        parameters TEXT NOT NULL,
        duration_seconds INTEGER NOT NULL,
        abort_conditions TEXT NOT NULL,
        success_criteria TEXT NOT NULL,
        schedule TEXT,
        labels TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chaos_results (
        id TEXT PRIMARY KEY,
        experiment_id TEXT NOT NULL,
        experiment_name TEXT NOT NULL,
        status TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT,
        duration_seconds INTEGER NOT NULL,
        target_selector TEXT NOT NULL,
        parameters TEXT NOT NULL,
        events TEXT NOT NULL,
        metrics TEXT NOT NULL,
        verdict TEXT NOT NULL,
        analysis TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_chaos_results_exp ON chaos_results(experiment_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_chaos_results_status ON chaos_results(status);
    `);
  }

  private loadExperiments(): void {
    const rows = this.db.prepare("SELECT * FROM chaos_experiments").all() as any[];
    for (const row of rows) {
      this.experiments.set(row.id, {
        id: row.id,
        name: row.name,
        description: row.description,
        type: row.type,
        namespace: row.namespace,
        targetSelector: JSON.parse(row.target_selector),
        parameters: JSON.parse(row.parameters),
        durationSeconds: row.duration_seconds,
        abortConditions: JSON.parse(row.abort_conditions),
        successCriteria: JSON.parse(row.success_criteria),
        schedule: row.schedule,
        labels: JSON.parse(row.labels),
      });
    }
    console.log(`[Chaos] ${this.experiments.size} experimentos carregados`);
  }

  /** Cria novo experimento. */
  createExperiment(config: Omit<ChaosExperimentConfig, "id">): ChaosExperimentConfig {
    const experiment: ChaosExperimentConfig = {
      ...config,
      id: `chaos-${randomUUID()}`,
    };

    this.experiments.set(experiment.id, experiment);

    this.db.prepare(`
      INSERT INTO chaos_experiments (id, name, description, type, namespace, target_selector, parameters, duration_seconds, abort_conditions, success_criteria, schedule, labels, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      experiment.id,
      experiment.name,
      experiment.description,
      experiment.type,
      experiment.namespace,
      JSON.stringify(experiment.targetSelector),
      JSON.stringify(experiment.parameters),
      experiment.durationSeconds,
      JSON.stringify(experiment.abortConditions),
      JSON.stringify(experiment.successCriteria),
      experiment.schedule || null,
      JSON.stringify(experiment.labels),
      new Date().toISOString(),
      new Date().toISOString()
    );

    console.log(`[Chaos] Experimento criado: ${experiment.name} (${experiment.id})`);
    return experiment;
  }

  /** Executa experimento. */
  async runExperiment(experimentId: string): Promise<ChaosExperimentResult> {
    const experiment = this.experiments.get(experimentId);
    if (!experiment) {
      throw new Error(`Experimento não encontrado: ${experimentId}`);
    }

    const result: ChaosExperimentResult = {
      id: `run-${randomUUID()}`,
      experimentId,
      experimentName: experiment.name,
      status: "running",
      startTime: new Date().toISOString(),
      durationSeconds: 0,
      targetSelector: experiment.targetSelector,
      parameters: experiment.parameters,
      events: [],
      metrics: [],
      verdict: "inconclusive",
      analysis: "",
    };

    this.runningExperiments.set(experimentId, result);
    this.addEvent(result, "started", `Experimento ${experiment.name} iniciado`);

    try {
      // Aplica injeção de falha
      await this.injectFault(experiment, result);

      // Monitora durante duração
      await this.monitorExperiment(experiment, result);

      // Remove injeção
      await this.removeFault(experiment, result);

      result.status = "completed";
      result.endTime = new Date().toISOString();
      result.durationSeconds = experiment.durationSeconds;
      result.verdict = this.evaluateVerdict(experiment, result);
      result.analysis = this.generateAnalysis(experiment, result);

      this.addEvent(result, "completed", `Experimento concluído: ${result.verdict}`);

    } catch (error) {
      result.status = "failed";
      result.endTime = new Date().toISOString();
      result.durationSeconds = Math.floor((Date.now() - new Date(result.startTime).getTime()) / 1000);
      result.verdict = "fail";
      result.analysis = `Erro: ${error}`;

      this.addEvent(result, "error", `Falha: ${error}`);
      await this.removeFault(experiment, result).catch(() => {});
    }

    // Persiste resultado
    this.persistResult(result);
    this.runningExperiments.delete(experimentId);

    return result;
  }

  /** Injeta falha baseada no tipo. */
  private async injectFault(experiment: ChaosExperimentConfig, result: ChaosExperimentResult): Promise<void> {
    this.addEvent(result, "injected", `Injetando falha: ${experiment.type}`);

    switch (experiment.type) {
      case "pod_failure":
        await this.injectPodFailure(experiment);
        break;
      case "network_latency":
        await this.injectNetworkLatency(experiment);
        break;
      case "network_partition":
        await this.injectNetworkPartition(experiment);
        break;
      case "cpu_stress":
        await this.injectCPUStress(experiment);
        break;
      case "memory_stress":
        await this.injectMemoryStress(experiment);
        break;
      case "disk_fill":
        await this.injectDiskFill(experiment);
        break;
      case "dns_failure":
        await this.injectDNSFailure(experiment);
        break;
      case "clock_drift":
        await this.injectClockDrift(experiment);
        break;
      case "process_kill":
        await this.injectProcessKill(experiment);
        break;
      case "custom":
        await this.injectCustom(experiment);
        break;
    }
  }

  /** Remove falha injetada. */
  private async removeFault(experiment: ChaosExperimentConfig, result: ChaosExperimentResult): Promise<void> {
    this.addEvent(result, "recovery", `Removendo falha: ${experiment.type}`);

    switch (experiment.type) {
      case "pod_failure":
        await this.removePodFailure(experiment);
        break;
      case "network_latency":
      case "network_partition":
        await this.removeNetworkChaos(experiment);
        break;
      case "cpu_stress":
      case "memory_stress":
      case "disk_fill":
        await this.removeStress(experiment);
        break;
      case "dns_failure":
        await this.removeDNSFailure(experiment);
        break;
      case "clock_drift":
        await this.removeClockDrift(experiment);
        break;
      case "process_kill":
        // Process kill é auto-recovery
        break;
      case "custom":
        await this.removeCustom(experiment);
        break;
    }
  }

  // ============================================================
  // IMPLEMENTAÇÕES DE INJEÇÃO (via kubectl/Litmus/Chaos Mesh)
  // ============================================================

  private async injectPodFailure(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector } = experiment;
    const selector = this.buildLabelSelector(targetSelector.labelSelectors);
    
    // Usa kubectl para deletar pod (simula falha)
    const cmd = `kubectl delete pod -n ${namespace} -l ${selector} --force --grace-period=0`;
    this.executeKubectl(cmd);
  }

  private async removePodFailure(experiment: ChaosExperimentConfig): Promise<void> {
    // Pod será recriado pelo controller (Deployment/StatefulSet)
    // Apenas aguarda
    await this.sleep(5000);
  }

  private async injectNetworkLatency(experiment: ChaosExperimentConfig): Promise<void> {
    // Usa tc (traffic control) via sidecar ou Chaos Mesh
    const { namespace, targetSelector, parameters } = experiment;
    const selector = this.buildLabelSelector(targetSelector.labelSelectors);
    const latency = parameters.latencyMs || 100;
    const jitter = parameters.jitterMs || 0;

    // Exemplo com Chaos Mesh NetworkChaos
    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: NetworkChaos
metadata:
  name: latency-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  action: delay
  mode: one
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  delay:
    latency: "${latency}ms"
    jitter: "${jitter}ms"
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async injectNetworkPartition(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector, parameters } = experiment;
    const selector = this.buildLabelSelector(targetSelector.labelSelectors);
    const direction = parameters.direction || "both";

    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: NetworkChaos
metadata:
  name: partition-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  action: partition
  mode: all
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  direction: ${direction}
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async removeNetworkChaos(experiment: ChaosExperimentConfig): Promise<void> {
    const names = [`latency-${experiment.id.slice(0, 8)}`, `partition-${experiment.id.slice(0, 8)}`];
    for (const name of names) {
      this.executeKubectl(`kubectl delete networkchaos ${name} -n ${experiment.namespace} --ignore-not-found=true`);
    }
  }

  private async injectCPUStress(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector, parameters } = experiment;
    const selector = this.buildLabelSelector(targetSelector.labelSelectors);
    const cpuPercent = parameters.cpuPercent || 80;
    const workers = parameters.workers || 4;

    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: StressChaos
metadata:
  name: cpu-stress-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  mode: one
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  stressors:
    cpu:
      workers: ${workers}
      load: ${cpuPercent}
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async injectMemoryStress(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector, parameters } = experiment;
    const memoryPercent = parameters.memoryPercent || 80;

    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: StressChaos
metadata:
  name: memory-stress-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  mode: one
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  stressors:
    memory:
      workers: 4
      size: "${memoryPercent}%"
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async injectDiskFill(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector, parameters } = experiment;
    const diskPercent = parameters.diskPercent || 90;
    const chaosPath = parameters.path || os.tmpdir();

    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: StressChaos
metadata:
  name: disk-fill-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  mode: one
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  stressors:
    disk:
      workers: 1
      size: "${diskPercent}%"
      path: "${chaosPath}"
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async removeStress(experiment: ChaosExperimentConfig): Promise<void> {
    const names = [`cpu-stress-${experiment.id.slice(0, 8)}`, `memory-stress-${experiment.id.slice(0, 8)}`, `disk-fill-${experiment.id.slice(0, 8)}`];
    for (const name of names) {
      this.executeKubectl(`kubectl delete stresschaos ${name} -n ${experiment.namespace} --ignore-not-found=true`);
    }
  }

  private async injectDNSFailure(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector } = experiment;
    const selector = this.buildLabelSelector(targetSelector.labelSelectors);

    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: DNSChaos
metadata:
  name: dns-failure-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  action: error
  mode: one
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  pattern: "*.external.service"
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async removeDNSFailure(experiment: ChaosExperimentConfig): Promise<void> {
    this.executeKubectl(`kubectl delete dnschaos dns-failure-${experiment.id.slice(0, 8)} -n ${experiment.namespace} --ignore-not-found=true`);
  }

  private async injectClockDrift(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector, parameters } = experiment;
    const offset = parameters.offsetSeconds || 300;

    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: TimeChaos
metadata:
  name: clock-drift-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  mode: one
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  timeOffset: "${offset}s"
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async removeClockDrift(experiment: ChaosExperimentConfig): Promise<void> {
    this.executeKubectl(`kubectl delete timechaos clock-drift-${experiment.id.slice(0, 8)} -n ${experiment.namespace} --ignore-not-found=true`);
  }

  private async injectProcessKill(experiment: ChaosExperimentConfig): Promise<void> {
    const { namespace, targetSelector, parameters } = experiment;
    const signal = parameters.signal || "SIGKILL";

    const manifest = `
apiVersion: chaos-mesh.org/v1alpha1
kind: PodChaos
metadata:
  name: pod-kill-${experiment.id.slice(0, 8)}
  namespace: ${namespace}
spec:
  action: pod-failure
  mode: one
  selector:
    labelSelectors:
${Object.entries(targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  duration: "${experiment.durationSeconds}s"
`;
    this.applyManifest(manifest);
  }

  private async injectCustom(experiment: ChaosExperimentConfig): Promise<void> {
    // Executa comando customizado
    if (experiment.parameters.custom?.command) {
      this.executeKubectl(experiment.parameters.custom.command);
    }
  }

  private async removeCustom(experiment: ChaosExperimentConfig): Promise<void> {
    if (experiment.parameters.custom?.cleanupCommand) {
      this.executeKubectl(experiment.parameters.custom.cleanupCommand);
    }
  }

  // ============================================================
  // MONITORAMENTO E AVALIAÇÃO
  // ============================================================

  private async monitorExperiment(experiment: ChaosExperimentConfig, result: ChaosExperimentResult): Promise<void> {
    const intervalMs = 5000;
    const endTime = Date.now() + experiment.durationSeconds * 1000;
    let abortTriggered = false;

    while (Date.now() < endTime && !abortTriggered) {
      // Coleta métricas
      const metrics = await this.collectMetrics(experiment);
      result.metrics.push(...metrics);

      // Verifica condições de abort
      for (const condition of experiment.abortConditions) {
        if (this.checkAbortCondition(condition, result.metrics)) {
          this.addEvent(result, "abort_triggered", `Abort condition triggered: ${condition.metric} ${condition.operator} ${condition.threshold}`);
          abortTriggered = true;
          break;
        }
      }

      await this.sleep(intervalMs);
    }

    if (abortTriggered) {
      result.status = "aborted";
    }
  }

  private async collectMetrics(experiment: ChaosExperimentConfig): Promise<ChaosMetric[]> {
    // Em produção, consultaria Prometheus/Monitoring
    // Simulação
    return [
      {
        name: "cpu_usage",
        timestamp: new Date().toISOString(),
        value: Math.random() * 100,
        labels: { namespace: experiment.namespace, experiment: experiment.id },
      },
      {
        name: "memory_usage",
        timestamp: new Date().toISOString(),
        value: Math.random() * 100,
        labels: { namespace: experiment.namespace, experiment: experiment.id },
      },
      {
        name: "latency_p99",
        timestamp: new Date().toISOString(),
        value: Math.random() * 500,
        labels: { namespace: experiment.namespace, experiment: experiment.id },
      },
      {
        name: "error_rate",
        timestamp: new Date().toISOString(),
        value: Math.random() * 10,
        labels: { namespace: experiment.namespace, experiment: experiment.id },
      },
    ];
  }

  private checkAbortCondition(condition: AbortCondition, metrics: ChaosMetric[]): boolean {
    const relevantMetrics = metrics.filter(m => m.name === condition.metric);
    if (relevantMetrics.length === 0) return false;

    const latest = relevantMetrics.slice(-condition.windowSeconds / 5); // aprox 5s intervals
    const avg = latest.reduce((sum, m) => sum + m.value, 0) / latest.length;

    switch (condition.operator) {
      case ">": return avg > condition.threshold;
      case "<": return avg < condition.threshold;
      case ">=": return avg >= condition.threshold;
      case "<=": return avg <= condition.threshold;
      case "==": return avg === condition.threshold;
      case "!=": return avg !== condition.threshold;
      default: return false;
    }
  }

  private evaluateVerdict(experiment: ChaosExperimentConfig, result: ChaosExperimentResult): "pass" | "fail" | "inconclusive" {
    if (result.status === "failed" || result.status === "aborted") {
      return "fail";
    }

    // Verifica critérios de sucesso
    let allPassed = true;
    for (const criterion of experiment.successCriteria) {
      const relevantMetrics = result.metrics.filter(m => m.name === criterion.metric);
      if (relevantMetrics.length === 0) {
        allPassed = false;
        break;
      }

      const latest = relevantMetrics[relevantMetrics.length - 1].value;
      let passed = false;

      switch (criterion.operator) {
        case ">": passed = latest > criterion.threshold; break;
        case "<": passed = latest < criterion.threshold; break;
        case ">=": passed = latest >= criterion.threshold; break;
        case "<=": passed = latest <= criterion.threshold; break;
        case "==": passed = latest === criterion.threshold; break;
        case "!=": passed = latest !== criterion.threshold; break;
      }

      if (!passed) {
        allPassed = false;
        break;
      }
    }

    return allPassed ? "pass" : "fail";
  }

  private generateAnalysis(experiment: ChaosExperimentConfig, result: ChaosExperimentResult): string {
    const lines: string[] = [];
    lines.push(`Análise do Experimento: ${experiment.name}`);
    lines.push(`Tipo: ${experiment.type}`);
    lines.push(`Duração: ${result.durationSeconds}s`);
    lines.push(`Status: ${result.status}`);
    lines.push(`Veredito: ${result.verdict.toUpperCase()}`);
    lines.push("");

    lines.push("Eventos:");
    for (const event of result.events) {
      lines.push(`  [${event.timestamp}] ${event.type}: ${event.message}`);
    }
    lines.push("");

    lines.push("Métricas Finais:");
    const latestMetrics = new Map<string, ChaosMetric>();
    for (const m of result.metrics) {
      latestMetrics.set(m.name, m);
    }
    for (const [name, metric] of latestMetrics) {
      lines.push(`  ${name}: ${metric.value.toFixed(2)}`);
    }
    lines.push("");

    lines.push("Critérios de Sucesso:");
    for (const criterion of experiment.successCriteria) {
      const relevant = result.metrics.filter(m => m.name === criterion.metric);
      const latest = relevant[relevant.length - 1]?.value || 0;
      const passed = this.checkCriterion(criterion, latest);
      lines.push(`  ${criterion.description}: ${passed ? "PASS" : "FAIL"} (${latest.toFixed(2)} ${criterion.operator} ${criterion.threshold})`);
    }

    return lines.join("\n");
  }

  private checkCriterion(criterion: SuccessCriterion, value: number): boolean {
    switch (criterion.operator) {
      case ">": return value > criterion.threshold;
      case "<": return value < criterion.threshold;
      case ">=": return value >= criterion.threshold;
      case "<=": return value <= criterion.threshold;
      case "==": return value === criterion.threshold;
      case "!=": return value !== criterion.threshold;
      default: return false;
    }
  }

  // ============================================================
  // UTILITÁRIOS
  // ============================================================

  private buildLabelSelector(labels: Record<string, string>): string {
    return Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(",");
  }

  private applyManifest(manifest: string): void {
    // Salva manifest temporário e aplica
    const tempFile = path.join(os.tmpdir(), `chaos-${randomUUID()}.yaml`);
    fs.writeFileSync(tempFile, manifest);
    this.executeKubectl(`kubectl apply -f ${tempFile}`);
    fs.unlinkSync(tempFile);
  }

  private executeKubectl(cmd: string): { stdout: string; stderr: string; status: number | null } {
    const fullCmd = this.kubeconfig ? `${cmd} --kubeconfig=${this.kubeconfig}` : cmd;
    return spawnSync("sh", ["-c", fullCmd], {
      encoding: "utf8",
      timeout: 60000,
      maxBuffer: 10 * 1024 * 1024,
    });
  }

  private addEvent(result: ChaosExperimentResult, type: ChaosEvent["type"], message: string, details?: Record<string, any>): void {
    result.events.push({
      timestamp: new Date().toISOString(),
      type,
      message,
      details,
    });
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private persistResult(result: ChaosExperimentResult): void {
    this.db.prepare(`
      INSERT INTO chaos_results (id, experiment_id, experiment_name, status, start_time, end_time, duration_seconds, target_selector, parameters, events, metrics, verdict, analysis)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      result.id,
      result.experimentId,
      result.experimentName,
      result.status,
      result.startTime,
      result.endTime || null,
      result.durationSeconds,
      JSON.stringify(result.targetSelector),
      JSON.stringify(result.parameters),
      JSON.stringify(result.events),
      JSON.stringify(result.metrics),
      result.verdict,
      result.analysis
    );
  }

  /** Lista experimentos. */
  listExperiments(): ChaosExperimentConfig[] {
    return Array.from(this.experiments.values());
  }

  /** Obtém resultados de um experimento. */
  getResults(experimentId: string): ChaosExperimentResult[] {
    const rows = this.db.prepare("SELECT * FROM chaos_results WHERE experiment_id = ? ORDER BY start_time DESC").all(experimentId) as any[];
    return rows.map(r => ({
      ...r,
      targetSelector: JSON.parse(r.target_selector),
      parameters: JSON.parse(r.parameters),
      events: JSON.parse(r.events),
      metrics: JSON.parse(r.metrics),
    }));
  }

  /** Gera manifestos YAML para instalação. */
  generateManifests(experimentId: string): string {
    const experiment = this.experiments.get(experimentId);
    if (!experiment) throw new Error("Experimento não encontrado");

    const manifests: string[] = [];

    // Gera manifestos baseados no tipo
    switch (experiment.type) {
      case "network_latency":
      case "network_partition":
        manifests.push(this.generateNetworkChaosManifest(experiment));
        break;
      case "cpu_stress":
      case "memory_stress":
      case "disk_fill":
        manifests.push(this.generateStressChaosManifest(experiment));
        break;
      case "dns_failure":
        manifests.push(this.generateDNSChaosManifest(experiment));
        break;
      case "clock_drift":
        manifests.push(this.generateTimeChaosManifest(experiment));
        break;
      case "pod_failure":
      case "process_kill":
        manifests.push(this.generatePodChaosManifest(experiment));
        break;
    }

    return manifests.join("\n---\n");
  }

  private generateNetworkChaosManifest(experiment: ChaosExperimentConfig): string {
    return `
apiVersion: chaos-mesh.org/v1alpha1
kind: NetworkChaos
metadata:
  name: ${experiment.id}
  namespace: ${experiment.namespace}
spec:
  action: ${experiment.type === "network_latency" ? "delay" : "partition"}
  mode: one
  selector:
    labelSelectors:
${Object.entries(experiment.targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  ${experiment.type === "network_latency" ? `delay:
    latency: "${experiment.parameters.latencyMs}ms"
    jitter: "${experiment.parameters.jitterMs || 0}ms"` : `direction: ${experiment.parameters.direction || "both"}`}
  duration: "${experiment.durationSeconds}s"
`;
  }

  private generateStressChaosManifest(experiment: ChaosExperimentConfig): string {
    const stressor = experiment.type === "cpu_stress" ? "cpu" : experiment.type === "memory_stress" ? "memory" : "disk";
    return `
apiVersion: chaos-mesh.org/v1alpha1
kind: StressChaos
metadata:
  name: ${experiment.id}
  namespace: ${experiment.namespace}
spec:
  mode: one
  selector:
    labelSelectors:
${Object.entries(experiment.targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  stressors:
    ${stressor}:
      ${stressor === "cpu" ? `workers: ${experiment.parameters.workers || 4}
      load: ${experiment.parameters.cpuPercent || 80}` : stressor === "memory" ? `workers: 4
      size: "${experiment.parameters.memoryPercent || 80}%"` : `workers: 1
      size: "${experiment.parameters.diskPercent || 90}%"
      path: "${experiment.parameters.path || "/tmp"}"`}
  duration: "${experiment.durationSeconds}s"
`;
  }

  private generateDNSChaosManifest(experiment: ChaosExperimentConfig): string {
    return `
apiVersion: chaos-mesh.org/v1alpha1
kind: DNSChaos
metadata:
  name: ${experiment.id}
  namespace: ${experiment.namespace}
spec:
  action: error
  mode: one
  selector:
    labelSelectors:
${Object.entries(experiment.targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  pattern: "*.external.service"
  duration: "${experiment.durationSeconds}s"
`;
  }

  private generateTimeChaosManifest(experiment: ChaosExperimentConfig): string {
    return `
apiVersion: chaos-mesh.org/v1alpha1
kind: TimeChaos
metadata:
  name: ${experiment.id}
  namespace: ${experiment.namespace}
spec:
  mode: one
  selector:
    labelSelectors:
${Object.entries(experiment.targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  timeOffset: "${experiment.parameters.offsetSeconds}s"
  duration: "${experiment.durationSeconds}s"
`;
  }

  private generatePodChaosManifest(experiment: ChaosExperimentConfig): string {
    return `
apiVersion: chaos-mesh.org/v1alpha1
kind: PodChaos
metadata:
  name: ${experiment.id}
  namespace: ${experiment.namespace}
spec:
  action: pod-failure
  mode: one
  selector:
    labelSelectors:
${Object.entries(experiment.targetSelector.labelSelectors).map(([k, v]) => `      ${k}: "${v}"`).join("\n")}
  duration: "${experiment.durationSeconds}s"
`;
  }
}

/** Cria gerenciador de chaos engineering. */
export function createChaosEngineeringManager(db: DatabaseSync, kubeconfig?: string): ChaosEngineeringManager {
  return new ChaosEngineeringManager(db, kubeconfig);
}

/** Experimentos pré-definidos comuns. */
export const CHAOS_EXPERIMENTS = {
  // Testa resiliência a latência de rede
  networkLatency: (namespace: string): Omit<ChaosExperimentConfig, "id"> => ({
    name: "Network Latency Test",
    description: "Injeta latência de 200ms para testar timeouts e circuit breakers",
    type: "network_latency",
    namespace,
    targetSelector: {
      type: "deployment",
      labelSelectors: { app: "lucky-rsi" },
      mode: "one",
    },
    parameters: { latencyMs: 200, jitterMs: 50 },
    durationSeconds: 60,
    abortConditions: [
      { metric: "error_rate", operator: ">", threshold: 50, windowSeconds: 10 },
      { metric: "latency_p99", operator: ">", threshold: 5000, windowSeconds: 10 },
    ],
    successCriteria: [
      { metric: "error_rate", operator: "<", threshold: 5, description: "Taxa de erro < 5%" },
      { metric: "latency_p99", operator: "<", threshold: 2000, description: "P99 < 2s" },
    ],
    labels: { team: "platform", severity: "low" },
  }),

  // Testa circuit breaker
  circuitBreaker: (namespace: string): Omit<ChaosExperimentConfig, "id"> => ({
    name: "Circuit Breaker Test",
    description: "Injeta falhas de rede para validar circuit breaker",
    type: "network_partition",
    namespace,
    targetSelector: {
      type: "deployment",
      labelSelectors: { app: "lucky-rsi" },
      mode: "one",
    },
    parameters: { direction: "egress" },
    durationSeconds: 30,
    abortConditions: [
      { metric: "error_rate", operator: ">", threshold: 90, windowSeconds: 5 },
    ],
    successCriteria: [
      { metric: "error_rate", operator: "<", threshold: 10, description: "Circuit breaker abre e erro < 10%" },
    ],
    labels: { team: "platform", severity: "medium" },
  }),

  // Testa CPU stress
  cpuStress: (namespace: string): Omit<ChaosExperimentConfig, "id"> => ({
    name: "CPU Stress Test",
    description: "Estresse de CPU 80% para testar autoscaling e throttling",
    type: "cpu_stress",
    namespace,
    targetSelector: {
      type: "deployment",
      labelSelectors: { app: "lucky-rsi" },
      mode: "one",
    },
    parameters: { cpuPercent: 80, workers: 4 },
    durationSeconds: 120,
    abortConditions: [
      { metric: "cpu_usage", operator: ">", threshold: 95, windowSeconds: 30 },
    ],
    successCriteria: [
      { metric: "cpu_usage", operator: "<", threshold: 90, description: "CPU normaliza após stress" },
      { metric: "error_rate", operator: "<", threshold: 5, description: "Sem erros durante stress" },
    ],
    labels: { team: "platform", severity: "medium" },
  }),

  // Testa pod failure
  podFailure: (namespace: string): Omit<ChaosExperimentConfig, "id"> => ({
    name: "Pod Failure Test",
    description: "Mata pod aleatório para testar self-healing",
    type: "pod_failure",
    namespace,
    targetSelector: {
      type: "deployment",
      labelSelectors: { app: "lucky-rsi" },
      mode: "one",
    },
    parameters: {},
    durationSeconds: 60,
    abortConditions: [
      { metric: "error_rate", operator: ">", threshold: 50, windowSeconds: 10 },
    ],
    successCriteria: [
      { metric: "error_rate", operator: "<", threshold: 5, description: "Recuperação automática < 5% erro" },
    ],
    labels: { team: "platform", severity: "high" },
  }),
};