/** Zero-Trust Network Policies Automation (P9.5).
 * Geração automática de políticas de rede zero-trust para Kubernetes, Cilium, Istio, etc. */

import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

/** Tipos de política de rede. */
export type NetworkPolicyType = 
  | "kubernetes_network_policy" 
  | "cilium_network_policy" 
  | "istio_authorization_policy" 
  | "istio_peer_authentication" 
  | "istio_destination_rule" 
  | "calico_network_policy" 
  | "kuma_mesh_traffic_permission" 
  | "custom";

/** Direção do tráfego. */
export type TrafficDirection = "ingress" | "egress" | "both";

/** Protocolo. */
export type Protocol = "TCP" | "UDP" | "SCTP" | "ICMP" | "ANY";

/** Ação da política. */
export type PolicyAction = "Allow" | "Deny" | "Log" | "Redirect";

/** Configuração de zero-trust. */
export interface ZeroTrustConfig {
  /** Namespace padrão. */
  defaultNamespace: string;
  /** Políticas padrão (deny-all). */
  defaultDeny: boolean;
  /** Habilita mTLS global. */
  globalMTLS: boolean;
  /** Ferramentas alvo. */
  targets: NetworkPolicyType[];
  /** Labels padrão para workloads. */
  defaultLabels: Record<string, string>;
  /** Configuração por ferramenta. */
  toolConfigs: Record<NetworkPolicyType, ToolConfig>;
  /** Regras de naming. */
  namingConvention: NamingConvention;
}

/** Configuração de ferramenta. */
export interface ToolConfig {
  enabled: boolean;
  apiVersion: string;
  kind: string;
  outputDir: string;
}

/** Convenção de nomenclatura. */
export interface NamingConvention {
  prefix: string;
  separator: string;
  includeNamespace: boolean;
  includeDirection: boolean;
  maxLength: number;
}

/** Identidade de workload. */
export interface WorkloadIdentity {
  id: string;
  name: string;
  namespace: string;
  labels: Record<string, string>;
  type: "deployment" | "statefulset" | "daemonset" | "pod" | "service" | "external";
  ports: PortSpec[];
  mtls: boolean;
}

/** Especificação de porta. */
export interface PortSpec {
  port: number;
  protocol: Protocol;
  name?: string;
  targetPort?: number;
}

/** Regra de política. */
export interface PolicyRule {
  id: string;
  name: string;
  description: string;
  direction: TrafficDirection;
  action: PolicyAction;
  from?: PeerSelector[];
  to?: PeerSelector[];
  ports: PortSpec[];
  protocols: Protocol[];
  conditions?: PolicyCondition[];
  logging: boolean;
  priority: number;
}

/** Seletor de peer. */
export interface PeerSelector {
  type: "workload" | "namespace" | "ip_block" | "fqdn" | "service_account";
  workloadSelector?: Record<string, string>;
  namespaceSelector?: Record<string, string>;
  ipBlocks?: IPBlock[];
  fqdns?: string[];
  serviceAccounts?: string[];
}

/** Bloco IP. */
export interface IPBlock {
  cidr: string;
  except?: string[];
}

/** Condição de política. */
export interface PolicyCondition {
  key: string;
  operator: "equals" | "not_equals" | "in" | "not_in" | "matches" | "not_matches";
  values: string[];
}

/** Política de rede gerada. */
export interface GeneratedPolicy {
  id: string;
  name: string;
  type: NetworkPolicyType;
  namespace: string;
  spec: any; // Spec específico da ferramenta
  yaml: string;
  hash: string;
  rules: PolicyRule[];
  createdAt: string;
  version: string;
}

/** Gerenciador de Zero-Trust. */
export class ZeroTrustManager {
  private config: ZeroTrustConfig;
  private db: DatabaseSync;
  private workloads: Map<string, WorkloadIdentity> = new Map();
  private policies: Map<string, GeneratedPolicy> = new Map();
  private rules: Map<string, PolicyRule> = new Map();

