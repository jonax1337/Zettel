//! The demo: sample data on the phone in place of a Zettel Server, so the app can be tried without
//! one (an app store's review needs that). The outbox, the phone timer and receipts run as they do
//! when paired; only the other end is this file. It goes with the pairing data, like the outbox.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Manager, Runtime};

use crate::day::Day;
use crate::error::{AppError, ErrorCode};
use crate::files::{self, remove_durably, storage_error, write_atomically};
use crate::reads::{InvoiceFilter, Resource};
use crate::receipts::Receipt;

const FILE: &str = "demo.json";
const SECONDS_PER_DAY: i64 = 86_400;
const SECONDS_PER_MINUTE: i64 = 60;
const MAX_ENTRY_MINUTES: u32 = 24 * 60;
/// The widest offsets from UTC in use, in minutes.
const MAX_UTC_OFFSET: i32 = 14 * 60;
const BILLED_ENTRY: &str = "Abgerechnete Einträge können nicht geändert oder gelöscht werden.";
const NO_ENTRY: &str = "Der Zeiteintrag wurde nicht gefunden.";

/// Serialises reading and changing the demo file.
#[derive(Default)]
pub struct DemoLock(Mutex<()>);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Address {
    street: String,
    postal_code: String,
    city: String,
    country: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Customer {
    id: u32,
    number: String,
    name: String,
    contact_person: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    address: Address,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Project {
    id: u32,
    name: String,
    customer_id: Option<u32>,
    hourly_rate_cent: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Invoice {
    id: u32,
    number: String,
    customer_id: u32,
    status: String,
    due_date: Day,
    total_cent: i64,
    open_cent: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: u32,
    project_id: u32,
    date: Day,
    started_at: Option<i64>,
    ended_at: Option<i64>,
    duration_minutes: u32,
    description: String,
    billed: bool,
}

/// What a time entry operation carries, as the app sends it (`outbox.rs`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryPayload {
    id: Option<u32>,
    project_id: u32,
    date: Day,
    #[serde(default)]
    description: String,
    minutes: Option<u32>,
    started_at: Option<i64>,
    ended_at: Option<i64>,
}

struct Timing {
    started_at: Option<i64>,
    ended_at: Option<i64>,
    duration_minutes: u32,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Demo {
    /// The phone's offset from UTC when the demo began; it tells the demo's today.
    utc_offset_minutes: i32,
    customers: Vec<Customer>,
    projects: Vec<Project>,
    invoices: Vec<Invoice>,
    entries: Vec<Entry>,
    receipts_to_record: u32,
    /// The result of each operation applied, by its opId: a repeated one gets the same answer.
    applied: BTreeMap<String, Value>,
}

fn customer(
    id: u32,
    name: &str,
    contact: Option<&str>,
    reach: Option<(&str, &str)>,
    address: [&str; 3],
) -> Customer {
    let [street, postal_code, city] = address;
    Customer {
        id,
        number: format!("K-{id:04}"),
        name: name.to_owned(),
        contact_person: contact.map(str::to_owned),
        email: reach.map(|(email, _)| email.to_owned()),
        phone: reach.map(|(_, phone)| phone.to_owned()),
        address: Address {
            street: street.to_owned(),
            postal_code: postal_code.to_owned(),
            city: city.to_owned(),
            country: "DE".to_owned(),
        },
    }
}

impl Demo {
    /// Sample data around `today`. Mail addresses use reserved example domains, and the phone numbers
    /// come from the ranges the Bundesnetzagentur keeps for film and television, so a tap reaches no one.
    fn seed(today: Day, utc_offset_minutes: i32) -> Self {
        let customers = vec![
            customer(
                1,
                "Bäckerei Sommer GmbH",
                Some("Lena Sommer"),
                Some(("lena.sommer@example.com", "030 23125 101")),
                ["Lindenstraße 12", "10969", "Berlin"],
            ),
            customer(
                2,
                "Atelier Nordlicht",
                None,
                Some(("hallo@example.org", "040 66969 102")),
                ["Hafenweg 3", "20457", "Hamburg"],
            ),
            customer(
                3,
                "Weber & Kraus Steuerberatung",
                Some("Tobias Weber"),
                Some(("kanzlei@example.net", "069 90009 103")),
                ["Mainzer Landstraße 50", "60325", "Frankfurt am Main"],
            ),
            customer(
                4,
                "Fahrradladen Speiche",
                None,
                None,
                ["Bahnhofstraße 7", "04109", "Leipzig"],
            ),
        ];
        let project = |id, name: &str, customer_id, hourly_rate_cent| Project {
            id,
            name: name.to_owned(),
            customer_id,
            hourly_rate_cent,
        };
        let projects = vec![
            project(1, "Website-Relaunch", Some(1), Some(9_500)),
            project(2, "Logo und Geschäftspapiere", Some(2), Some(8_500)),
            project(3, "Server-Wartung", Some(3), Some(9_000)),
            project(4, "Kassensystem", Some(4), Some(8_000)),
        ];
        let year = today.year();
        let invoice =
            |id, number: u32, customer_id, status: &str, due_in, total_cent, open_cent| Invoice {
                id,
                number: format!("RE-{year}-{number:04}"),
                customer_id,
                status: status.to_owned(),
                due_date: today.add_days(due_in),
                total_cent,
                open_cent,
            };
        let invoices = vec![
            invoice(1, 12, 3, "sent", -9, 107_100, 107_100),
            invoice(2, 14, 1, "partial", 5, 238_000, 138_000),
            invoice(3, 15, 2, "sent", 12, 89_250, 89_250),
        ];
        let yesterday = today.add_days(-1);
        let afternoon = start_of(yesterday, utc_offset_minutes) + 14 * 3600;
        let entry = |id, project_id, date, minutes, description: &str, billed| Entry {
            id,
            project_id,
            date,
            started_at: None,
            ended_at: None,
            duration_minutes: minutes,
            description: description.to_owned(),
            billed,
        };
        let entries = vec![
            entry(1, 3, today.add_days(-3), 60, "Sicherungen geprüft", true),
            entry(2, 4, today.add_days(-2), 30, "Belege sortiert", false),
            entry(3, 1, yesterday, 120, "Kontaktformular gebaut", false),
            Entry {
                started_at: Some(afternoon),
                ended_at: Some(afternoon + 90 * SECONDS_PER_MINUTE),
                ..entry(4, 2, yesterday, 90, "Logo-Varianten besprochen", false)
            },
            entry(5, 3, today, 45, "Updates eingespielt", false),
        ];
        Self {
            utc_offset_minutes,
            customers,
            projects,
            invoices,
            entries,
            receipts_to_record: 2,
            applied: BTreeMap::new(),
        }
    }

    fn today(&self, now: u64) -> Day {
        day_of(now as i64, self.utc_offset_minutes)
    }

    fn reply(&self, resource: Resource, today: Day) -> Result<Value, AppError> {
        Ok(match resource {
            Resource::Overview => self.overview(today),
            Resource::Customers => {
                // By name, like the server.
                let mut customers: Vec<_> = self.customers.iter().collect();
                customers.sort_by_key(|customer| customer.name.to_lowercase());
                json!({ "customers": customers.into_iter().map(customer_row).collect::<Vec<_>>() })
            }
            Resource::Customer { id } => {
                let customer = self
                    .customers
                    .iter()
                    .find(|customer| customer.id == id)
                    .ok_or_else(|| {
                        AppError::new(ErrorCode::NotFound, "Diesen Kunden gibt es nicht.")
                    })?;
                let open: Vec<_> = self
                    .open_invoices()
                    .filter(|invoice| invoice.customer_id == id)
                    .map(|invoice| self.invoice_out(invoice, today))
                    .collect();
                json!({ "customer": customer, "openInvoices": open })
            }
            Resource::Invoices { filter } => {
                let shown: Vec<_> = self
                    .open_invoices()
                    .filter(|invoice| filter == InvoiceFilter::Open || invoice.due_date <= today)
                    .map(|invoice| self.invoice_out(invoice, today))
                    .collect();
                json!({ "invoices": shown })
            }
            Resource::Projects => {
                // By customer, then name, like the server.
                let mut projects: Vec<_> = self.projects.iter().collect();
                projects.sort_by_key(|project| {
                    let customer = self
                        .customer_name(project.customer_id)
                        .map(str::to_lowercase);
                    (customer, project.name.to_lowercase(), project.id)
                });
                json!({ "projects": projects.into_iter().map(|project| self.project_out(project)).collect::<Vec<_>>() })
            }
            Resource::Day { date } => {
                // Latest first, like the server: by start, then by id.
                let mut entries: Vec<_> = self
                    .entries
                    .iter()
                    .filter(|entry| entry.date == date)
                    .collect();
                entries.sort_by_key(|entry| {
                    std::cmp::Reverse((entry.started_at.unwrap_or(0), entry.id))
                });
                json!({ "entries": entries.into_iter().map(|entry| self.entry_out(entry)).collect::<Vec<_>>() })
            }
            // No desktop app runs a timer here.
            Resource::Timer => json!({ "timer": null }),
        })
    }

    fn overview(&self, today: Day) -> Value {
        let sum = |invoices: Vec<&Invoice>| {
            json!({
                "count": invoices.len(),
                "openEurCent": invoices.iter().map(|invoice| invoice.open_cent).sum::<i64>(),
            })
        };
        let monday = today.monday();
        json!({
            "invoices": {
                "open": sum(self.open_invoices().collect()),
                "overdue": sum(self.open_invoices().filter(|invoice| invoice.due_date <= today).collect()),
            },
            "time": {
                "todayMinutes": self.minutes_between(today, today),
                "weekMinutes": self.minutes_between(monday, monday.add_days(6)),
            },
            "receipts": { "toRecord": self.receipts_to_record },
        })
    }

    /// Earliest due date first, like the server.
    fn open_invoices(&self) -> impl Iterator<Item = &Invoice> {
        let mut open: Vec<_> = self
            .invoices
            .iter()
            .filter(|invoice| invoice.open_cent > 0)
            .collect();
        open.sort_by_key(|invoice| invoice.due_date);
        open.into_iter()
    }

    fn minutes_between(&self, first: Day, last: Day) -> u32 {
        self.entries
            .iter()
            .filter(|entry| (first..=last).contains(&entry.date))
            .map(|entry| entry.duration_minutes)
            .sum()
    }

    fn customer_name(&self, id: Option<u32>) -> Option<&str> {
        let id = id?;
        self.customers
            .iter()
            .find(|customer| customer.id == id)
            .map(|customer| customer.name.as_str())
    }

    fn invoice_out(&self, invoice: &Invoice, today: Day) -> Value {
        json!({
            "id": invoice.id,
            "number": invoice.number,
            "customerId": invoice.customer_id,
            "customerName": self.customer_name(Some(invoice.customer_id)),
            "status": invoice.status,
            "dueDate": invoice.due_date,
            "overdue": invoice.due_date <= today,
            "currency": "EUR",
            "totalCent": invoice.total_cent,
            "openCent": invoice.open_cent,
            "openEurCent": invoice.open_cent,
        })
    }

    fn project_out(&self, project: &Project) -> Value {
        json!({
            "id": project.id,
            "name": project.name,
            "customerId": project.customer_id,
            "customerName": self.customer_name(project.customer_id),
            "hourlyRateCent": project.hourly_rate_cent,
        })
    }

    fn entry_out(&self, entry: &Entry) -> Value {
        let project = self
            .projects
            .iter()
            .find(|project| project.id == entry.project_id);
        json!({
            "id": entry.id,
            "projectId": entry.project_id,
            "projectName": project.map(|project| project.name.as_str()),
            "customerName": self.customer_name(project.and_then(|project| project.customer_id)),
            "date": entry.date,
            "startedAt": entry.started_at,
            "endedAt": entry.ended_at,
            "durationMinutes": entry.duration_minutes,
            "description": entry.description,
            "status": if entry.billed { "billed" } else { "open" },
        })
    }

    /// Applies an operation as the server's `POST /api/v1/ops` does; a refusal is `Rejected`.
    fn apply(&mut self, request: &Value) -> Result<Value, AppError> {
        let op_id = request["opId"]
            .as_str()
            .ok_or_else(|| refused("Der Vorgang hat keine Kennung."))?;
        if let Some(result) = self.applied.get(op_id) {
            return Ok(result.clone());
        }
        let payload = &request["payload"];
        let result = match request["kind"].as_str() {
            Some("time.create") => self.create_entry(entry_payload(payload)?)?,
            Some("time.update") => self.update_entry(entry_payload(payload)?)?,
            Some("time.delete") => self.delete_entry(payload["id"].as_u64())?,
            Some("timer.stop") => return Err(refused("Dieser Timer läuft nicht mehr.")),
            _ => return Err(refused("Diesen Vorgang kennt die Demo nicht.")),
        };
        self.applied.insert(op_id.to_owned(), result.clone());
        Ok(result)
    }

    fn create_entry(&mut self, payload: EntryPayload) -> Result<Value, AppError> {
        self.check_project(payload.project_id)?;
        let timing = self
            .timing(&payload)?
            .ok_or_else(|| refused("Ein neuer Eintrag braucht eine Dauer oder Beginn und Ende."))?;
        let entry = Entry {
            id: self.entries.iter().map(|entry| entry.id).max().unwrap_or(0) + 1,
            project_id: payload.project_id,
            date: payload.date,
            started_at: timing.started_at,
            ended_at: timing.ended_at,
            duration_minutes: timing.duration_minutes,
            description: payload.description.trim().to_owned(),
            billed: false,
        };
        let result = json!({ "entry": self.entry_out(&entry) });
        self.entries.push(entry);
        Ok(result)
    }

    fn update_entry(&mut self, payload: EntryPayload) -> Result<Value, AppError> {
        let index = self.open_entry(payload.id.map(u64::from))?;
        self.check_project(payload.project_id)?;
        let timing = self.timing(&payload)?;
        let entry = &mut self.entries[index];
        entry.project_id = payload.project_id;
        entry.date = payload.date;
        entry.description = payload.description.trim().to_owned();
        if let Some(timing) = timing {
            entry.started_at = timing.started_at;
            entry.ended_at = timing.ended_at;
            entry.duration_minutes = timing.duration_minutes;
        }
        Ok(json!({ "entry": self.entry_out(&self.entries[index]) }))
    }

    /// An entry that is not there counts as deleted, as on the server.
    fn delete_entry(&mut self, id: Option<u64>) -> Result<Value, AppError> {
        let id = id.ok_or_else(|| refused("Der Eintrag ist unvollständig."))?;
        if self.entries.iter().any(|entry| u64::from(entry.id) == id) {
            let index = self.open_entry(Some(id))?;
            self.entries.remove(index);
        }
        Ok(json!({ "id": id }))
    }

    /// The index of an entry that can still be changed.
    fn open_entry(&self, id: Option<u64>) -> Result<usize, AppError> {
        let index = self
            .entries
            .iter()
            .position(|entry| Some(u64::from(entry.id)) == id)
            .ok_or_else(|| refused(NO_ENTRY))?;
        if self.entries[index].billed {
            return Err(refused(BILLED_ENTRY));
        }
        Ok(index)
    }

    fn check_project(&self, id: u32) -> Result<(), AppError> {
        if self.projects.iter().any(|project| project.id == id) {
            Ok(())
        } else {
            Err(refused("Das Projekt wurde nicht gefunden."))
        }
    }

    /// The timing an operation sets, by the server's rules (`entry-timing.ts`); None keeps it.
    fn timing(&self, payload: &EntryPayload) -> Result<Option<Timing>, AppError> {
        match (payload.minutes, payload.started_at, payload.ended_at) {
            (None, None, None) => Ok(None),
            (Some(minutes), None, None) => {
                if !(1..=MAX_ENTRY_MINUTES).contains(&minutes) {
                    return Err(refused(
                        "Die Dauer muss zwischen 0:01 und 24:00 Stunden liegen.",
                    ));
                }
                Ok(Some(Timing {
                    started_at: None,
                    ended_at: None,
                    duration_minutes: minutes,
                }))
            }
            (None, Some(started_at), Some(ended_at)) => {
                if ended_at <= started_at {
                    return Err(refused("Das Ende muss nach dem Beginn liegen."));
                }
                let offset = self.utc_offset_minutes;
                if day_of(started_at, offset) != payload.date
                    || day_of(ended_at, offset) != payload.date
                {
                    return Err(refused(
                        "Beginn und Ende müssen am Tag des Eintrags liegen.",
                    ));
                }
                // Rounded half up, at least a minute, like the server.
                let seconds = ended_at.saturating_sub(started_at);
                let minutes =
                    (seconds.saturating_add(SECONDS_PER_MINUTE / 2) / SECONDS_PER_MINUTE).max(1);
                Ok(Some(Timing {
                    started_at: Some(started_at),
                    ended_at: Some(ended_at),
                    duration_minutes: u32::try_from(minutes).unwrap_or(u32::MAX),
                }))
            }
            _ => Err(refused("Entweder eine Dauer oder Beginn und Ende angeben.")),
        }
    }

    /// Takes a receipt as the server's `POST /api/v1/receipts` does: it waits in the Eingang.
    fn receive(&mut self, op_id: &str, receipt: &Receipt) -> Value {
        if let Some(result) = self.applied.get(op_id) {
            return result.clone();
        }
        self.receipts_to_record += 1;
        let result = json!({ "name": receipt_name(receipt, self.utc_offset_minutes) });
        self.applied.insert(op_id.to_owned(), result.clone());
        result
    }
}

fn customer_row(customer: &Customer) -> Value {
    json!({
        "id": customer.id,
        "number": customer.number,
        "name": customer.name,
        "city": customer.address.city,
        "email": customer.email,
        "phone": customer.phone,
    })
}

fn entry_payload(payload: &Value) -> Result<EntryPayload, AppError> {
    EntryPayload::deserialize(payload).map_err(|_| refused("Der Eintrag ist unvollständig."))
}

/// The receipt's name as the server gives it, `Handy YYYY-MM-DD hh-mm-ss.ext`.
fn receipt_name(receipt: &Receipt, utc_offset_minutes: i32) -> String {
    let local = local_seconds(
        i64::try_from(receipt.captured_at).unwrap_or(i64::MAX),
        utc_offset_minutes,
    );
    let seconds = local.rem_euclid(SECONDS_PER_DAY);
    format!(
        "Handy {} {:02}-{:02}-{:02}.{}",
        Day::from_unix_days(local.div_euclid(SECONDS_PER_DAY)),
        seconds / 3600,
        seconds / 60 % 60,
        seconds % 60,
        receipt.ext,
    )
}

/// The calendar day at `at` (Unix seconds) for a phone `utc_offset_minutes` from UTC.
fn day_of(at: i64, utc_offset_minutes: i32) -> Day {
    Day::from_unix_days(local_seconds(at, utc_offset_minutes).div_euclid(SECONDS_PER_DAY))
}

/// `at` moved by the offset; saturating, since the values come from the webview.
fn local_seconds(at: i64, utc_offset_minutes: i32) -> i64 {
    at.saturating_add(i64::from(utc_offset_minutes) * SECONDS_PER_MINUTE)
}

/// Midnight of `day` on the phone, in Unix seconds.
fn start_of(day: Day, utc_offset_minutes: i32) -> i64 {
    day.unix_days() * SECONDS_PER_DAY - i64::from(utc_offset_minutes) * SECONDS_PER_MINUTE
}

fn refused(message: &str) -> AppError {
    AppError::new(ErrorCode::Rejected, message)
}

fn path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    Ok(files::data_dir(app)?.join(FILE))
}

/// Whether the demo runs. Only on a phone without a pairing: pairing and unpairing remove it.
pub fn is_active<R: Runtime>(app: &AppHandle<R>) -> Result<bool, AppError> {
    path(app)?.try_exists().map_err(storage_error)
}

/// Begins the demo with fresh sample data.
pub async fn start<R: Runtime>(
    app: &AppHandle<R>,
    utc_offset_minutes: i32,
) -> Result<(), AppError> {
    check_offset(utc_offset_minutes)?;
    let lock = app.state::<DemoLock>();
    let _demo = lock.0.lock().await;
    let today = day_of(files::now() as i64, utc_offset_minutes);
    store(app, &Demo::seed(today, utc_offset_minutes))
}

/// Follows the phone's offset from UTC (summer time, travel); a phone without the demo ignores it.
#[tauri::command]
pub async fn demo_time_zone<R: Runtime>(
    app: AppHandle<R>,
    utc_offset_minutes: i32,
) -> Result<(), AppError> {
    check_offset(utc_offset_minutes)?;
    let lock = app.state::<DemoLock>();
    let _demo = lock.0.lock().await;
    if !is_active(&app)? {
        return Ok(());
    }
    let mut demo = load(&app)?;
    if demo.utc_offset_minutes != utc_offset_minutes {
        demo.utc_offset_minutes = utc_offset_minutes;
        store(&app, &demo)?;
    }
    Ok(())
}

fn check_offset(utc_offset_minutes: i32) -> Result<(), AppError> {
    if (-MAX_UTC_OFFSET..=MAX_UTC_OFFSET).contains(&utc_offset_minutes) {
        Ok(())
    } else {
        Err(AppError::new(
            ErrorCode::InvalidInput,
            "Die Zeitzone des Telefons ist unbekannt.",
        ))
    }
}

/// Ends the demo; with the sample data goes what was recorded in it.
pub async fn remove<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    let lock = app.state::<DemoLock>();
    let _demo = lock.0.lock().await;
    remove_durably(&path(app)?).map_err(storage_error)
}

/// The demo's answer to a reading.
pub async fn reply<R: Runtime>(app: &AppHandle<R>, resource: Resource) -> Result<Value, AppError> {
    let lock = app.state::<DemoLock>();
    let _demo = lock.0.lock().await;
    let demo = load(app)?;
    demo.reply(resource, demo.today(files::now()))
}

/// Applies an operation of the app, once per opId.
pub async fn apply<R: Runtime>(app: &AppHandle<R>, request: &Value) -> Result<Value, AppError> {
    change(app, |demo| demo.apply(request)).await
}

/// Takes a receipt; its bytes go nowhere.
pub async fn receive<R: Runtime>(
    app: &AppHandle<R>,
    op_id: &str,
    receipt: &Receipt,
) -> Result<Value, AppError> {
    change(app, |demo| Ok(demo.receive(op_id, receipt))).await
}

async fn change<R: Runtime>(
    app: &AppHandle<R>,
    apply: impl FnOnce(&mut Demo) -> Result<Value, AppError>,
) -> Result<Value, AppError> {
    let lock = app.state::<DemoLock>();
    let _demo = lock.0.lock().await;
    let mut demo = load(app)?;
    let result = apply(&mut demo)?;
    store(app, &demo)?;
    Ok(result)
}

fn load<R: Runtime>(app: &AppHandle<R>) -> Result<Demo, AppError> {
    let bytes = match fs::read(path(app)?) {
        Ok(bytes) => bytes,
        // Ended meanwhile, by unpairing.
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Err(AppError::new(ErrorCode::NotPaired, "Die Demo ist beendet."));
        }
        Err(error) => return Err(storage_error(error)),
    };
    serde_json::from_slice(&bytes).map_err(|_| {
        AppError::new(
            ErrorCode::Storage,
            "Die Beispieldaten lassen sich nicht lesen. Bitte die Demo beenden und neu starten.",
        )
    })
}

