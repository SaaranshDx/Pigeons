use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::{env, io, time::Duration};
use tokio::fs;
use tokio_tungstenite::{connect_async, tungstenite::protocol::Message};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{
    Client, Method,
    header::{HeaderMap, HeaderName, HeaderValue},
};

const CFG_URL: &str = "https://pigeonapi.mizucode.qzz.io/getcpserver";
const VERSION: &str = "0.2.0";
const PROTOCOL_VERSION: u8 = 3;
const DEFAULT_LOCAL_SERVER: &str = "http://127.0.0.1:8000";

struct CliArgs {
    silent: bool,
    token: Option<String>,
    url: String,
}

impl CliArgs {
    fn parse() -> Result<Self, String> {
        let mut args = env::args().skip(1);

        let mut silent = false;
        let mut token = None;
        let mut url = None;

        while let Some(arg) = args.next() {
            match arg.as_str() {
                "-silent" => silent = true,

                "-token" => {
                    token = Some(args.next().ok_or("-token requires a value")?);
                }

                "-url" => {
                    url = Some(args.next().ok_or("-url requires a value")?);
                }

                "-h" | "--help" => {
                    println!(
                        "Pigeon Agent {}\n\n\
                         Arguments:\n\
                         -silent          Suppress console output\n\
                         -token TOKEN     Use a custom authentication token\n\
                         -url URL         Set the required local server URL\n\
                         -h, --help       Show this help",
                        VERSION
                    );
                    std::process::exit(0);
                }

                _ => return Err(format!("Unknown argument: {}", arg)),
            }
        }

        let url = url.ok_or("-url is required")?;

        Ok(Self { silent, token, url })
    }
}

#[tokio::main]
async fn main() {
    let args = match CliArgs::parse() {
        Ok(args) => args,
        Err(e) => {
            eprintln!("{}", e);
            return;
        }
    };

    let silent = args.silent;

    if let Err(e) = run(args).await {
        if !silent {
            eprintln!("Error: {}", e);
        }
    }
}

async fn run(args: CliArgs) -> Result<(), Box<dyn std::error::Error>> {
    let edge_url = get_edge_url().await?;
    let (ws_stream, _) = connect_async(&edge_url).await?;

    if !args.silent {
        println!("Tunnel connection established!");
    }

    let (mut write, mut read) = ws_stream.split();

    let client = Client::new();

    let token_override = args.token.is_some();

    let current_token = match args.token {
        Some(token) => Some(token),
        None => get_current_token().await?,
    };

    let alrdy_have_token = current_token.is_some();

    let payload = if let Some(token) = current_token {
        serde_json::json!({
            "version": PROTOCOL_VERSION,
            "type": "agent_register",
            "agent_version": VERSION,
            "context": "initial_tunnel_registration",
            "token": token.trim()
        })
    } else {
        serde_json::json!({
            "version": PROTOCOL_VERSION,
            "type": "agent_register",
            "agent_version": VERSION,
            "context": "initial_tunnel_registration"
        })
    };

    write
        .send(Message::Text(payload.to_string().into()))
        .await?;

    while let Some(msg) = read.next().await {
        match msg {
            Ok(Message::Text(text)) => {
                let response: serde_json::Value = serde_json::from_str(&text)?;

                if !args.silent {
                    println!("{}", serde_json::to_string(&response)?);
                }

                if response["type"] == "agent_registered" && response["authenticated"] == true {
                    let token = response["token"].as_str().ok_or("Missing token")?;
                    let tunnel_id = response["tunnel_id"].as_str().ok_or("Missing tunnel_id")?;

                    if !alrdy_have_token && !token_override {
                        save_token(token).await?;

                        if !args.silent {
                            println!("Token saved!");
                        }
                    } else if !args.silent {
                        println!("Established tunnel using the existing token");
                    }

                    if !args.silent {
                        let tunnel_url = format!("https://{}.mizucode.qzz.io", tunnel_id);

                        println!("Tunnel Url:");
                        println!("{}", tunnel_url);

                        qr2term::print_qr(&tunnel_url).unwrap();
                    }
                }

                if response["type"] == "http_request" {
                    let id = response["id"].as_str().ok_or("Missing request ID")?;

                    let forwarded =
                        match forward_request(&client, &args.url, &response["request"]).await {
                            Ok(result) => result,
                            Err(_) => {
                                serde_json::json!({
                                    "status": 502,
                                    "statusText": "Bad Gateway",
                                    "headers": {},
                                    "body": {
                                        "encoding": "base64",
                                        "data": ""
                                    }
                                })
                            }
                        };

                    let reply = serde_json::json!({
                        "version": PROTOCOL_VERSION,
                        "type": "http_response",
                        "id": id,
                        "response": forwarded
                    });

                    write.send(Message::Text(reply.to_string().into())).await?;
                }
            }

            Ok(Message::Close(_)) => break,

            Err(e) => {
                if !args.silent {
                    eprintln!("WebSocket error: {}", e);
                }
                break;
            }

            _ => {}
        }
    }

    Ok(())
}

