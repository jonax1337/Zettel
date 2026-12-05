//! Spike S1: the desktop app as second writer. tauri-plugin-sql 2.6.0 opens the DB with
//! `Pool::<Sqlite>::connect(url)`, i.e. sqlx defaults: busy_timeout 5 s, foreign_keys ON,
//! journal_mode untouched, up to 10 connections, every statement in autocommit.
use sqlx::{Pool, Row, Sqlite};
use std::time::{Duration, Instant};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let url = format!("sqlite:{}", args[1]);
    let seconds: u64 = args.get(2).map(|s| s.parse().unwrap()).unwrap_or(10);
    let tasks: usize = args.get(3).map(|s| s.parse().unwrap()).unwrap_or(4);
    let pool: Pool<Sqlite> = Pool::connect(&url).await.expect("connect");
    let jm: String = sqlx::query("PRAGMA journal_mode").fetch_one(&pool).await.unwrap().get(0);
    let bt: i64 = sqlx::query("PRAGMA busy_timeout").fetch_one(&pool).await.unwrap().get(0);
    let project: i64 = sqlx::query("SELECT id FROM projects ORDER BY id LIMIT 1")
        .fetch_one(&pool).await.expect("a project from the node run").get(0);
    let end = Instant::now() + Duration::from_secs(seconds);
    let mut handles = vec![];
    for t in 0..tasks {
        let pool = pool.clone();
        handles.push(tokio::spawn(async move {
            let (mut ok, mut err, mut max) = (0u64, 0u64, Duration::ZERO);
            let mut errors: Vec<String> = vec![];
            while Instant::now() < end {
                let t0 = Instant::now();
                let r = async {
                    let id = sqlx::query(
                        "INSERT INTO time_entries (project_id, entry_date, description, duration_minutes) \
                         VALUES (?, unixepoch(), ?, 30)",
                    )
                    .bind(project).bind(format!("app {t}"))
                    .execute(&pool).await?.last_insert_rowid();
                    sqlx::query("SELECT i.*, c.name FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id ORDER BY i.issue_date DESC")
                        .fetch_all(&pool).await?;
                    sqlx::query("UPDATE time_entries SET description = 'app edited' WHERE id = ?")
                        .bind(id).execute(&pool).await?;
                    Ok::<_, sqlx::Error>(())
                }.await;
                let d = t0.elapsed();
                if d > max { max = d; }
                match r { Ok(()) => ok += 1, Err(e) => { err += 1; if errors.len() < 3 { errors.push(e.to_string()); } } }
            }
            (ok, err, max, errors)
        }));
    }
    let (mut ok, mut err, mut max) = (0, 0, Duration::ZERO);
    let mut errors = vec![];
    for h in handles {
        let (o, e, m, es) = h.await.unwrap();
        ok += o; err += e; if m > max { max = m; } errors.extend(es);
    }
    println!("{{\"app\":\"sqlx 0.8.6\",\"journal_mode\":\"{jm}\",\"busy_timeout_ms\":{bt},\"tasks\":{tasks},\"rounds_ok\":{ok},\"rounds_err\":{err},\"max_round_ms\":{},\"errors\":{:?}}}", max.as_millis(), errors);
}