fn store<R: Runtime>(app: &AppHandle<R>, demo: &Demo) -> Result<(), AppError> {
    let bytes = serde_json::to_vec(demo).expect("the demo serialises");
    let path = path(app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(storage_error)?;
    }
    write_atomically(&path, &bytes).map_err(storage_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The demo's replies, held next to the server's own in `server/src/mobile-read.test.ts`, which
    /// checks that the server answers with the same fields.
    const REPLIES: &str = include_str!("../tests/fixtures/demo-replies.json");
    const OFFSET: i32 = 60;

    fn today() -> Day {
        Day::parse("2026-12-06").unwrap()
    }

    fn demo() -> Demo {
        Demo::seed(today(), OFFSET)
    }

    fn create(op_id: &str, payload: Value) -> Value {
        json!({ "opId": op_id, "kind": "time.create", "payload": payload })
    }

    fn overview(demo: &Demo) -> Value {
        demo.reply(Resource::Overview, today()).unwrap()
    }

    #[test]
    fn replies_match_the_shared_fixture() {
        let demo = demo();
        let reply = |resource| demo.reply(resource, today()).unwrap();
        let produced = json!({
            "overview": reply(Resource::Overview),
            "customers": reply(Resource::Customers),
            "customer": reply(Resource::Customer { id: 1 }),
            "invoices": reply(Resource::Invoices { filter: InvoiceFilter::Open }),
            "projects": reply(Resource::Projects),
            "timeEntries": reply(Resource::Day { date: today().add_days(-1) }),
        });
        let fixture: Value = serde_json::from_str(REPLIES).unwrap();
        assert_eq!(
            produced,
            fixture,
            "{}",
            serde_json::to_string_pretty(&produced).unwrap()
        );
    }

    #[test]
    fn sums_invoices_time_and_receipts() {
        let overview = overview(&demo());
        assert_eq!(
            overview["invoices"]["open"],
            json!({ "count": 3, "openEurCent": 334_350 })
        );
        assert_eq!(
            overview["invoices"]["overdue"],
            json!({ "count": 1, "openEurCent": 107_100 })
        );
        // 2026-12-06 is a Sunday: the week holds every seeded entry.
        assert_eq!(
            overview["time"],
            json!({ "todayMinutes": 45, "weekMinutes": 345 })
        );
        assert_eq!(overview["receipts"]["toRecord"], 2);
    }

    #[test]
    fn filters_overdue_invoices_and_unknown_customers() {
        let demo = demo();
        let overdue = demo
            .reply(
                Resource::Invoices {
                    filter: InvoiceFilter::Overdue,
                },
                today(),
            )
            .unwrap();
        assert_eq!(overdue["invoices"].as_array().unwrap().len(), 1);
        assert_eq!(overdue["invoices"][0]["overdue"], true);
        let missing = demo
            .reply(Resource::Customer { id: 99 }, today())
            .unwrap_err();
        assert_eq!(missing.code, ErrorCode::NotFound);
    }

    #[test]
    fn records_an_entry_once_per_operation() {
        let mut demo = demo();
        let request = create(
            "op-1",
            json!({ "projectId": 1, "date": "2026-12-06", "minutes": 30, "description": " Texte " }),
        );

        let first = demo.apply(&request).unwrap();
        let again = demo.apply(&request).unwrap();

        assert_eq!(first, again);
        assert_eq!(first["entry"]["description"], "Texte");
        assert_eq!(first["entry"]["customerName"], "Bäckerei Sommer GmbH");
        assert_eq!(overview(&demo)["time"]["todayMinutes"], 75);
        let day = demo
            .reply(Resource::Day { date: today() }, today())
            .unwrap();
        assert_eq!(day["entries"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn checks_a_range_against_the_phones_day() {
        let mut demo = demo();
        let nine = start_of(today(), OFFSET) + 9 * 3600;
        let entry = demo
            .apply(&create(
                "range",
                json!({ "projectId": 2, "date": "2026-12-06", "startedAt": nine, "endedAt": nine + 89 * 60 + 30 }),
            ))
            .unwrap();
        assert_eq!(entry["entry"]["durationMinutes"], 90);

        let late = start_of(today(), OFFSET) + 23 * 3600;
        let crossing = demo
            .apply(&create(
                "crossing",
                json!({ "projectId": 2, "date": "2026-12-06", "startedAt": late, "endedAt": late + 2 * 3600 }),
            ))
            .unwrap_err();
        assert_eq!(crossing.code, ErrorCode::Rejected);
    }

    #[test]
    fn refuses_what_the_server_refuses() {
        let mut demo = demo();
        for (request, message) in [
            (
                create(
                    "p",
                    json!({ "projectId": 9, "date": "2026-12-06", "minutes": 5 }),
                ),
                "Das Projekt wurde nicht gefunden.",
            ),
            (
                create("t", json!({ "projectId": 1, "date": "2026-12-06" })),
                "Ein neuer Eintrag braucht eine Dauer oder Beginn und Ende.",
            ),
            (
                create(
                    "d",
                    json!({ "projectId": 1, "date": "2026-12-06", "minutes": 0 }),
                ),
                "Die Dauer muss zwischen 0:01 und 24:00 Stunden liegen.",
            ),
            (
                json!({ "opId": "b", "kind": "time.delete", "payload": { "id": 1 } }),
                BILLED_ENTRY,
            ),
            (
                json!({ "opId": "s", "kind": "timer.stop", "payload": { "id": 1 } }),
                "Dieser Timer läuft nicht mehr.",
            ),
        ] {
            let error = demo.apply(&request).unwrap_err();
            assert_eq!(error, refused(message));
        }
        assert!(demo.applied.is_empty());
    }

    #[test]
    fn changes_an_entry_and_keeps_its_clock_range() {
        let mut demo = demo();
        let update = json!({
            "opId": "u",
            "kind": "time.update",
            "payload": { "id": 4, "projectId": 1, "date": "2026-12-05", "description": "Neu" },
        });

        let changed = demo.apply(&update).unwrap();

        assert_eq!(changed["entry"]["projectName"], "Website-Relaunch");
        assert_eq!(changed["entry"]["durationMinutes"], 90);
        assert!(changed["entry"]["startedAt"].is_i64());
        let deleted = demo
            .apply(&json!({ "opId": "x", "kind": "time.delete", "payload": { "id": 4 } }))
            .unwrap();
        assert_eq!(deleted, json!({ "id": 4 }));
    }

    #[test]
    fn counts_a_receipt_once_and_names_it_like_the_server() {
        let mut demo = demo();
        let receipt = Receipt {
            ext: "jpg".into(),
            size: 1,
            // 2026-12-06 11:05:09 UTC, 12:05:09 on the phone
            captured_at: 1_796_555_109,
        };

        let first = demo.receive("r", &receipt);
        demo.receive("r", &receipt);

        assert_eq!(first, json!({ "name": "Handy 2026-12-06 12-05-09.jpg" }));
        assert_eq!(overview(&demo)["receipts"]["toRecord"], 3);
    }

    #[test]
    fn counts_an_invoice_due_today_as_overdue() {
        let mut demo = demo();
        demo.invoices[2].due_date = today();
        let overdue = demo
            .reply(
                Resource::Invoices {
                    filter: InvoiceFilter::Overdue,
                },
                today(),
            )
            .unwrap();
        assert_eq!(overdue["invoices"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn orders_like_the_server() {
        let mut demo = demo();
        demo.apply(&create(
            "late",
            json!({ "projectId": 1, "date": "2026-12-05", "minutes": 5 }),
        ))
        .unwrap();
        let day = demo
            .reply(
                Resource::Day {
                    date: today().add_days(-1),
                },
                today(),
            )
            .unwrap();
        let ids: Vec<_> = day["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["id"].clone())
            .collect();
        // The range entry by its start first, then the others latest first.
        assert_eq!(ids, [json!(4), json!(6), json!(3)]);

        let customers = demo.reply(Resource::Customers, today()).unwrap();
        assert_eq!(customers["customers"][0]["name"], "Atelier Nordlicht");
        let projects = demo.reply(Resource::Projects, today()).unwrap();
        assert_eq!(projects["projects"][0]["customerName"], "Atelier Nordlicht");
    }

    #[test]
    fn deletes_a_missing_entry_as_done() {
        let mut demo = demo();
        let reply = demo
            .apply(&json!({ "opId": "gone", "kind": "time.delete", "payload": { "id": 99 } }))
            .unwrap();
        assert_eq!(reply, json!({ "id": 99 }));
    }

    #[test]
    fn tells_the_day_in_the_phones_zone() {
        let midnight = start_of(today(), OFFSET);
        assert_eq!(day_of(midnight, OFFSET), today());
        assert_eq!(day_of(midnight - 1, OFFSET), today().add_days(-1));
        assert_eq!(demo().today(midnight as u64 + 60), today());
    }
}
