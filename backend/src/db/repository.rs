use crate::models::contracts::{CoreAudit, ImpactAudit};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProjectSummaryRecord {
    pub id: String,
    pub name: String,
    pub repo_url: String,
    pub stage: String,
    pub readiness_score: i32,
    pub last_updated: String,
    pub java_from: String,
    pub java_to: String,
}

pub async fn list_projects(pool: &PgPool) -> Result<Vec<ProjectSummaryRecord>, sqlx::Error> {
    let rows = sqlx::query(
        r#"
        SELECT
            id,
            name,
            COALESCE("repoUrl", 'local://workspace') AS repo_url,
            stage,
            "readinessScore" AS readiness_score,
            to_char("updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_updated,
            "targetStack" AS target_stack
        FROM projects
        ORDER BY "updatedAt" DESC
        "#,
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| {
            let target_stack: String = row.try_get("target_stack").unwrap_or_else(|_| "rust".to_string());
            ProjectSummaryRecord {
                id: row.try_get("id").unwrap_or_default(),
                name: row.try_get("name").unwrap_or_default(),
                repo_url: row.try_get("repo_url").unwrap_or_else(|_| "local://workspace".to_string()),
                stage: row.try_get("stage").unwrap_or_else(|_| "analyzing".to_string()),
                readiness_score: row.try_get("readiness_score").unwrap_or(0),
                last_updated: row.try_get("last_updated").unwrap_or_default(),
                java_from: "Java".to_string(),
                java_to: if target_stack.contains("axum") {
                    "Rust (Axum 0.7)".to_string()
                } else {
                    "Rust".to_string()
                },
            }
        })
        .collect())
}

pub async fn create_project_record(
    pool: &PgPool,
    name: &str,
    repo_url: &str,
    java_code: Option<&str>,
) -> Result<ProjectSummaryRecord, sqlx::Error> {
    let id = format!("proj-{}", &Uuid::new_v4().simple().to_string()[..10]);
    let has_web = java_code
        .map(|c| c.contains("@RestController") || c.contains("HttpServlet"))
        .unwrap_or(false);
    let target_stack = if has_web { "rust-axum" } else { "rust-crate" };
    let stage = if java_code.map(|c| !c.trim().is_empty()).unwrap_or(false) {
        "analyzing"
    } else {
        "ingesting"
    };

    sqlx::query(
        r#"
        INSERT INTO projects (id, name, "repoUrl", stage, "readinessScore", "targetStack", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, 0, $5, NOW(), NOW())
        "#,
    )
    .bind(&id)
    .bind(name)
    .bind(repo_url)
    .bind(stage)
    .bind(target_stack)
    .execute(pool)
    .await?;

    if let Some(code) = java_code.filter(|c| !c.trim().is_empty()) {
        let src_id = Uuid::new_v4().to_string();
        sqlx::query(
            r#"
            INSERT INTO uploaded_sources (id, "projectId", "fileName", "rawCode", language, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, 'java', NOW(), NOW())
            "#,
        )
        .bind(src_id)
        .bind(&id)
        .bind(format!("{}.java", name.replace(' ', "")))
        .bind(code)
        .execute(pool)
        .await?;
    }

    Ok(ProjectSummaryRecord {
        id,
        name: name.to_string(),
        repo_url: repo_url.to_string(),
        stage: stage.to_string(),
        readiness_score: 0,
        last_updated: chrono::Utc::now().to_rfc3339(),
        java_from: "Java".to_string(),
        java_to: if has_web {
            "Rust (Axum 0.7)".to_string()
        } else {
            "Rust".to_string()
        },
    })
}

pub async fn delete_project_record(pool: &PgPool, project_id: &str) -> Result<bool, sqlx::Error> {
    let res = sqlx::query("DELETE FROM projects WHERE id = $1")
        .bind(project_id)
        .execute(pool)
        .await?;
    Ok(res.rows_affected() > 0)
}