async fn forward_request(
    client: &Client,
    local_server: &str,
    request: &serde_json::Value,
) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let method = request["method"].as_str().ok_or("Missing method")?;

    let path = request["url"].as_str().ok_or("Missing URL")?;

    if !path.starts_with('/') || path.starts_with("//") {
        return Err("Invalid request path".into());
    }

    let method = Method::from_bytes(method.as_bytes())?;

    let mut headers = HeaderMap::new();

    if let Some(incoming_headers) = request["headers"].as_object() {
        for (name, value) in incoming_headers {
            if matches!(
                name.to_lowercase().as_str(),
                "host"
                    | "connection"
                    | "content-length"
                    | "transfer-encoding"
                    | "keep-alive"
                    | "proxy-authenticate"
                    | "proxy-authorization"
                    | "te"
                    | "trailer"
                    | "upgrade"
            ) {
                continue;
            }

            if let Some(value) = value.as_str() {
                headers.insert(
                    HeaderName::from_bytes(name.as_bytes())?,
                    HeaderValue::from_str(value)?,
                );
            }
        }
    }

    let body = if request["body"]["encoding"] == "base64" {
        STANDARD.decode(request["body"]["data"].as_str().unwrap_or(""))?
    } else {
        Vec::new()
    };

    let mut builder = client
        .request(
            method,
            format!("{}{}", local_server.trim_end_matches('/'), path),
        )
        .headers(headers);

    if !body.is_empty() {
        builder = builder.body(body);
    }

    let upstream = builder.send().await?;

    let status = upstream.status();
    let status_text = status.canonical_reason().unwrap_or("");

    let mut response_headers = serde_json::Map::new();

    for (name, value) in upstream.headers() {
        if matches!(
            name.as_str(),
            "connection"
                | "content-length"
                | "transfer-encoding"
                | "keep-alive"
                | "proxy-authenticate"
                | "proxy-authorization"
                | "te"
                | "trailer"
                | "upgrade"
        ) {
            continue;
        }

        response_headers.insert(
            name.to_string(),
            serde_json::Value::String(value.to_str().unwrap_or("").to_string()),
        );
    }

    let response_body = upstream.bytes().await?;

    Ok(serde_json::json!({
        "status": status.as_u16(),
        "statusText": status_text,
        "headers": response_headers,
        "body": {
            "encoding": "base64",
            "data": STANDARD.encode(response_body)
        }
    }))
}

#[derive(Deserialize, Debug)]
struct WsServerResponse {
    ws_server: String,
}

async fn fetch_json(
    url: &str,
    timeout: u64,
) -> Result<WsServerResponse, Box<dyn std::error::Error>> {
    let client = Client::builder()
        .timeout(Duration::from_secs(timeout))
        .build()?;

    let data = client
        .get(url)
        .send()
        .await?
        .error_for_status()?
        .json::<WsServerResponse>()
        .await?;

    Ok(data)
}

async fn get_edge_url() -> Result<String, Box<dyn std::error::Error>> {
    let response = fetch_json(CFG_URL, 15).await?;
    Ok(response.ws_server)
}

async fn get_current_token() -> io::Result<Option<String>> {
    match fs::read_to_string(".pigeon").await {
        Ok(content) => Ok(Some(content)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

async fn save_token(token: &str) -> io::Result<()> {
    fs::write(".pigeon", token).await?;
    Ok(())
}
