/** Integração Kubernetes (P8.1).
 * Operator, CRDs, e recursos para executar RSI em cluster K8s. */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

/** Configuração do operator Kubernetes. */
export interface KubernetesOperatorConfig {
  /** Namespace para recursos RSI. */
  namespace: string;
  /** Image do container Lucky. */
  image: string;
  /** ServiceAccount para o operator. */
  serviceAccount: string;
  /** ConfigMap com configuração base. */
  configMapName: string;
  /** Secret com chaves sensíveis. */
  secretName: string;
  /** Recursos padrão para pods. */
  defaultResources: {
    requests: { cpu: string; memory: string };
    limits: { cpu: string; memory: string };
  };
  /** Armazenamento persistente. */
  storage: {
    size: string;
    storageClass?: string;
  };
  /** Habilita métricas Prometheus. */
  enableMetrics: boolean;
  /** Intervalo de reconciliação (segundos). */
  reconciliationInterval: number;
}

/** Custom Resource Definition para RSI Cycle. */
export const RSICycleCRD = `
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: rsicycles.rsi.lucky.dev
spec:
  group: rsi.lucky.dev
  versions:
    - name: v1alpha1
      served: true
      storage: true
      schema:
        openAPIV3Schema:
          type: object
          properties:
            spec:
              type: object
              properties:
                objective:
                  type: string
                projectRoot:
                  type: string
                maxAttempts:
                  type: integer
                  minimum: 1
                  maximum: 10
                timeoutSeconds:
                  type: integer
                  minimum: 60
                  maximum: 3600
                autoApprove:
                  type: boolean
                schedule:
                  type: string
                  pattern: '^(@(annually|yearly|monthly|weekly|daily|hourly)|(((\\d+,)?\\d*|(\\*|\\d+|\\d+-\\d+|\\*/\\d+)\\s?){5,6}))$'
            status:
              type: object
              properties:
                phase:
                  type: string
                  enum: [Pending, Running, Introspection, Diagnosis, Planning, BaselineCapture, SandboxCreation, Implementation, StaticAnalysis, Testing, IndependentEvaluation, QualityGate, HumanReview, Approval, Staging, HumanPublicationAuthorization, Publication, PostPublicationValidation, MemoryUpdate, Completed, Failed, Cancelled, RolledBack]
                cycleId:
                  type: string
                currentAttempt:
                  type: integer
                startTime:
                  type: string
                  format: date-time
                completionTime:
                  type: string
                  format: date-time
                proposal:
                  type: object
                evaluation:
                  type: object
                humanApprovals:
                  type: object
                conditions:
                  type: array
                  items:
                    type: object
                    properties:
                      type:
                        type: string
                      status:
                        type: string
                        enum: [True, False, Unknown]
                      reason:
                        type: string
                      message:
                        type: string
                      lastTransitionTime:
                        type: string
                        format: date-time
  scope: Namespaced
  names:
    plural: rsicycles
    singular: rsicycle
    kind: RSICycle
    shortNames:
      - rsi
      - rsic
  conversion:
    strategy: None
`;

/** Custom Resource Definition para RSI Tenant. */
export const RSITenantCRD = `
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: rsitenants.rsi.lucky.dev
spec:
  group: rsi.lucky.dev
  versions:
    - name: v1alpha1
      served: true
      storage: true
      schema:
        openAPIV3Schema:
          type: object
          properties:
            spec:
              type: object
              properties:
                displayName:
                  type: string
                projectRoot:
                  type: string
                gitRepository:
                  type: object
                  properties:
                    url:
                      type: string
                    branch:
                      type: string
                    path:
                      type: string
                limits:
                  type: object
                  properties:
                    maxCyclesPerDay:
                      type: integer
                    maxConcurrentCycles:
                      type: integer
                    maxFilesChangedPerCycle:
                      type: integer
                    maxDiskUsageGi:
                      type: integer
                approvalRequired:
                  type: boolean
                webhookUrls:
                  type: array
                  items:
                    type: string
            status:
              type: object
              properties:
                phase:
                  type: string
                  enum: [Provisioning, Ready, Suspended, Terminating]
                tenantId:
                  type: string
                apiKeySecret:
                  type: string
                lastCycleTime:
                  type: string
                  format: date-time
                cyclesToday:
                  type: integer
  scope: Namespaced
  names:
    plural: rsitenants
    singular: rsitenant
    kind: RSITenant
    shortNames:
      - rst
`;

