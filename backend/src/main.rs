mod agents;
mod db;
mod models;

use agents::core_analysis::CoreAnalysisAgent;
use agents::impact_analysis::ImpactAnalysisAgent;
use axum::{
    extract::{Json, Path, State},
    http::StatusCode,
    routing::{delete, get, post},
    Router,
};
use db::repository;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::env;
use std::net::SocketAddr;
use tower_http::cors::{Any, CorsLayer};

/// Shared application state injected into every handler via Axum's State extractor.
#[derive(Clone)]
struct AppState {
    db: PgPool,
}

#[derive(Deserialize)]
struct AnalyzeRequest {
    project_id: Option<String>,
    ingestion_manifest: Option<String>,
    code: Option<String>,
    deepseek_api_key: Option<String>,
    model: Option<String>,
    base_url: Option<String>,
}

#[derive(Deserialize)]
struct CreateProjectPayload {
    name: String,
    repo_url: Option<String>,
    #[serde(alias = "javaCode")]
    java_code: Option<String>,
}

#[derive(Deserialize)]
struct AiChatPayload {
    model: Option<String>,
    messages: Vec<serde_json::Value>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    base_url: Option<String>,
}

#[derive(Serialize)]
struct HealthResponse {
    status: String,
    service: String,
    version: String,
    db: String,
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt::init();

    // ── Database ──────────────────────────────────────────────────────────────
    let pool = db::create_pool().await;
    tracing::info!("✅ Connected to Postgres database");

    let state = AppState { db: pool };

    // ── CORS ──────────────────────────────────────────────────────────────────
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    // ── Router ────────────────────────────────────────────────────────────────
    let app = Router::new()
        .route("/api/v1/health", get(health_check))
        .route("/api/v1/projects", get(list_projects_handler).post(create_project_handler))
        .route("/api/v1/projects/:id", delete(delete_project_handler))
        .route("/api/v1/ai/chat", post(ai_chat_proxy_handler))
        .route("/api/v1/analyze/core", post(run_core_analysis))
        .route("/api/v1/analyze/impact", post(run_impact_analysis))
        .layer(cors)
        .with_state(state);

    let port: u16 = env::var("PORT")
        .unwrap_or_else(|_| "8080".to_string())
        .parse()
        .expect("PORT must be a number");

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("🚀 ALCHEMI Rust Backend running on http://{}", addr);

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

async fn health_check(State(state): State<AppState>) -> Json<HealthResponse> {
    let db_status = match sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await
    {
        Ok(_) => "connected",
        Err(_) => "unreachable",
    };

    Json(HealthResponse {
        status: "ok".to_string(),
        service: "ALCHEMI Rust Orchestration Engine".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        db: db_status.to_string(),
    })
}

async fn run_core_analysis(
    State(state): State<AppState>,
    Json(payload): Json<AnalyzeRequest>,
) -> Result<Json<models::contracts::CoreAudit>, (StatusCode, String)> {
    let api_key = payload
        .deepseek_api_key
        .filter(|k| !k.trim().is_empty())
        .or_else(|| env::var("NVIDIA_API_KEY").ok().filter(|k| !k.trim().is_empty()))
        .or_else(|| env::var("DEEPSEEK_API_KEY").ok().filter(|k| !k.trim().is_empty()))
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                "Missing NVIDIA_API_KEY or DEEPSEEK_API_KEY in request or server environment."
                    .to_string(),
            )
        })?;

    let base_url = payload
        .base_url
        .or_else(|| env::var("NVIDIA_BASE_URL").ok());
    let agent = CoreAnalysisAgent::new(api_key, payload.model, base_url);

    let manifest = payload
        .code
        .clone()
        .or(payload.ingestion_manifest.clone())
        .unwrap_or_default();

    let audit = agent
        .analyze(&manifest)
        .await
        .map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, err.to_string()))?;

    // ── Persist to DB if project_id provided ──────────────────────────────────
    if let Some(ref project_id) = payload.project_id {
        if let Err(e) = repository::upsert_core_audit(&state.db, project_id, &audit).await {
            tracing::warn!("Failed to persist CoreAudit for project {}: {}", project_id, e);
        } else {
            tracing::info!("CoreAudit persisted for project {}", project_id);
            if let Err(e) = repository::update_project_stage(&state.db, project_id, "readiness").await {
                tracing::warn!("Failed to update project stage: {}", e);
            }
        }
    }

    Ok(Json(audit))
}

