/**
 * Dashboard HTTP Server for Verifiable Improvement
 * 
 * Serves HTML dashboard and JSON API endpoints.
 * Provides real-time updates via Server-Sent Events (SSE).
 */

import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { createReadStream, statSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { Audit } from "../../kernel/audit.ts";
import { DatabaseSync } from "node:sqlite";

import type {
  VerifiableImprovementProof,
  VerificationResult,
  CertificationPackage,
  VerificationSummary,
  CertificationDashboardSummary,
  ImprovementDashboardMetrics,
  TimelineEvent,
  DashboardState,
  DashboardFilters,
  ExportFormat,
  VerifiabilityLevel,
  FormalTool,
} from "../types.ts";

import { InMemoryDashboardProvider, DashboardGenerator } from "./generator.ts";
import { DEFAULT_DASHBOARD_CONFIG } from "./types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = join(__filename, "..");

/**
 * Dashboard HTTP Server
 */
export class DashboardServer {
  private server: ReturnType<typeof createServer> | null = null;
  private provider: InMemoryDashboardProvider;
  private generator: DashboardGenerator;
  private audit: Audit;
  private port: number;
  private sseClients: Set<ServerResponse> = new Set();
  
  constructor(port: number = 8080, audit?: Audit) {
    this.port = port;
    // Create in-memory SQLite database for audit if not provided
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE IF NOT EXISTS audit(
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, kind TEXT, tool TEXT, summary TEXT, prev TEXT, hash TEXT)`);
    this.audit = audit || new Audit(new DatabaseSync(':memory:'));
    this.provider = new InMemoryDashboardProvider();
    this.generator = new DashboardGenerator(this.provider, DEFAULT_DASHBOARD_CONFIG);
  }
  
  /**
   * Start the HTTP server
   */
  async start(): Promise<void> {
    this.server = createServer(async (req, res) => {
      try {
        await this.handleRequest(req, res);
      } catch (error) {
        this.audit.log("dashboard_server", "error", `Request handling error: ${error}`);
        this.sendError(res, 500, "Internal Server Error");
      }
    });
    
    return new Promise((resolve, reject) => {
      this.server!.listen(this.port, () => {
        this.audit.log("dashboard_server", "started", `Dashboard server listening on port ${this.port}`);
        resolve();
      });
      this.server!.on("error", reject);
    });
  }
  
  /**
   * Stop the HTTP server
   */
  async stop(): Promise<void> {
    if (this.server) {
      // Close SSE connections
      for (const client of this.sseClients) {
        client.end();
      }
      this.sseClients.clear();
      
      await new Promise<void>((resolve) => {
        this.server!.close(() => resolve());
      });
      this.audit.log("dashboard_server", "stopped", "Dashboard server stopped");
    }
  }
  
  /**
   * Get the dashboard provider (for adding data)
   */
  getProvider(): InMemoryDashboardProvider {
    return this.provider;
  }
  
  /**
   * Handle incoming HTTP requests
   */
  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url || "/", `http://localhost:${this.port}`);
    const path = url.pathname;
    const method = req.method || "GET";
    
    this.audit.log("dashboard_server", "request", `${method} ${path}`);
    
    // CORS headers
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    
    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    
    // Route handling
    if (path === "/" || path === "/index.html") {
      await this.serveHTML(req, res);
    } else if (path === "/api/state") {
      await this.serveJSON(req, res);
    } else if (path === "/api/proofs") {
      await this.serveProofs(req, res, url);
    } else if (path.startsWith("/api/proof/")) {
      await this.serveProofDetail(req, res, path);
    } else if (path === "/api/verification") {
      await this.serveVerification(req, res);
    } else if (path === "/api/certification") {
      await this.serveCertification(req, res);
    } else if (path === "/api/metrics") {
      await this.serveMetrics(req, res);
    } else if (path === "/api/timeline") {
      await this.serveTimeline(req, res, url);
    } else if (path === "/api/export") {
      await this.serveExport(req, res, url);
    } else if (path === "/events") {
      await this.handleSSE(req, res);
    } else if (path.startsWith("/static/")) {
      await this.serveStatic(req, res, path);
    } else {
      this.sendError(res, 404, "Not Found");
    }
  }
  
  /**
   * Serve HTML dashboard
   */
  private async serveHTML(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const html = await this.generator.generateHTML();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  }
  
  /**
   * Serve JSON API state
   */
  private async serveJSON(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const state = await this.generator.generateJSON();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(state, null, 2));
  }
  
  /**
   * Serve proofs list
   */
  private async serveProofs(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const proofs = await this.provider.getAllProofs();
    
    // Filter by verifiability level
    const level = url.searchParams.get("level");
    const filtered = level && level !== "all" 
      ? proofs.filter(p => p.verifiabilityLevel === level)
      : proofs;
    
    // Pagination
    const page = parseInt(url.searchParams.get("page") || "1");
    const limit = parseInt(url.searchParams.get("limit") || "20");
    const start = (page - 1) * limit;
    const paginated = filtered.slice(start, start + limit);
    
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      proofs: paginated,
      total: filtered.length,
      page,
      limit,
      totalPages: Math.ceil(filtered.length / limit),
    }, null, 2));
  }
  
  /**
   * Serve proof detail
   */
  private async serveProofDetail(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const proofId = path.split("/api/proof/")[1];
    if (!proofId) {
      this.sendError(res, 400, "Missing proof ID");
      return;
    }
    
    const detail = await this.generator.generateProofDetail(proofId);
    if (!detail) {
      this.sendError(res, 404, "Proof not found");
      return;
    }
    
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(detail, null, 2));
  }
  
  /**
   * Serve verification summary
   */
  private async serveVerification(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const results = await this.provider.getVerificationResults();
    const summary = this.generator["computeVerificationSummary"](results);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(summary, null, 2));
  }
  
  /**
   * Serve certification summary
   */
  private async serveCertification(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const pkg = await this.provider.getCertificationPackage();
    const summary = this.generator["computeCertificationSummary"](pkg);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(summary, null, 2));
  }
  
  /**
   * Serve improvement metrics
   */
  private async serveMetrics(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const metrics = await this.provider.getImprovementMetrics();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(metrics, null, 2));
  }
  
  /**
   * Serve timeline events
   */
  private async serveTimeline(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const levelsParam = url.searchParams.get("levels");
    const toolsParam = url.searchParams.get("tools");
    const certsParam = url.searchParams.get("certs");
    
    const filters: DashboardFilters = {
      timeRange: (url.searchParams.get("timeRange") as any) || "last_24h",
      verifiabilityLevels: (levelsParam ? levelsParam.split(",") : []) as VerifiabilityLevel[],
      verificationTools: (toolsParam ? toolsParam.split(",") : []) as FormalTool[],
      certificationTypes: certsParam ? certsParam.split(",") : [],
      cycleIds: url.searchParams.get("cycles")?.split(",") || [],
      searchQuery: url.searchParams.get("q") || "",
      maxTimelineEvents: parseInt(url.searchParams.get("limit") || "100"),
    };
    
    const events = await this.provider.getTimelineEvents(filters);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ events, total: events.length }, null, 2));
  }
  
  /**
   * Serve export
   */
  private async serveExport(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const format = (url.searchParams.get("format") || "json") as ExportFormat;
    const levelsParam = url.searchParams.get("levels");
    const toolsParam = url.searchParams.get("tools");
    const certsParam = url.searchParams.get("certs");
    
    const filters: DashboardFilters = {
      timeRange: (url.searchParams.get("timeRange") as any) || "last_24h",
      verifiabilityLevels: (levelsParam ? levelsParam.split(",") : []) as VerifiabilityLevel[],
      verificationTools: (toolsParam ? toolsParam.split(",") : []) as FormalTool[],
      certificationTypes: certsParam ? certsParam.split(",") : [],
      cycleIds: url.searchParams.get("cycles")?.split(",") || [],
      searchQuery: url.searchParams.get("q") || "",
      maxTimelineEvents: parseInt(url.searchParams.get("limit") || "1000"),
    };
    
    const data = await this.generator.exportData(format, filters);
    
    const contentTypes: Record<ExportFormat, string> = {
      json: "application/json",
      csv: "text/csv",
      markdown: "text/markdown",
      pdf: "application/pdf",
    };
    
    res.writeHead(200, { 
      "Content-Type": contentTypes[format] || "application/json",
      "Content-Disposition": `attachment; filename="dashboard.${format}"`
    });
    res.end(data);
  }
  
  /**
   * Handle Server-Sent Events for real-time updates
   */
  private async handleSSE(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    
    // Send initial connection event
    res.write(`data: ${JSON.stringify({ type: "connected", timestamp: new Date().toISOString() })}\n\n`);
    
    // Add client to SSE set
    this.sseClients.add(res);
    
    // Send heartbeat every 30 seconds
    const heartbeat = setInterval(() => {
      res.write(`: heartbeat\n\n`);
    }, 30000);
    
    // Clean up on close
    req.on("close", () => {
      clearInterval(heartbeat);
      this.sseClients.delete(res);
    });
  }
  
  /**
   * Broadcast event to all SSE clients
   */
  broadcast(event: string, data: any): void {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(message);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }
  
  /**
   * Notify all clients of a new proof
   */
  notifyProofGenerated(proof: VerifiableImprovementProof): void {
    this.broadcast("proof_generated", proof);
  }
  
  /**
   * Notify all clients of verification result
   */
  notifyVerificationResult(result: VerificationResult): void {
    this.broadcast("verification_result", result);
  }
  
  /**
   * Notify all clients of certification update
   */
  notifyCertificationUpdate(pkg: CertificationPackage): void {
    this.broadcast("certification_update", pkg);
  }
  
  /**
   * Serve static files
   */
  private async serveStatic(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const filePath = join(__dirname, "..", "..", "..", "public", path.replace("/static/", ""));
    
    if (!existsSync(filePath)) {
      this.sendError(res, 404, "Static file not found");
      return;
    }
    
    const stats = statSync(filePath);
    const ext = extname(filePath);
    
    const mimeTypes: Record<string, string> = {
      ".js": "application/javascript",
      ".css": "text/css",
      ".html": "text/html",
      ".json": "application/json",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon",
    };
    
    res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
    createReadStream(filePath).pipe(res);
  }
  
  /**
   * Send error response
   */
  private sendError(res: ServerResponse, status: number, message: string): void {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: message, status }));
  }
}

/**
 * Create and start dashboard server
 */
export async function createDashboardServer(port?: number, audit?: Audit): Promise<DashboardServer> {
  const server = new DashboardServer(port, audit);
  await server.start();
  return server;
}