  constructor(config: ZeroTrustConfig, db: DatabaseSync) {
    const defaultToolConfigs: Record<string, ToolConfig> = {
      kubernetes_network_policy: { enabled: true, apiVersion: "networking.k8s.io/v1", kind: "NetworkPolicy", outputDir: "./policies/k8s" },
      cilium_network_policy: { enabled: true, apiVersion: "cilium.io/v2", kind: "CiliumNetworkPolicy", outputDir: "./policies/cilium" },
      istio_authorization_policy: { enabled: true, apiVersion: "security.istio.io/v1beta1", kind: "AuthorizationPolicy", outputDir: "./policies/istio" },
      istio_peer_authentication: { enabled: true, apiVersion: "security.istio.io/v1beta1", kind: "PeerAuthentication", outputDir: "./policies/istio" },
      istio_destination_rule: { enabled: true, apiVersion: "networking.istio.io/v1beta1", kind: "DestinationRule", outputDir: "./policies/istio" },
      calico_network_policy: { enabled: false, apiVersion: "projectcalico.org/v3", kind: "NetworkPolicy", outputDir: "./policies/calico" },
      kuma_mesh_traffic_permission: { enabled: false, apiVersion: "kuma.io/v1alpha1", kind: "MeshTrafficPermission", outputDir: "./policies/kuma" },
      custom: { enabled: false, apiVersion: "", kind: "", outputDir: "./policies/custom" },
    };

    const defaultNaming: NamingConvention = {
      prefix: "zt",
      separator: "-",
      includeNamespace: true,
      includeDirection: true,
      maxLength: 63,
    };

    this.config = {
      ...config,
      defaultNamespace: config.defaultNamespace ?? "default",
      defaultDeny: config.defaultDeny ?? true,
      globalMTLS: config.globalMTLS ?? true,
      targets: config.targets ?? ["kubernetes_network_policy", "cilium_network_policy", "istio_authorization_policy"],
      defaultLabels: config.defaultLabels ?? { managedBy: "lucky-rsi" },
      toolConfigs: { ...defaultToolConfigs, ...config.toolConfigs },
      namingConvention: { ...defaultNaming, ...config.namingConvention },
    };
    this.db = db;
    this.initializeSchema();
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    for (const [, toolConfig] of Object.entries(this.config.toolConfigs)) {
      if (toolConfig.enabled) {
        fs.mkdirSync(toolConfig.outputDir, { recursive: true });
      }
    }
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS zt_workloads (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        namespace TEXT NOT NULL,
        labels TEXT NOT NULL,
        type TEXT NOT NULL,
        ports TEXT NOT NULL,
        mtls INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS zt_policies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        namespace TEXT NOT NULL,
        spec TEXT NOT NULL,
        yaml TEXT NOT NULL,
        hash TEXT NOT NULL,
        rules TEXT NOT NULL,
        created_at TEXT NOT NULL,
        version TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS zt_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        direction TEXT NOT NULL,
        action TEXT NOT NULL,
        from_peers TEXT,
        to_peers TEXT,
        ports TEXT NOT NULL,
        protocols TEXT NOT NULL,
        conditions TEXT,
        logging INTEGER NOT NULL DEFAULT 0,
        priority INTEGER NOT NULL DEFAULT 100,
        created_at TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS zt_audit (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        changes TEXT,
        performed_by TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
    `);
  }

  /** Registra workload. */
  registerWorkload(workload: Omit<WorkloadIdentity, "id">): WorkloadIdentity {
    const id = `wl-${randomUUID()}`;
    const fullWorkload: WorkloadIdentity = { ...workload, id };

    this.workloads.set(id, fullWorkload);

    this.db.prepare(`
      INSERT INTO zt_workloads (id, name, namespace, labels, type, ports, mtls, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      workload.name,
      workload.namespace,
      JSON.stringify(workload.labels),
      workload.type,
      JSON.stringify(workload.ports),
      workload.mtls ? 1 : 0,
      new Date().toISOString(),
      new Date().toISOString()
    );

    this.audit("register", "workload", id, { name: workload.name, namespace: workload.namespace });
    return fullWorkload;
  }

  /** Cria regra de política. */
  createRule(rule: Omit<PolicyRule, "id">): PolicyRule {
    const fullRule: PolicyRule = {
      ...rule,
      id: `rule-${randomUUID()}`,
    };

    this.rules.set(fullRule.id, fullRule);

    this.db.prepare(`
      INSERT INTO zt_rules (id, name, description, direction, action, from_peers, to_peers, ports, protocols, conditions, logging, priority, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      fullRule.id,
      fullRule.name,
      fullRule.description,
      fullRule.direction,
      fullRule.action,
      fullRule.from ? JSON.stringify(fullRule.from) : null,
      fullRule.to ? JSON.stringify(fullRule.to) : null,
      JSON.stringify(fullRule.ports),
      JSON.stringify(fullRule.protocols),
      fullRule.conditions ? JSON.stringify(fullRule.conditions) : null,
      fullRule.logging ? 1 : 0,
      fullRule.priority,
      new Date().toISOString()
    );

    this.audit("create", "rule", fullRule.id, { name: fullRule.name });
    return fullRule;
  }

  /** Gera políticas para todas as ferramentas habilitadas. */
  generatePolicies(): GeneratedPolicy[] {
    const generated: GeneratedPolicy[] = [];

    // Agrupa regras por namespace e direção
    const rulesByNamespace = new Map<string, PolicyRule[]>();
    for (const rule of this.rules.values()) {
      // Determina namespace baseado nos workloads afetados
      const namespace = this.config.defaultNamespace;
      if (!rulesByNamespace.has(namespace)) {
        rulesByNamespace.set(namespace, []);
      }
      rulesByNamespace.get(namespace)!.push(rule);
    }

    for (const [namespace, rules] of rulesByNamespace) {
      for (const toolType of this.config.targets) {
        const toolConfig = this.config.toolConfigs[toolType];
        if (!toolConfig.enabled) continue;

        const policy = this.generatePolicyForTool(namespace, rules, toolType, toolConfig);
        generated.push(policy);
        this.policies.set(policy.id, policy);
      }
    }

    return generated;
  }

  /** Gera política para ferramenta específica. */
  private generatePolicyForTool(
    namespace: string,
    rules: PolicyRule[],
    toolType: NetworkPolicyType,
    toolConfig: ToolConfig
  ): GeneratedPolicy {
    const ingressRules = rules.filter(r => r.direction === "ingress" || r.direction === "both");
    const egressRules = rules.filter(r => r.direction === "egress" || r.direction === "both");

    let spec: any;
    let yaml: string;

    switch (toolType) {
      case "kubernetes_network_policy":
        ({ spec, yaml } = this.generateK8sNetworkPolicy(namespace, ingressRules, egressRules));
        break;
      case "cilium_network_policy":
        ({ spec, yaml } = this.generateCiliumPolicy(namespace, ingressRules, egressRules));
        break;
      case "istio_authorization_policy":
        ({ spec, yaml } = this.generateIstioAuthPolicy(namespace, ingressRules));
        break;
      case "istio_peer_authentication":
        ({ spec, yaml } = this.generateIstioPeerAuth(namespace));
        break;
      case "istio_destination_rule":
        ({ spec, yaml } = this.generateIstioDestRule(namespace));
        break;
      default:
        throw new Error(`Ferramenta não suportada: ${toolType}`);
    }

    const hash = createHash("sha256").update(yaml).digest("hex");
    const policyId = `pol-${randomUUID()}`;

    const policy: GeneratedPolicy = {
      id: policyId,
      name: this.generatePolicyName(namespace, toolType, rules[0]?.direction || "ingress"),
      type: toolType,
      namespace,
      spec,
      yaml,
      hash,
      rules,
      createdAt: new Date().toISOString(),
      version: "1.0",
    };

    // Persiste
    this.db.prepare(`
      INSERT INTO zt_policies (id, name, type, namespace, spec, yaml, hash, rules, created_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      policyId,
      policy.name,
      toolType,
      namespace,
      JSON.stringify(spec),
      yaml,
      hash,
      JSON.stringify(rules.map(r => r.id)),
      policy.createdAt,
      policy.version
    );

    // Salva arquivo
    const outputPath = path.join(toolConfig.outputDir, `${policy.name}.yaml`);
    fs.writeFileSync(outputPath, yaml);

    this.audit("generate", "policy", policyId, { tool: toolType, namespace });
    return policy;
  }

  // ============================================================
  // GERADORES ESPECÍFICOS POR FERRAMENTA
  // ============================================================

  /** Kubernetes NetworkPolicy. */
  private generateK8sNetworkPolicy(namespace: string, ingressRules: PolicyRule[], egressRules: PolicyRule[]) {
    const spec: any = {
      podSelector: {},
      policyTypes: [],
      ingress: [],
      egress: [],
    };

    if (ingressRules.length > 0) {
      spec.policyTypes.push("Ingress");
      spec.ingress = ingressRules.map(rule => this.k8sIngressRule(rule));
    }

    if (egressRules.length > 0) {
      spec.policyTypes.push("Egress");
      spec.egress = egressRules.map(rule => this.k8sEgressRule(rule));
    }

    if (this.config.defaultDeny && ingressRules.length === 0 && egressRules.length === 0) {
      spec.policyTypes = ["Ingress", "Egress"];
      spec.ingress = [];
      spec.egress = [];
    }

    const yaml = this.toYAML({
      apiVersion: "networking.k8s.io/v1",
      kind: "NetworkPolicy",
      metadata: {
        name: this.generatePolicyName(namespace, "kubernetes_network_policy", "both"),
        namespace,
        labels: this.config.defaultLabels,
      },
      spec,
    });

    return { spec, yaml };
  }

  private k8sIngressRule(rule: PolicyRule): any {
    const k8sRule: any = {};

    if (rule.from && rule.from.length > 0) {
      k8sRule.from = rule.from.map(peer => this.k8sPeerSelector(peer));
    }

    if (rule.ports.length > 0) {
      k8sRule.ports = rule.ports.map(p => ({
        protocol: p.protocol,
        port: p.port,
      }));
    }

    return k8sRule;
  }

  private k8sEgressRule(rule: PolicyRule): any {
    const k8sRule: any = {};

    if (rule.to && rule.to.length > 0) {
      k8sRule.to = rule.to.map(peer => this.k8sPeerSelector(peer));
    }

    if (rule.ports.length > 0) {
      k8sRule.ports = rule.ports.map(p => ({
        protocol: p.protocol,
        port: p.port,
      }));
    }

    return k8sRule;
  }

  private k8sPeerSelector(peer: PeerSelector): any {
    const selector: any = {};

    if (peer.workloadSelector) {
      selector.podSelector = { matchLabels: peer.workloadSelector };
    }

    if (peer.namespaceSelector) {
      selector.namespaceSelector = { matchLabels: peer.namespaceSelector };
    }

    if (peer.ipBlocks) {
      selector.ipBlock = peer.ipBlocks.map(b => ({
        cidr: b.cidr,
        except: b.except,
      }));
    }

    return selector;
  }

  /** Cilium NetworkPolicy. */
  private generateCiliumPolicy(namespace: string, ingressRules: PolicyRule[], egressRules: PolicyRule[]) {
    const spec: any = {
      endpointSelector: {},
      ingress: [],
      egress: [],
    };

    if (ingressRules.length > 0) {
      spec.ingress = ingressRules.map(rule => this.ciliumIngressRule(rule));
    }

    if (egressRules.length > 0) {
      spec.egress = egressRules.map(rule => this.ciliumEgressRule(rule));
    }

    const yaml = this.toYAML({
      apiVersion: "cilium.io/v2",
      kind: "CiliumNetworkPolicy",
      metadata: {
        name: this.generatePolicyName(namespace, "cilium_network_policy", "both"),
        namespace,
        labels: this.config.defaultLabels,
      },
      spec,
    });

    return { spec, yaml };
  }

  private ciliumIngressRule(rule: PolicyRule): any {
    const ciliumRule: any = {
      fromEndpoints: [],
      fromEntities: [],
      toPorts: [],
    };

    if (rule.from) {
      for (const peer of rule.from) {
        if (peer.workloadSelector) {
          ciliumRule.fromEndpoints.push({ matchLabels: peer.workloadSelector });
        }
        if (peer.namespaceSelector) {
          ciliumRule.fromEndpoints.push({ matchLabels: peer.namespaceSelector });
        }
        if (peer.ipBlocks) {
          for (const block of peer.ipBlocks) {
            ciliumRule.fromEntities.push({
              ipBlock: { cidr: block.cidr, except: block.except },
            });
          }
        }
      }
    }

    if (rule.ports.length > 0) {
      ciliumRule.toPorts = rule.ports.map(p => ({
        ports: [{ port: p.port.toString(), protocol: p.protocol }],
        rules: { http: [{ method: "*", path: "*" }] },
      }));
    }

    return ciliumRule;
  }

  private ciliumEgressRule(rule: PolicyRule): any {
    const ciliumRule: any = {
      toEndpoints: [],
      toEntities: [],
      toPorts: [],
    };

    if (rule.to) {
      for (const peer of rule.to) {
        if (peer.workloadSelector) {
          ciliumRule.toEndpoints.push({ matchLabels: peer.workloadSelector });
        }
        if (peer.namespaceSelector) {
          ciliumRule.toEndpoints.push({ matchLabels: peer.namespaceSelector });
        }
        if (peer.ipBlocks) {
          for (const block of peer.ipBlocks) {
            ciliumRule.toEntities.push({
              ipBlock: { cidr: block.cidr, except: block.except },
            });
          }
        }
      }
    }

    if (rule.ports.length > 0) {
      ciliumRule.toPorts = rule.ports.map(p => ({
        ports: [{ port: p.port.toString(), protocol: p.protocol }],
      }));
    }

    return ciliumRule;
  }

  /** Istio AuthorizationPolicy. */
  private generateIstioAuthPolicy(namespace: string, ingressRules: PolicyRule[]) {
    // Gera uma AuthorizationPolicy por regra de ingress
    const policies: any[] = [];

    for (const rule of ingressRules) {
      const policy: any = {
        action: rule.action === "Allow" ? "ALLOW" : "DENY",
        rules: [],
      };

      if (rule.from && rule.from.length > 0) {
        policy.rules.push({
          from: rule.from.map(peer => this.istioPeerSelector(peer)),
        });
      }

      if (rule.to && rule.to.length > 0) {
        policy.rules[0].to = rule.to.map(peer => this.istioPeerSelector(peer));
      }

      if (rule.ports.length > 0) {
        policy.rules[0].when = rule.ports.map(p => ({
          key: "request.port",
          values: [p.port.toString()],
        }));
      }

      if (rule.conditions && rule.conditions.length > 0) {
        for (const cond of rule.conditions) {
          policy.rules[0].when = policy.rules[0].when || [];
          policy.rules[0].when.push({
            key: cond.key,
            values: cond.values,
          });
        }
      }

      policies.push(policy);
    }

    // Para simplificação, retorna primeira política
    const spec = policies[0] || { action: "ALLOW", rules: [] };

    const yaml = this.toYAML({
      apiVersion: "security.istio.io/v1beta1",
      kind: "AuthorizationPolicy",
      metadata: {
        name: this.generatePolicyName(namespace, "istio_authorization_policy", "ingress"),
        namespace,
        labels: this.config.defaultLabels,
      },
      spec,
    });

    return { spec, yaml };
  }

  private istioPeerSelector(peer: PeerSelector): any {
    const selector: any = {};

    if (peer.workloadSelector) {
      selector.source = { principals: Object.entries(peer.workloadSelector).map(([k, v]) => `cluster.local/ns/default/sa/${v}`) };
    }
    if (peer.namespaceSelector) {
      selector.source = selector.source || {};
      selector.source.namespaces = Object.values(peer.namespaceSelector);
    }
    if (peer.serviceAccounts) {
      selector.source = selector.source || {};
      selector.source.principals = peer.serviceAccounts.map(sa => `cluster.local/ns/default/sa/${sa}`);
    }
    if (peer.ipBlocks) {
      selector.source = selector.source || {};
      selector.source.ipBlocks = peer.ipBlocks.map(b => b.cidr);
    }

    return selector;
  }

  /** Istio PeerAuthentication. */
  private generateIstioPeerAuth(namespace: string) {
    const spec = {
      mtls: this.config.globalMTLS ? { mode: "STRICT" } : { mode: "PERMISSIVE" },
      portLevelMtls: {},
    };

    const yaml = this.toYAML({
      apiVersion: "security.istio.io/v1beta1",
      kind: "PeerAuthentication",
      metadata: {
        name: "default",
        namespace,
        labels: this.config.defaultLabels,
      },
      spec,
    });

    return { spec, yaml };
  }

  /** Istio DestinationRule. */
  private generateIstioDestRule(namespace: string) {
    const spec = {
      host: "*.local",
      trafficPolicy: {
        connectionPool: {
          tcp: { maxConnections: 10000 },
          http: { h2UpgradePolicy: "UPGRADE", http1MaxPendingRequests: 1000, http2MaxRequests: 1000 },
        },
        loadBalancer: { simple: "LEAST_REQUEST" },
        tls: { mode: "ISTIO_MUTUAL" },
        circuitBreaker: {
          consecutive5xx: 5,
          interval: "30s",
          baseEjectionTime: "30s",
          maxEjectionPercent: 50,
        },
      },
    };

    const yaml = this.toYAML({
      apiVersion: "networking.istio.io/v1beta1",
      kind: "DestinationRule",
      metadata: {
        name: "default",
        namespace,
        labels: this.config.defaultLabels,
      },
      spec,
    });

    return { spec, yaml };
  }

  // ============================================================
  // UTILITÁRIOS
  // ============================================================

  private generatePolicyName(namespace: string, toolType: NetworkPolicyType, direction: TrafficDirection): string {
    const parts = [this.config.namingConvention.prefix];
    
    if (this.config.namingConvention.includeNamespace) {
      parts.push(namespace);
    }
    
    parts.push(toolType.replace(/_/g, "-"));
    
    if (this.config.namingConvention.includeDirection) {
      parts.push(direction);
    }

    let name = parts.join(this.config.namingConvention.separator);
    
    if (name.length > this.config.namingConvention.maxLength) {
      name = name.slice(0, this.config.namingConvention.maxLength);
    }

    return name;
  }

  private toYAML(obj: any): string {
    return this.yamlStringify(obj, 0);
  }

  private yamlStringify(obj: any, indent: number): string {
    const spaces = "  ".repeat(indent);
    if (obj === null) return "null";
    if (typeof obj === "string") {
      if (obj.includes("\n") || obj.includes(":") || obj.includes("#")) {
        return "|\n" + obj.split("\n").map(l => spaces + "  " + l).join("\n");
      }
      return obj;
    }
    if (typeof obj === "number" || typeof obj === "boolean") return String(obj);
    if (Array.isArray(obj)) {
      if (obj.length === 0) return "[]";
      return obj.map(item => `${spaces}- ${this.yamlStringify(item, indent + 1).trim()}`).join("\n");
    }
    
    const entries = Object.entries(obj);
    if (entries.length === 0) return "{}";
    
    return entries.map(([key, value]) => {
      const val = this.yamlStringify(value, indent + 1);
      return `${spaces}${key}: ${val}`;
    }).join("\n");
  }

  /** Salva todas as políticas em arquivos. */
  saveAllPolicies(): void {
    for (const [, toolConfig] of Object.entries(this.config.toolConfigs)) {
      if (toolConfig.enabled) {
        fs.mkdirSync(toolConfig.outputDir, { recursive: true });
      }
    }

    for (const policy of this.policies.values()) {
      const toolConfig = this.config.toolConfigs[policy.type];
      if (toolConfig.enabled) {
        const outputPath = path.join(toolConfig.outputDir, `${policy.name}.yaml`);
        fs.writeFileSync(outputPath, policy.yaml);
      }
    }

    console.log(`[ZeroTrust] ${this.policies.size} políticas salvas`);
  }

  /** Aplica políticas (simulação). */
  async applyPolicies(): Promise<{ applied: number; errors: string[] }> {
    let applied = 0;
    const errors: string[] = [];

    for (const policy of this.policies.values()) {
      try {
        // Em produção: kubectl apply -f policy.yaml
        console.log(`[ZeroTrust] Aplicando: ${policy.name}`);
        applied++;
      } catch (error) {
        errors.push(`${policy.name}: ${error}`);
      }
    }

    this.audit("apply", "policies", "batch", { applied, errors: errors.length });
    return { applied, errors };
  }

  /** Valida políticas (dry-run). */
  validatePolicies(): { valid: number; invalid: number; errors: string[] } {
    let valid = 0;
    let invalid = 0;
    const errors: string[] = [];

    for (const policy of this.policies.values()) {
      try {
        // Valida YAML
        this.toYAML(JSON.parse(policy.yaml));
        valid++;
      } catch (error) {
        invalid++;
        errors.push(`${policy.name}: ${error}`);
      }
    }

    return { valid, invalid, errors };
  }

  /** Gera relatório de conformidade. */
  generateComplianceReport(): string {
    const lines: string[] = [];
    lines.push("# Zero-Trust Network Policies Compliance Report");
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push("");

    lines.push("## Summary");
    lines.push(`- Total Policies: ${this.policies.size}`);
    lines.push(`- Total Rules: ${this.rules.size}`);
    lines.push(`- Registered Workloads: ${this.workloads.size}`);
    lines.push(`- Default Deny: ${this.config.defaultDeny}`);
    lines.push(`- Global mTLS: ${this.config.globalMTLS}`);
    lines.push("");

    lines.push("## Policies by Type");
    const byType = new Map<string, number>();
    for (const policy of this.policies.values()) {
      byType.set(policy.type, (byType.get(policy.type) || 0) + 1);
    }
    for (const [type, count] of byType) {
      lines.push(`- ${type}: ${count}`);
    }
    lines.push("");

    lines.push("## Rules by Action");
    const byAction = new Map<string, number>();
    for (const rule of this.rules.values()) {
      byAction.set(rule.action, (byAction.get(rule.action) || 0) + 1);
    }
    for (const [action, count] of byAction) {
      lines.push(`- ${action}: ${count}`);
    }
    lines.push("");

    lines.push("## Workloads");
    for (const [, wl] of this.workloads) {
      lines.push(`- ${wl.namespace}/${wl.name} (${wl.type}) - mTLS: ${wl.mtls}`);
    }

    return lines.join("\n");
  }

  private audit(action: string, resourceType: string, resourceId: string, changes?: any): void {
    this.db.prepare(`
      INSERT INTO zt_audit (id, action, resource_type, resource_id, changes, performed_by, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      `audit-${randomUUID()}`,
      action,
      resourceType,
      resourceId,
      changes ? JSON.stringify(changes) : null,
      "zero-trust-manager",
      new Date().toISOString()
    );
  }

  /** Obtém workloads registrados. */
  listWorkloads(): WorkloadIdentity[] {
    return Array.from(this.workloads.values());
  }

  /** Obtém regras criadas. */
  listRules(): PolicyRule[] {
    return Array.from(this.rules.values());
  }

  /** Obtém políticas geradas. */
  listPolicies(): GeneratedPolicy[] {
    return Array.from(this.policies.values());
  }
}

/** Cria gerenciador zero-trust. */
export function createZeroTrustManager(config: ZeroTrustConfig, db: DatabaseSync): ZeroTrustManager {
  return new ZeroTrustManager(config, db);
}

/** Configuração padrão. */
export function createDefaultZeroTrustConfig(namespace: string): ZeroTrustConfig {
  return {
    defaultNamespace: namespace,
    defaultDeny: true,
    globalMTLS: true,
    targets: ["kubernetes_network_policy", "cilium_network_policy", "istio_authorization_policy", "istio_peer_authentication"],
    defaultLabels: { managedBy: "lucky-rsi" },
    toolConfigs: {
      kubernetes_network_policy: { enabled: true, apiVersion: "networking.k8s.io/v1", kind: "NetworkPolicy", outputDir: "./policies/k8s" },
      cilium_network_policy: { enabled: true, apiVersion: "cilium.io/v2", kind: "CiliumNetworkPolicy", outputDir: "./policies/cilium" },
      istio_authorization_policy: { enabled: true, apiVersion: "security.istio.io/v1beta1", kind: "AuthorizationPolicy", outputDir: "./policies/istio" },
      istio_peer_authentication: { enabled: true, apiVersion: "security.istio.io/v1beta1", kind: "PeerAuthentication", outputDir: "./policies/istio" },
      istio_destination_rule: { enabled: true, apiVersion: "networking.istio.io/v1beta1", kind: "DestinationRule", outputDir: "./policies/istio" },
      calico_network_policy: { enabled: false, apiVersion: "projectcalico.org/v3", kind: "NetworkPolicy", outputDir: "./policies/calico" },
      kuma_mesh_traffic_permission: { enabled: false, apiVersion: "kuma.io/v1alpha1", kind: "MeshTrafficPermission", outputDir: "./policies/kuma" },
      custom: { enabled: false, apiVersion: "", kind: "", outputDir: "./policies/custom" },
    },
    namingConvention: {
      prefix: "zt",
      separator: "-",
      includeNamespace: true,
      includeDirection: true,
      maxLength: 63,
    },
  };
}

/** Regras comuns pré-definidas. */
export const COMMON_ZT_RULES = {
  // Permite tráfego entre componentes RSI
  rsiInternal: (namespace: string): PolicyRule => ({
    id: `rule-${randomUUID()}`,
    name: "rsi-internal",
    description: "Permite comunicação entre componentes RSI",
    direction: "both",
    action: "Allow",
    from: [{ type: "workload", workloadSelector: { app: "lucky-rsi" } }],
    to: [{ type: "workload", workloadSelector: { app: "lucky-rsi" } }],
    ports: [
      { port: 8080, protocol: "TCP", name: "http" },
      { port: 9090, protocol: "TCP", name: "metrics" },
      { port: 8081, protocol: "TCP", name: "grpc" },
    ],
    protocols: ["TCP"],
    logging: true,
    priority: 100,
  }),

  // Permite acesso a banco de dados
  databaseAccess: (namespace: string, dbNamespace: string): PolicyRule => ({
    id: `rule-${randomUUID()}`,
    name: "database-access",
    description: "Permite acesso ao banco de dados",
    direction: "egress",
    action: "Allow",
    from: [{ type: "workload", workloadSelector: { app: "lucky-rsi" } }],
    to: [{ type: "workload", workloadSelector: { app: "postgres" }, namespaceSelector: { name: dbNamespace } }],
    ports: [
      { port: 5432, protocol: "TCP", name: "postgres" },
    ],
    protocols: ["TCP"],
    logging: true,
    priority: 200,
  }),

  // Permite acesso a APIs externas (restrito)
  externalAPI: (namespace: string, allowedFQDNs: string[]): PolicyRule => ({
    id: `rule-${randomUUID()}`,
    name: "external-api",
    description: "Permite acesso a APIs externas permitidas",
    direction: "egress",
    action: "Allow",
    from: [{ type: "workload", workloadSelector: { app: "lucky-rsi" } }],
    to: [{ type: "fqdn", fqdns: allowedFQDNs }],
    ports: [
      { port: 443, protocol: "TCP", name: "https" },
    ],
    protocols: ["TCP"],
    logging: true,
    priority: 300,
  }),

  // Bloqueia tudo por padrão (deny-all)
  denyAll: (namespace: string): PolicyRule => ({
    id: `rule-${randomUUID()}`,
    name: "deny-all",
    description: "Bloqueia todo tráfego não explicitamente permitido",
    direction: "both",
    action: "Deny",
    from: [{ type: "workload", workloadSelector: {} }],
    to: [{ type: "workload", workloadSelector: {} }],
    ports: [],
    protocols: ["TCP", "UDP"],
    logging: true,
    priority: 1000,
  }),

  // Permite métricas Prometheus
  prometheusMetrics: (namespace: string, promNamespace: string): PolicyRule => ({
    id: `rule-${randomUUID()}`,
    name: "prometheus-metrics",
    description: "Permite scrape de métricas pelo Prometheus",
    direction: "ingress",
    action: "Allow",
    from: [{ type: "workload", workloadSelector: { app: "prometheus" }, namespaceSelector: { name: promNamespace } }],
    to: [{ type: "workload", workloadSelector: { app: "lucky-rsi" } }],
    ports: [
      { port: 9090, protocol: "TCP", name: "metrics" },
    ],
    protocols: ["TCP"],
    logging: false,
    priority: 50,
  }),

  // Permite health checks
  healthChecks: (namespace: string): PolicyRule => ({
    id: `rule-${randomUUID()}`,
    name: "health-checks",
    description: "Permite health checks do Kubernetes",
    direction: "ingress",
    action: "Allow",
    from: [{ type: "namespace", namespaceSelector: { name: "kube-system" } }],
    to: [{ type: "workload", workloadSelector: { app: "lucky-rsi" } }],
    ports: [
      { port: 8080, protocol: "TCP", name: "http" },
    ],
    protocols: ["TCP"],
    logging: false,
    priority: 10,
  }),
};