async fn run_impact_analysis(
    State(state): State<AppState>,
    Json(payload): Json<AnalyzeRequest>,
) -> Result<Json<models::contracts::ImpactAudit>, (StatusCode, String)> {
    let api_key = payload
        .deepseek_api_key
        .filter(|k| !k.trim().is_empty())
        .or_else(|| env::var("NVIDIA_API_KEY").ok().filter(|k| !k.trim().is_empty()))
        .or_else(|| env::var("DEEPSEEK_API_KEY").ok().filter(|k| !k.trim().is_empty()))
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                "Missing NVIDIA_API_KEY or DEEPSEEK_API_KEY in request or server environment."
                    .to_string(),
            )
        })?;

    let base_url = payload
        .base_url
        .or_else(|| env::var("NVIDIA_BASE_URL").ok());
    let agent = ImpactAnalysisAgent::new(api_key, payload.model, base_url);

    let manifest = payload
        .code
        .clone()
        .or(payload.ingestion_manifest.clone())
        .unwrap_or_default();

    let audit = agent
        .analyze(&manifest)
        .await
        .map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, err.to_string()))?;

    // ── Persist to DB if project_id provided ──────────────────────────────────
    if let Some(ref project_id) = payload.project_id {
        if let Err(e) = repository::upsert_impact_audit(&state.db, project_id, &audit).await {
            tracing::warn!("Failed to persist ImpactAudit for project {}: {}", project_id, e);
        } else {
            tracing::info!("ImpactAudit persisted for project {}", project_id);
        }
    }

    Ok(Json(audit))
}

async fn list_projects_handler(
    State(state): State<AppState>,
) -> Result<Json<Vec<repository::ProjectSummaryRecord>>, (StatusCode, String)> {
    let projects = repository::list_projects(&state.db)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Database error: {}", e)))?;
    Ok(Json(projects))
}

async fn create_project_handler(
    State(state): State<AppState>,
    Json(payload): Json<CreateProjectPayload>,
) -> Result<(StatusCode, Json<repository::ProjectSummaryRecord>), (StatusCode, String)> {
    let name = payload.name.trim();
    if name.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Project name is required.".to_string()));
    }
    let repo_url = payload.repo_url.as_deref().unwrap_or("local://workspace");
    let created = repository::create_project_record(&state.db, name, repo_url, payload.java_code.as_deref())
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Database error: {}", e)))?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn delete_project_handler(
    State(state): State<AppState>,
    Path(project_id): Path<String>,
) -> Result<StatusCode, (StatusCode, String)> {
    let deleted = repository::delete_project_record(&state.db, &project_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Database error: {}", e)))?;
    if deleted {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err((StatusCode::NOT_FOUND, format!("Project '{}' not found.", project_id)))
    }
}

async fn ai_chat_proxy_handler(
    Json(payload): Json<AiChatPayload>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let api_key = env::var("NVIDIA_API_KEY")
        .ok()
        .filter(|k| !k.trim().is_empty())
        .or_else(|| env::var("OPENAI_API_KEY").ok().filter(|k| !k.trim().is_empty()))
        .ok_or_else(|| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "NVIDIA_API_KEY is not configured on backend server.".to_string(),
            )
        })?;

    let base_url = payload
        .base_url
        .or_else(|| env::var("NVIDIA_BASE_URL").ok())
        .unwrap_or_else(|| "https://integrate.api.nvidia.com/v1".to_string());
    let endpoint = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let model = payload
        .model
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| "meta/llama-3.1-70b-instruct".to_string());

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let upstream = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&serde_json::json!({
            "model": model,
            "messages": payload.messages,
            "temperature": payload.temperature.unwrap_or(0.1),
            "max_tokens": payload.max_tokens.unwrap_or(4096),
        }))
        .send()
        .await
        .map_err(|e| (StatusCode::BAD_GATEWAY, format!("Upstream request failed: {}", e)))?;

    let status = upstream.status();
    let body_text = upstream
        .text()
        .await
        .map_err(|e| (StatusCode::BAD_GATEWAY, e.to_string()))?;

    if !status.is_success() {
        return Err((
            StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
            body_text,
        ));
    }

    let json_val: serde_json::Value = serde_json::from_str(&body_text)
        .map_err(|e| (StatusCode::BAD_GATEWAY, format!("Invalid upstream JSON: {}", e)))?;
    Ok(Json(json_val))
}
