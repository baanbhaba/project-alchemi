use crate::models::contracts::ImpactAudit;
use reqwest::Client;
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
struct ChatMessage {
    role: String,
    content: String,
}

#[derive(Serialize)]
struct DeepSeekRequest {
    model: String,
    messages: Vec<ChatMessage>,
    temperature: f64,
}

#[derive(Deserialize)]
struct ChatChoiceMessage {
    content: String,
}

#[derive(Deserialize)]
struct ChatChoice {
    message: ChatChoiceMessage,
}

#[derive(Deserialize)]
struct DeepSeekResponse {
    choices: Vec<ChatChoice>,
}

pub struct ImpactAnalysisAgent {
    client: Client,
    api_key: String,
    model: String,
    base_url: Option<String>,
}

impl ImpactAnalysisAgent {
    pub fn new(api_key: String, model: Option<String>, base_url: Option<String>) -> Self {
        let client = Client::builder()
            .timeout(std::time::Duration::from_secs(45))
            .build()
            .unwrap_or_default();
        Self {
            client,
            api_key,
            model: model
                .filter(|m| !m.trim().is_empty())
                .unwrap_or_else(|| "meta/llama-3.1-70b-instruct".to_string()),
            base_url: base_url.filter(|u| !u.trim().is_empty()),
        }
    }

    pub async fn analyze(&self, ingestion_manifest: &str) -> Result<ImpactAudit, Box<dyn std::error::Error>> {
        let system_prompt = r#"
You are the Impact Analysis Agent in EMA (Engineering Migration Assistant).
Analyze breaking changes, dependencies, and blast radius for the provided Java project manifest.
Return ONLY valid JSON matching this ImpactAudit schema:
{
  "api_surface": [{ "endpoint_or_interface": "/api/v1/payments", "consumers": ["WebClient"], "breaking_change_risk": "medium" }],
  "database_impacts": [{ "component": "PostgreSQL", "file": "schema.sql", "risk": "low", "notes": "No breaking DDL changes" }],
  "config_impacts": [{ "component": "application.properties", "file": "application.properties", "risk": "low", "notes": "Port properties to config.rs" }],
  "dependency_risks": [{ "library": "Spring Framework", "current_version": "5.3.0", "target_version": "Axum 0.7", "known_breaking_changes": ["Replace Servlet API with async Tower services"] }],
  "blast_radius": [{ "change": "HTTP handler signature update", "affected_files": ["PaymentController.java"], "severity": "medium" }],
  "confidence": 0.95
}
"#;

        let request_payload = DeepSeekRequest {
            model: self.model.clone(),
            messages: vec![
                ChatMessage {
                    role: "system".to_string(),
                    content: system_prompt.to_string(),
                },
                ChatMessage {
                    role: "user".to_string(),
                    content: format!("Project Ingestion Manifest:\n{}", ingestion_manifest),
                },
            ],
            temperature: 0.2,
        };

        let endpoint = if let Some(ref custom_base) = self.base_url {
            let trimmed = custom_base.trim_end_matches('/');
            if trimmed.ends_with("/chat/completions") {
                trimmed.to_string()
            } else {
                format!("{}/chat/completions", trimmed)
            }
        } else if self.api_key.starts_with("nvapi-") {
            "https://integrate.api.nvidia.com/v1/chat/completions".to_string()
        } else {
            "https://api.deepseek.com/chat/completions".to_string()
        };

        let response = self
            .client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", self.api_key))
            .header("Content-Type", "application/json")
            .json(&request_payload)
            .send()
            .await
            .map_err(|e| format!("Impact Analysis LLM request failed: {}", e))?;

        let status = response.status();
        let res_text = response
            .text()
            .await
            .map_err(|e| format!("Failed reading Impact Analysis response body: {}", e))?;

        if !status.is_success() {
            return Err(format!("Impact Analysis LLM returned HTTP {}: {}", status, res_text).into());
        }

        let parsed_res: DeepSeekResponse = serde_json::from_str(&res_text)
            .map_err(|e| format!("Invalid LLM response envelope in Impact Analysis: {}", e))?;

        let choice = parsed_res
            .choices
            .first()
            .ok_or("Impact Analysis LLM returned zero choices")?;

        let clean_json = choice
            .message
            .content
            .trim()
            .trim_start_matches("```json")
            .trim_start_matches("```")
            .trim_end_matches("```")
            .trim();

        let audit: ImpactAudit = serde_json::from_str(clean_json)
            .map_err(|e| format!("Impact Analysis LLM returned invalid ImpactAudit JSON: {}", e))?;

        Ok(audit)
    }
}
