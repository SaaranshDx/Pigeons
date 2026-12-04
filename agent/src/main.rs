use futures_util::{SinkExt, StreamExt};
use reqwest::Client;
use serde::Deserialize;
use std::io;
use std::time::Duration;
use tokio::fs;
use tokio_tungstenite::{connect_async, tungstenite::protocol::Message};

const CFG_URL: &str = "https://pigeonapi.mizucode.qzz.io/getcpserver";
const VERSION: &str = "0.2.0";
const PROTOCOL_VERSION: u8 = 3;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let edge_url = get_edge_url().await?;
    let (ws_stream, _) = connect_async(&edge_url).await?;

    println!("Tunnel connection established!");

    let (mut write, mut read) = ws_stream.split();

    let mut alrdy_have_token = false;

    match get_current_token().await? {
        Some(_token) => {
            println!("we alrdy have a token");
            alrdy_have_token = true
        }
        // we dont change value here cuz its alrdy false
        None => println!("nahh we dont have da token"),
    }

    let payload = format!(
        r#"{{"version":{},"type":"agent_register","agent_version":"{}","context":"initial_tunnel_registration"}}"#,
        PROTOCOL_VERSION, VERSION
    );

    write.send(Message::Text(payload.into())).await?;

    while let Some(msg) = read.next().await {
        match msg {
            Ok(Message::Text(text)) => {
                println!("{}", text);

                let response: serde_json::Value = serde_json::from_str(&text)?;
                // checks for rn we would add persistent authentication laterrr
                if response["type"] == "agent_registered" && response["authenticated"] == true {
                    let token = response["token"].as_str().ok_or("Missing token")?;

                    if !alrdy_have_token {
                        save_token(token).await?;
                        println!("Token saved!");
                    } else {
                        println!("not savin the token we alrdy have one");
                    }
                }
            }

            Ok(Message::Close(_)) => break,

            Err(e) => {
                eprintln!("WebSocket error: {}", e);
                break;
            }

            _ => {}
        }
    }

    Ok(())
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

async fn save_token(token: &str) -> std::io::Result<()> {
    fs::write(".pigeon", token).await?;
    Ok(())
}
