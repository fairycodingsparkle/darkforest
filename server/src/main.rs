use clap::Parser;
use darkforest::{api, service::Service, store::Store};
use std::{net::SocketAddr, path::PathBuf};

/// Run the Dark Forest game server.
#[derive(Parser)]
#[command(version)]
struct Args {
    /// Address to listen on. Use 0.0.0.0 to accept other machines.
    #[arg(long, default_value = "127.0.0.1")]
    host: std::net::IpAddr,
    #[arg(long, default_value_t = 8700)]
    port: u16,
    /// Database file. Default: ~/.local/share/darkforest/v3.db
    #[arg(long, env = "DARKFOREST_DB")]
    db: Option<PathBuf>,
    /// Most matches that may be open at once.
    #[arg(long, default_value_t = 200)]
    max_games: u32,
    /// Print the API description and exit.
    #[arg(long)]
    openapi: bool,
}

#[tokio::main]
async fn main() -> Result<(), String> {
    let a = Args::parse();
    if a.openapi {
        println!("{}", api::openapi());
        return Ok(());
    }
    tracing_subscriber::fmt().with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into())).with_writer(std::io::stderr).init();
    let db = a.db.or_else(|| std::env::home_dir().map(|h| h.join(".local/share/darkforest/v3.db"))).ok_or("Choose a database file with --db.")?;
    let addr = SocketAddr::new(a.host, a.port);
    // Listen first: a second server on the same port must not touch running matches.
    let listener = tokio::net::TcpListener::bind(addr).await.map_err(|e| format!("cannot listen on {addr}: {e}"))?;
    let service = Service::new(Store::open(&db)?, a.max_games);
    tracing::info!("listening on http://{addr}, database {}", db.display());
    axum::serve(listener, api::app(service)).with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
        // Open streams and long polls would hold the server up. Everything is already saved.
        tokio::spawn(async { tokio::time::sleep(std::time::Duration::from_secs(2)).await; std::process::exit(0) });
    }).await.map_err(|e| e.to_string())
}
