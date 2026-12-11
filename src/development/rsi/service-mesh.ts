/** Integração Service Mesh (P9.1).
 * Suporte a Istio, Linkerd, Consul Connect para observabilidade e segurança de tráfego RSI. */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

/** Tipos de service mesh suportados. */
export type ServiceMeshType = "istio" | "linkerd" | "consul" | "none";

/** Configuração do service mesh. */
export interface ServiceMeshConfig {
  /** Tipo de service mesh. */
  type: ServiceMeshType;
  /** Namespace do mesh. */
  namespace: string;
  /** Habilita mTLS. */
  mtls: boolean;
  /** Configuração de telemetria. */
  telemetry: {
    enabled: boolean;
    samplingRate: number;
    customMetrics: string[];
  };
  /** Políticas de autorização. */
  authorizationPolicies: AuthorizationPolicy[];
  /** Regras de roteamento. */
  routingRules: RoutingRule[];
  /** Configuração de resilience. */
  resilience: {
    circuitBreaker: CircuitBreakerConfig;
    retry: RetryConfig;
    timeout: TimeoutConfig;
    faultInjection?: FaultInjectionConfig;
  };
}

/** Política de autorização. */
export interface AuthorizationPolicy {
  name: string;
  namespace: string;
  action: "ALLOW" | "DENY";
  rules: AuthorizationRule[];
  selector: WorkloadSelector;
}

/** Regra de autorização. */
export interface AuthorizationRule {
  from?: Principal[];
  to?: Operation[];
  when?: Condition[];
}

/** Principal (identidade). */
export interface Principal {
  type: "service_account" | "namespace" | "ip" | "jwt";
  value: string;
}

/** Operação. */
export interface Operation {
  methods?: string[];
  paths?: string[];
  ports?: number[];
}

/** Condição. */
export interface Condition {
  key: string;
  values: string[];
  operator: "equals" | "not_equals" | "in" | "not_in";
}

/** Seletor de workload. */
export interface WorkloadSelector {
  matchLabels: Record<string, string>;
}

/** Regra de roteamento. */
export interface RoutingRule {
  name: string;
  namespace: string;
  host: string;
  http?: HTTPRoute[];
  tls?: TLSRoute[];
}

/** Rota HTTP. */
export interface HTTPRoute {
  match?: HTTPMatch[];
  route: RouteDestination[];
  retries?: RetryConfig;
  timeout?: string;
  fault?: FaultInjectionConfig;
  mirror?: MirrorConfig;
  headers?: HeaderManipulation;
}

/** Match HTTP. */
export interface HTTPMatch {
  uri?: StringMatch;
  method?: string;
  headers?: HeaderMatch[];
  queryParams?: QueryParamMatch[];
}

/** Match de string. */
export interface StringMatch {
  exact?: string;
  prefix?: string;
  regex?: string;
}

/** Match de header. */
export interface HeaderMatch {
  name: string;
  match: StringMatch;
}

/** Match de query param. */
export interface QueryParamMatch {
  name: string;
  match: StringMatch;
}

/** Destino da rota. */
export interface RouteDestination {
  destination: Destination;
  weight: number;
  headers?: HeaderManipulation;
}

/** Destino. */
export interface Destination {
  host: string;
  port?: number;
  subset?: string;
}

/** Manipulação de headers. */
export interface HeaderManipulation {
  request?: { add?: Record<string, string>; remove?: string[] };
  response?: { add?: Record<string, string>; remove?: string[] };
}

/** Configuração de mirror. */
export interface MirrorConfig {
  destination: Destination;
  percentage: number;
}

/** Rota TLS. */
export interface TLSRoute {
  match?: TLSMatch[];
  route: TLSDestination[];
}

/** Match TLS. */
export interface TLSMatch {
  sniHosts?: string[];
}

/** Destino TLS. */
export interface TLSDestination {
  destination: Destination;
  weight: number;
}

/** Configuração de circuit breaker. */
export interface CircuitBreakerConfig {
  enabled: boolean;
  consecutive5xx?: number;
  interval?: string;
  baseEjectionTime?: string;
  maxEjectionPercent?: number;
  minHealthPercent?: number;
}

/** Configuração de retry. */
export interface RetryConfig {
  enabled: boolean;
  attempts?: number;
  perTryTimeout?: string;
  retryOn?: string[];
  retryRemoteLocalities?: boolean;
}

/** Configuração de timeout. */
export interface TimeoutConfig {
  enabled: boolean;
  default?: string;
  perRoute?: Record<string, string>;
}