/** Deployment do Operator. */
export function generateOperatorDeployment(config: KubernetesOperatorConfig): string {
  return `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: lucky-rsi-operator
  namespace: ${config.namespace}
  labels:
    app: lucky-rsi-operator
    version: v1alpha1
spec:
  replicas: 1
  selector:
    matchLabels:
      app: lucky-rsi-operator
  template:
    metadata:
      labels:
        app: lucky-rsi-operator
      annotations:
        prometheus.io/scrape: "${config.enableMetrics ? 'true' : 'false'}"
        prometheus.io/port: "8080"
        prometheus.io/path: "/metrics"
    spec:
      serviceAccountName: ${config.serviceAccount}
      containers:
        - name: operator
          image: ${config.image}
          command: ["/lucky", "operator", "run"]
          env:
            - name: NAMESPACE
              valueFrom:
                fieldRef:
                  fieldPath: metadata.namespace
            - name: OPERATOR_CONFIG
              valueFrom:
                configMapKeyRef:
                  name: ${config.configMapName}
                  key: config.yaml
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: ${config.secretName}
                  key: database-url
          resources:
            requests:
              cpu: ${config.defaultResources.requests.cpu}
              memory: ${config.defaultResources.requests.memory}
            limits:
              cpu: ${config.defaultResources.limits.cpu}
              memory: ${config.defaultResources.limits.memory}
          ports:
            - containerPort: 8080
              name: metrics
            - containerPort: 9443
              name: webhook
          livenessProbe:
            httpGet:
              path: /healthz
              port: 8080
            initialDelaySeconds: 30
            periodSeconds: 10
          readinessProbe:
            httpGet:
              path: /ready
              port: 8080
            initialDelaySeconds: 5
            periodSeconds: 5
      securityContext:
        runAsNonRoot: true
        runAsUser: 1000
        fsGroup: 1000
`;
}

/** Service para métricas. */
export function generateMetricsService(config: KubernetesOperatorConfig): string {
  return `
apiVersion: v1
kind: Service
metadata:
  name: lucky-rsi-operator-metrics
  namespace: ${config.namespace}
  labels:
    app: lucky-rsi-operator
spec:
  ports:
    - port: 8080
      targetPort: metrics
      protocol: TCP
      name: metrics
  selector:
    app: lucky-rsi-operator
`;
}

/** RBAC para o operator. */
export function generateRBAC(config: KubernetesOperatorConfig): string {
  return `
apiVersion: v1
kind: ServiceAccount
metadata:
  name: ${config.serviceAccount}
  namespace: ${config.namespace}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: lucky-rsi-operator-role
rules:
  - apiGroups: [""]
    resources: ["pods", "services", "configmaps", "secrets", "persistentvolumeclaims"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: ["apps"]
    resources: ["deployments", "statefulsets"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: ["batch"]
    resources: ["jobs", "cronjobs"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: ["rsi.lucky.dev"]
    resources: ["rsicycles", "rsitenants", "rsicycles/status", "rsitenants/status"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: [""]
    resources: ["events"]
    verbs: ["create", "patch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: lucky-rsi-operator-binding
subjects:
  - kind: ServiceAccount
    name: ${config.serviceAccount}
    namespace: ${config.namespace}
roleRef:
  kind: ClusterRole
  name: lucky-rsi-operator-role
  apiGroup: rbac.authorization.k8s.io
`;
}

/** ConfigMap exemplo. */
export function generateConfigMap(config: KubernetesOperatorConfig): string {
  const operatorConfig = {
    namespace: config.namespace,
    reconciliationInterval: config.reconciliationInterval,
    defaultResources: config.defaultResources,
    storage: config.storage,
    enableMetrics: config.enableMetrics,
    logLevel: "info",
    webhookPort: 9443,
  };

  return `
apiVersion: v1
kind: ConfigMap
metadata:
  name: ${config.configMapName}
  namespace: ${config.namespace}
data:
  config.yaml: |
${yamlStringify(operatorConfig).split('\n').map(l => '    ' + l).join('\n')}
`;
}

/** Secret exemplo (template). */
export function generateSecretTemplate(config: KubernetesOperatorConfig): string {
  return `
apiVersion: v1
kind: Secret
metadata:
  name: ${config.secretName}
  namespace: ${config.namespace}
type: Opaque
stringData:
  database-url: "sqlite:///data/rsi.db"
  api-key: "GENERATE_SECURE_KEY"
  webhook-secrets: "{}"
  tls-cert: ""
  tls-key: ""
`;
}