/// Persist a CoreAudit result to the `core_audits` table.
/// Uses upsert so repeated runs update the existing row.
pub async fn upsert_core_audit(
    pool: &PgPool,
    project_id: &str,
    audit: &CoreAudit,
) -> Result<(), sqlx::Error> {
    let id = Uuid::new_v4().to_string();
    let detected_stack = serde_json::to_value(&audit.detected_stack).unwrap_or_default();
    let deprecated_usages = serde_json::to_value(&audit.deprecated_usages).unwrap_or_default();
    let dependency_graph = serde_json::to_value(&audit.dependency_graph).unwrap_or_default();
    let diagrams = serde_json::to_value(&audit.diagrams).unwrap_or_default();

    sqlx::query(
        r#"
        INSERT INTO core_audits (
            id, "projectId", "architectureSummary",
            "detectedStack", "deprecatedUsages", "dependencyGraph",
            diagrams, confidence, "createdAt", "updatedAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
        ON CONFLICT ("projectId") DO UPDATE SET
            "architectureSummary" = EXCLUDED."architectureSummary",
            "detectedStack"       = EXCLUDED."detectedStack",
            "deprecatedUsages"    = EXCLUDED."deprecatedUsages",
            "dependencyGraph"     = EXCLUDED."dependencyGraph",
            diagrams              = EXCLUDED.diagrams,
            confidence            = EXCLUDED.confidence,
            "updatedAt"           = NOW()
        "#,
    )
    .bind(id)
    .bind(project_id)
    .bind(&audit.architecture_summary)
    .bind(detected_stack)
    .bind(deprecated_usages)
    .bind(dependency_graph)
    .bind(diagrams)
    .bind(audit.confidence)
    .execute(pool)
    .await?;

    Ok(())
}

/// Persist an ImpactAudit result to the `impact_audits` table.
pub async fn upsert_impact_audit(
    pool: &PgPool,
    project_id: &str,
    audit: &ImpactAudit,
) -> Result<(), sqlx::Error> {
    let id = Uuid::new_v4().to_string();
    let api_surface = serde_json::to_value(&audit.api_surface).unwrap_or_default();
    let database_impacts = serde_json::to_value(&audit.database_impacts).unwrap_or_default();
    let config_impacts = serde_json::to_value(&audit.config_impacts).unwrap_or_default();
    let dependency_risks = serde_json::to_value(&audit.dependency_risks).unwrap_or_default();
    let blast_radius = serde_json::to_value(&audit.blast_radius).unwrap_or_default();

    sqlx::query(
        r#"
        INSERT INTO impact_audits (
            id, "projectId", "apiSurface",
            "databaseImpacts", "configImpacts", "dependencyRisks",
            "blastRadius", confidence, "createdAt", "updatedAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
        ON CONFLICT ("projectId") DO UPDATE SET
            "apiSurface"       = EXCLUDED."apiSurface",
            "databaseImpacts"  = EXCLUDED."databaseImpacts",
            "configImpacts"    = EXCLUDED."configImpacts",
            "dependencyRisks"  = EXCLUDED."dependencyRisks",
            "blastRadius"      = EXCLUDED."blastRadius",
            confidence         = EXCLUDED.confidence,
            "updatedAt"        = NOW()
        "#,
    )
    .bind(id)
    .bind(project_id)
    .bind(api_surface)
    .bind(database_impacts)
    .bind(config_impacts)
    .bind(dependency_risks)
    .bind(blast_radius)
    .bind(audit.confidence)
    .execute(pool)
    .await?;

    Ok(())
}

/// Mark a project's stage after analysis completes.
/// The readiness score is left untouched — it is computed by the
/// canonical serverless readiness engine, not hardcoded here.
pub async fn update_project_stage(
    pool: &PgPool,
    project_id: &str,
    stage: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        UPDATE projects
        SET stage = $1, "updatedAt" = NOW()
        WHERE id = $2
        "#,
    )
    .bind(stage)
    .bind(project_id)
    .execute(pool)
    .await?;

    Ok(())
}