/** Configuração de fault injection. */
export interface FaultInjectionConfig {
  delay?: {
    percentage: number;
    fixedDelay: string;
  };
  abort?: {
    percentage: number;
    httpStatus: number;
  };
}

/** Gerenciador de service mesh. */
export class ServiceMeshManager {
  private config: ServiceMeshConfig;
  private db: DatabaseSync;
  private manifests: Map<string, string> = new Map();

  constructor(config: ServiceMeshConfig, db: DatabaseSync) {
    this.config = config;
    this.db = db;
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS service_mesh_config (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        config TEXT NOT NULL,
        applied_at TEXT,
        status TEXT NOT NULL
      );
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mesh_policies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        namespace TEXT NOT NULL,
        spec TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  /** Gera manifests para o tipo de mesh configurado. */
  generateManifests(): Record<string, string> {
    const manifests: Record<string, string> = {};

    switch (this.config.type) {
      case "istio":
        manifests["istio-peer-authentication.yaml"] = this.generateIstioPeerAuthentication();
        manifests["istio-authorization-policies.yaml"] = this.generateIstioAuthorizationPolicies();
        manifests["istio-virtual-services.yaml"] = this.generateIstioVirtualServices();
        manifests["istio-destination-rules.yaml"] = this.generateIstioDestinationRules();
        manifests["istio-envoy-filter.yaml"] = this.generateIstioEnvoyFilter();
        break;
      case "linkerd":
        manifests["linkerd-service-profile.yaml"] = this.generateLinkerdServiceProfile();
        manifests["linkerd-server-authorization.yaml"] = this.generateLinkerdServerAuthorization();
        manifests["linkerd-retry-budget.yaml"] = this.generateLinkerdRetryBudget();
        break;
      case "consul":
        manifests["consul-intentions.yaml"] = this.generateConsulIntentions();
        manifests["consul-service-defaults.yaml"] = this.generateConsulServiceDefaults();
        manifests["consul-proxy-defaults.yaml"] = this.generateConsulProxyDefaults();
        break;
    }

    this.manifests = new Map(Object.entries(manifests));
    return manifests;
  }

  /** Salva manifests em arquivos. */
  saveManifests(outputDir: string): void {
    fs.mkdirSync(outputDir, { recursive: true });
    for (const [filename, content] of this.manifests) {
      fs.writeFileSync(path.join(outputDir, filename), content);
    }
    console.log(`[ServiceMesh] ${this.manifests.size} manifests salvos em ${outputDir}`);
  }

  /** Aplica configuração no cluster (simulação). */
  async apply(): Promise<{ success: boolean; applied: string[]; errors: string[] }> {
    const manifests = this.generateManifests();
    const applied: string[] = [];
    const errors: string[] = [];

    for (const [name, content] of Object.entries(manifests)) {
      try {
        // Em produção, aplicaria via kubectl/helm
        console.log(`[ServiceMesh] Aplicando: ${name}`);
        applied.push(name);
      } catch (error) {
        errors.push(`${name}: ${error}`);
      }
    }

    // Persiste estado
    this.db.prepare(`
      INSERT OR REPLACE INTO service_mesh_config (id, type, config, applied_at, status)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      "current",
      this.config.type,
      JSON.stringify(this.config),
      new Date().toISOString(),
      errors.length === 0 ? "applied" : "partial"
    );

    return { success: errors.length === 0, applied, errors };
  }

  // ============================================================
  // ISTIO MANIFESTS
  // ============================================================

  private generateIstioPeerAuthentication(): string {
    return `
apiVersion: security.istio.io/v1beta1
kind: PeerAuthentication
metadata:
  name: default
  namespace: ${this.config.namespace}
spec:
  mtls:
    mode: ${this.config.mtls ? "STRICT" : "PERMISSIVE"}
`;
  }

  private generateIstioAuthorizationPolicies(): string {
    return this.config.authorizationPolicies.map(policy => `
apiVersion: security.istio.io/v1beta1
kind: AuthorizationPolicy
metadata:
  name: ${policy.name}
  namespace: ${policy.namespace}
spec:
  action: ${policy.action}
  selector:
    matchLabels:
${Object.entries(policy.selector.matchLabels).map(([k, v]) => `      ${k}: ${v}`).join("\n")}
  rules:
${policy.rules.map(rule => this.formatAuthRule(rule)).join("\n")}
`).join("\n---\n");
  }

  private formatAuthRule(rule: AuthorizationRule): string {
    const parts: string[] = [];
    
    if (rule.from) {
      parts.push("  - from:");
      for (const principal of rule.from) {
        parts.push(`    - source:`);
        parts.push(`        principals: ["${principal.value}"]`);
      }
    }
    
    if (rule.to) {
      parts.push("    to:");
      for (const op of rule.to) {
        const opParts: string[] = [];
        if (op.methods) opParts.push(`methods: [${op.methods.map(m => `"${m}"`).join(", ")}]`);
        if (op.paths) opParts.push(`paths: [${op.paths.map(p => `"${p}"`).join(", ")}]`);
        if (op.ports) opParts.push(`ports: [${op.ports.join(", ")}]`);
        parts.push(`      - ${opParts.join(", ")}`);
      }
    }
    
    if (rule.when) {
      parts.push("    when:");
      for (const cond of rule.when) {
        parts.push(`      - key: ${cond.key}`);
        parts.push(`        operator: ${cond.operator}`);
        parts.push(`        values: [${cond.values.map(v => `"${v}"`).join(", ")}]`);
      }
    }
    
    return parts.join("\n");
  }

  private generateIstioVirtualServices(): string {
    return this.config.routingRules.map(rule => `
apiVersion: networking.istio.io/v1beta1
kind: VirtualService
metadata:
  name: ${rule.name}
  namespace: ${rule.namespace}
spec:
  hosts:
    - ${rule.host}
  http:
${rule.http?.map(http => this.formatHTTPRoute(http)).join("\n") || ""}
`).join("\n---\n");
  }

  private formatHTTPRoute(http: HTTPRoute): string {
    const parts = ["    -"];
    
    if (http.match) {
      parts.push("      match:");
      for (const match of http.match) {
        const matchParts: string[] = [];
        if (match.uri) matchParts.push(`uri: ${this.formatStringMatch(match.uri)}`);
        if (match.method) matchParts.push(`method: ${match.method}`);
        if (match.headers) {
          matchParts.push("headers:");
          for (const h of match.headers) {
            matchParts.push(`  ${h.name}: ${this.formatStringMatch(h.match)}`);
          }
        }
        if (match.queryParams) {
          matchParts.push("queryParams:");
          for (const q of match.queryParams) {
            matchParts.push(`  ${q.name}: ${this.formatStringMatch(q.match)}`);
          }
        }
        parts.push(matchParts.map(p => `        - ${p}`).join("\n"));
      }
    }
    
    parts.push("      route:");
    for (const route of http.route) {
      parts.push(`        - destination:`);
      parts.push(`            host: ${route.destination.host}`);
      if (route.destination.port) parts.push(`            port: { number: ${route.destination.port} }`);
      if (route.destination.subset) parts.push(`            subset: ${route.destination.subset}`);
      parts.push(`          weight: ${route.weight}`);
    }
    
    if (http.retries) {
      parts.push(`      retries:`);
      parts.push(`        attempts: ${http.retries.attempts || 3}`);
      parts.push(`        perTryTimeout: ${http.retries.perTryTimeout || "2s"}`);
      parts.push(`        retryOn: ${http.retries.retryOn || "connect-failure,refused-stream,unavailable,cancelled,retriable-status-codes"}`);
    }
    
    if (http.timeout) {
      parts.push(`      timeout: ${http.timeout}`);
    }
    
    if (http.fault) {
      parts.push(`      fault:`);
      if (http.fault.delay) {
        parts.push(`        delay:`);
        parts.push(`          percentage: ${http.fault.delay.percentage}`);
        parts.push(`          fixedDelay: ${http.fault.delay.fixedDelay}`);
      }
      if (http.fault.abort) {
        parts.push(`        abort:`);
        parts.push(`          percentage: ${http.fault.abort.percentage}`);
        parts.push(`          httpStatus: ${http.fault.abort.httpStatus}`);
      }
    }
    
    if (http.mirror) {
      parts.push(`      mirror:`);
      parts.push(`        destination:`);
      parts.push(`          host: ${http.mirror.destination.host}`);
      parts.push(`        percentage: ${http.mirror.percentage}`);
    }
    
    if (http.headers) {
      parts.push(`      headers:`);
      if (http.headers.request) {
        parts.push(`        request:`);
        if (http.headers.request.add) {
          parts.push(`          add:`);
          for (const [k, v] of Object.entries(http.headers.request.add)) {
            parts.push(`            ${k}: ${v}`);
          }
        }
        if (http.headers.request.remove) {
          parts.push(`          remove: [${http.headers.request.remove.map(h => `"${h}"`).join(", ")}]`);
        }
      }
      if (http.headers.response) {
        parts.push(`        response:`);
        if (http.headers.response.add) {
          parts.push(`          add:`);
          for (const [k, v] of Object.entries(http.headers.response.add)) {
            parts.push(`            ${k}: ${v}`);
          }
        }
        if (http.headers.response.remove) {
          parts.push(`          remove: [${http.headers.response.remove.map(h => `"${h}"`).join(", ")}]`);
        }
      }
    }
    
    return parts.join("\n");
  }

  private formatStringMatch(match: StringMatch): string {
    if (match.exact) return `exact: "${match.exact}"`;
    if (match.prefix) return `prefix: "${match.prefix}"`;
    if (match.regex) return `regex: "${match.regex}"`;
    return "";
  }

  private generateIstioDestinationRules(): string {
    const drs = new Map<string, any>();
    
    for (const rule of this.config.routingRules) {
      if (rule.http) {
        for (const http of rule.http) {
          for (const route of http.route) {
            const key = route.destination.host;
            if (!drs.has(key)) {
              drs.set(key, {
                host: route.destination.host,
                trafficPolicy: {
                  connectionPool: { tcp: { maxConnections: 1000 }, http: { h2UpgradePolicy: "UPGRADE", http1MaxPendingRequests: 1000, http2MaxRequests: 1000 } },
                  loadBalancer: { simple: "LEAST_REQUEST" },
                  tls: this.config.mtls ? { mode: "ISTIO_MUTUAL" } : undefined,
                },
              });
            }
          }
        }
      }
    }

    return Array.from(drs.values()).map(dr => `
apiVersion: networking.istio.io/v1beta1
kind: DestinationRule
metadata:
  name: ${dr.host.replace(/\./g, "-")}
  namespace: ${this.config.namespace}
spec:
  host: ${dr.host}
  trafficPolicy:
${this.yamlStringify(dr.trafficPolicy, 4)}
`).join("\n---\n");
  }

  private generateIstioEnvoyFilter(): string {
    // EnvoyFilter para métricas customizadas e logging
    return `
apiVersion: networking.istio.io/v1beta1
kind: EnvoyFilter
metadata:
  name: rsi-custom-metrics
  namespace: ${this.config.namespace}
spec:
  workloadSelector:
    labels:
      app: lucky-rsi
  configPatches:
    - applyTo: HTTP_FILTER
      match:
        context: SIDECAR_INBOUND
        listener:
          filterChain:
            filter:
              name: envoy.filters.network.http_connection_manager
      patch:
        operation: INSERT_BEFORE
        value:
          name: envoy.filters.http.lua
          typed_config:
            "@type": type.googleapis.com/udpa.type.v1.TypedStruct
            type_url: type.googleapis.com/envoy.extensions.filters.http.lua.v3.Lua
            value:
              inline_code: |
                function envoy_on_request(request_handle)
                  request_handle:headers():add("x-rsi-cycle-id", "auto")
                end
                function envoy_on_response(response_handle)
                  response_handle:headers():add("x-rsi-mesh", "istio")
                end
`;
  }

  // ============================================================
  // LINKERD MANIFESTS
  // ============================================================

  private generateLinkerdServiceProfile(): string {
    return `
apiVersion: linkerd.io/v1alpha2
kind: ServiceProfile
metadata:
  name: lucky-rsi.${this.config.namespace}.svc.cluster.local
  namespace: ${this.config.namespace}
spec:
  routes:
    - name: "RSI Cycles"
      condition:
        method: "POST"
        pathRegex: "/api/v1/cycles"
      isRetryable: true
      timeout: "30s"
      responseClasses:
        - condition: "status.code == 200"
          isFailure: false
        - condition: "status.code >= 500"
          isFailure: true
    - name: "Dashboard"
      condition:
        method: "GET"
        pathRegex: "/dashboard/.*"
      timeout: "10s"
      isRetryable: false
`;
  }

  private generateLinkerdServerAuthorization(): string {
    return `
apiVersion: policy.linkerd.io/v1beta1
kind: ServerAuthorization
metadata:
  name: lucky-rsi-authz
  namespace: ${this.config.namespace}
spec:
  server:
    name: lucky-rsi
  client:
    meshTLS:
      identities:
        - "lucky-rsi-client.${this.config.namespace}.serviceaccount.identity.linkerd.cluster.local"
`;
  }

  private generateLinkerdRetryBudget(): string {
    return `
apiVersion: policy.linkerd.io/v1alpha1
kind: RetryBudget
metadata:
  name: lucky-rsi-retry-budget
  namespace: ${this.config.namespace}
spec:
  minRetriesPerSecond: 10
  retryRatio: 0.1
  ttl: "10s"
`;
  }

  // ============================================================
  // CONSUL MANIFESTS
  // ============================================================

  private generateConsulIntentions(): string {
    return this.config.authorizationPolicies.map(policy => `
apiVersion: consul.hashicorp.com/v1alpha1
kind: ServiceIntentions
metadata:
  name: ${policy.name}
  namespace: ${policy.namespace}
spec:
  destination:
    name: ${policy.selector.matchLabels.app || "lucky-rsi"}
  sources:
    - name: "*"
      action: ${policy.action === "ALLOW" ? "allow" : "deny"}
      permissions:
        - "http"
`).join("\n---\n");
  }

  private generateConsulServiceDefaults(): string {
    return `
apiVersion: consul.hashicorp.com/v1alpha1
kind: ServiceDefaults
metadata:
  name: lucky-rsi
  namespace: ${this.config.namespace}
spec:
  protocol: "http"
  proxy:
    defaults:
      - envoy
      - gateway
`;
  }

  private generateConsulProxyDefaults(): string {
    return `
apiVersion: consul.hashicorp.com/v1alpha1
kind: ProxyDefaults
metadata:
  name: global
  namespace: ${this.config.namespace}
spec:
  meshGateway:
    mode: "local"
  envoyPrometheusMetricsAddr: "0.0.0.0:9102"
`;
  }

  private yamlStringify(obj: any, indent = 0): string {
    const spaces = "  ".repeat(indent);
    if (obj === null) return "null";
    if (typeof obj === "string") return obj;
    if (typeof obj === "number" || typeof obj === "boolean") return String(obj);
    if (Array.isArray(obj)) return obj.map(item => `${spaces}- ${this.yamlStringify(item, 0).trim()}`).join("\n");
    
    return Object.entries(obj).map(([key, value]) => {
      const val = this.yamlStringify(value, indent + 1);
      return `${spaces}${key}: ${val}`;
    }).join("\n");
  }
}

/** Configuração padrão para Istio. */
export function createIstioConfig(namespace: string): ServiceMeshConfig {
  return {
    type: "istio",
    namespace,
    mtls: true,
    telemetry: {
      enabled: true,
      samplingRate: 100,
      customMetrics: ["rsi_cycle_duration", "rsi_test_pass_rate", "rsi_anomaly_count"],
    },
    authorizationPolicies: [
      {
        name: "rsi-allow-internal",
        namespace,
        action: "ALLOW",
        selector: { matchLabels: { app: "lucky-rsi" } },
        rules: [
          {
            from: [{ type: "service_account", value: "lucky-rsi-client" }],
            to: [{ methods: ["GET", "POST"], paths: ["/api/*", "/events", "/metrics"] }],
          },
        ],
      },
      {
        name: "rsi-deny-external",
        namespace,
        action: "DENY",
        selector: { matchLabels: { app: "lucky-rsi" } },
        rules: [
          {
            from: [{ type: "namespace", value: "external" }],
          },
        ],
      },
    ],
    routingRules: [
      {
        name: "rsi-cycles",
        namespace,
        host: "lucky-rsi",
        http: [
          {
            match: [{ uri: { prefix: "/api/v1/cycles" } }],
            route: [{ destination: { host: "lucky-rsi" }, weight: 100 }],
            retries: { enabled: true, attempts: 3, perTryTimeout: "2s" },
            timeout: "30s",
          },
          {
            match: [{ uri: { prefix: "/events" } }],
            route: [{ destination: { host: "lucky-rsi" }, weight: 100 }],
          },
        ],
      },
    ],
    resilience: {
      circuitBreaker: { enabled: true, consecutive5xx: 5, interval: "30s", baseEjectionTime: "30s", maxEjectionPercent: 50 },
      retry: { enabled: true, attempts: 3, perTryTimeout: "2s", retryOn: ["connect-failure", "refused-stream", "unavailable", "cancelled", "retriable-status-codes"] },
      timeout: { enabled: true, default: "30s" },
    },
  };
}

/** Configuração padrão para Linkerd. */
export function createLinkerdConfig(namespace: string): ServiceMeshConfig {
  return {
    type: "linkerd",
    namespace,
    mtls: true,
    telemetry: { enabled: true, samplingRate: 100, customMetrics: [] },
    authorizationPolicies: [],
    routingRules: [],
    resilience: {
      circuitBreaker: { enabled: false },
      retry: { enabled: true, attempts: 3 },
      timeout: { enabled: true, default: "30s" },
    },
  };
}

/** Cria gerenciador de service mesh. */
export function createServiceMeshManager(config: ServiceMeshConfig, db: DatabaseSync): ServiceMeshManager {
  return new ServiceMeshManager(config, db);
}