/** Exemplo de RSICycle resource. */
export function generateRSICycleExample(namespace: string, name: string): string {
  return `
apiVersion: rsi.lucky.dev/v1alpha1
kind: RSICycle
metadata:
  name: ${name}
  namespace: ${namespace}
spec:
  objective: "Melhorar cobertura de testes nos módulos core"
  projectRoot: "/workspace/lucky"
  maxAttempts: 3
  timeoutSeconds: 1800
  autoApprove: false
  # schedule: "0 2 * * 1-5"  # Opcional: cron para execução recorrente
`;
}

/** Exemplo de RSITenant resource. */
export function generateRSITenantExample(namespace: string, name: string): string {
  return `
apiVersion: rsi.lucky.dev/v1alpha1
kind: RSITenant
metadata:
  name: ${name}
  namespace: ${namespace}
spec:
  displayName: "Minha Organização"
  projectRoot: "/workspace/lucky"
  gitRepository:
    url: "https://github.com/org/lucky.git"
    branch: "main"
    path: "."
  limits:
    maxCyclesPerDay: 50
    maxConcurrentCycles: 2
    maxFilesChangedPerCycle: 20
    maxDiskUsageGi: 10
  approvalRequired: true
  webhookUrls:
    - "https://hooks.slack.com/services/..."
`;
}

/** Gera todos os manifests para instalação. */
export function generateAllManifests(config: KubernetesOperatorConfig): string {
  const manifests = [
    RSICycleCRD,
    RSITenantCRD,
    generateRBAC(config),
    generateConfigMap(config),
    generateSecretTemplate(config),
    generateOperatorDeployment(config),
  ];

  if (config.enableMetrics) {
    manifests.push(generateMetricsService(config));
  }

  return manifests.join("\n---\n");
}

/** Salva manifests em arquivos. */
export function saveManifests(config: KubernetesOperatorConfig, outputDir: string): void {
  fs.mkdirSync(outputDir, { recursive: true });

  const allManifests = generateAllManifests(config);
  fs.writeFileSync(path.join(outputDir, "00-crds.yaml"), RSICycleCRD + "\n---\n" + RSITenantCRD);
  fs.writeFileSync(path.join(outputDir, "10-rbac.yaml"), generateRBAC(config));
  fs.writeFileSync(path.join(outputDir, "20-config.yaml"), generateConfigMap(config) + "\n---\n" + generateSecretTemplate(config));
  fs.writeFileSync(path.join(outputDir, "30-operator.yaml"), generateOperatorDeployment(config));
  
  if (config.enableMetrics) {
    fs.writeFileSync(path.join(outputDir, "40-metrics.yaml"), generateMetricsService(config));
  }

  fs.writeFileSync(path.join(outputDir, "50-examples.yaml"), 
    generateRSICycleExample(config.namespace, "example-cycle") + "\n---\n" +
    generateRSITenantExample(config.namespace, "example-tenant")
  );

  console.log(`[K8s] Manifests salvos em: ${outputDir}`);
}

// Helper simples para YAML
function yamlStringify(obj: any, indent = 0): string {
  const spaces = "  ".repeat(indent);
  if (obj === null) return "null";
  if (typeof obj === "string") return obj.includes("\n") ? "|\n" + obj.split("\n").map(l => spaces + "  " + l).join("\n") : obj;
  if (typeof obj === "number" || typeof obj === "boolean") return String(obj);
  if (Array.isArray(obj)) return obj.map(item => `${spaces}- ${yamlStringify(item, 0).trim()}`).join("\n");
  
  return Object.entries(obj).map(([key, value]) => {
    const val = yamlStringify(value, indent + 1);
    return `${spaces}${key}: ${val}`;
  }).join("\n");
}

/** Configuração padrão para produção. */
export function createDefaultK8sConfig(overrides: Partial<KubernetesOperatorConfig> = {}): KubernetesOperatorConfig {
  return {
    namespace: "lucky-rsi",
    image: "ghcr.io/lucky/rsi-operator:latest",
    serviceAccount: "lucky-rsi-operator",
    configMapName: "lucky-rsi-operator-config",
    secretName: "lucky-rsi-operator-secrets",
    defaultResources: {
      requests: { cpu: "100m", memory: "128Mi" },
      limits: { cpu: "500m", memory: "512Mi" },
    },
    storage: {
      size: "10Gi",
      storageClass: "standard",
    },
    enableMetrics: true,
    reconciliationInterval: 30,
    ...overrides,
  };
}