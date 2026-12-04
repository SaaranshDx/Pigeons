use reqwest::blocking::Client;
use serde::Deserialize;
use std::time::Duration;

const CFG_URL: &str = "https://pigeonapi.mizucode.qzz.io/getcpserver";

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let edge_url = get_edge_url()?;
    println!("{}", edge_url);

    Ok(())
}

#[derive(Deserialize, Debug)]
struct WsServerResponse {
    ws_server: String,
}

// Timeout is in seconds, not milliseconds.
fn fetch_json(url: &str, timeout: u8) -> Result<WsServerResponse, Box<dyn std::error::Error>> {
    let client = Client::builder()
        .timeout(Duration::from_secs(timeout as u64))
        .build()?;

    let data = client
        .get(url)
        .send()?
        .error_for_status()?
        .json::<WsServerResponse>()?;

    Ok(data)
}

fn get_edge_url() -> Result<String, Box<dyn std::error::Error>> {
    let response = fetch_json(CFG_URL, 15)?;
    Ok(response.ws_server)
}
