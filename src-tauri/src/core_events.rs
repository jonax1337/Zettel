//! The change feed of a connected desktop app (plan 5.10). The webview cannot reach the server itself
//! (the certificate is pinned here, the token stays in the key store), so this polls the server's
//! `GET /api/core/events` and hands each answer's topics to the webview as the event
//! `core-server-changes`; the pages reload what they show of them. A failed poll is tried again
//! after a pause that grows up to a minute; a refusal (unknown or locked device) and unpairing end
//! the loop. One loop runs at a time. After a refusal it starts again only once the server takes the
//! device again (pairing, a core call that went through), and goes on from the cursor the last one
//! ended with.

use std::future::Future;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::async_runtime::{self, JoinHandle};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::core_server::{Changes, CoreServer, PollFailure};

/// The event the webview listens to (`src/lib/device/server-changes.ts`).
const CHANGES_EVENT: &str = "core-server-changes";
const FIRST_RETRY: Duration = Duration::from_secs(1);
const LAST_RETRY: Duration = Duration::from_secs(60);
/// A server that answers at once again and again (it is closing, or misbehaves) is asked at most this often.
const MIN_POLL_INTERVAL: Duration = Duration::from_secs(1);

/// What the webview gets: topics, never a record or the token.
#[derive(Clone, Serialize)]
struct ChangesPayload {
    topics: Vec<String>,
}

/// Whether the loop that follows the paired server's changes runs, and the cursor the last one ended with.
#[derive(Default)]
pub struct CoreEvents {
    feed: Mutex<Feed>,
    cursor: Arc<Mutex<Option<String>>>,
}

#[derive(Default)]
enum Feed {
    /// Nothing asked to follow the server: the app works locally.
    #[default]
    Unwatched,
    Running(JoinHandle<()>),
    /// The server refused the device, or the app was unpaired. Asking again would only collect failed
    /// attempts at the server's limit, so the loop waits for a sign that the server takes the device
    /// again: a pairing or a core call that went through (`resume`).
    Halted,
}

impl CoreEvents {
    /// Starts the loop `spawn` gives unless one runs already (a reloaded webview asks again) or the
    /// server refused it.
    pub(crate) fn start(&self, spawn: impl FnOnce() -> JoinHandle<()>) {
        let mut feed = self.feed();
        match &*feed {
            Feed::Halted => {}
            Feed::Running(task) if !task.inner().is_finished() => {}
            _ => *feed = Feed::Running(spawn()),
        }
    }

    /// Starts a halted loop again; does nothing while one runs or when nothing asked to follow.
    fn resume(&self, spawn: impl FnOnce() -> JoinHandle<()>) {
        let mut feed = self.feed();
        if matches!(*feed, Feed::Halted) {
            *feed = Feed::Running(spawn());
        }
    }

    /// The loop ended on a refusal.
    fn halt(&self) {
        let mut feed = self.feed();
        if matches!(*feed, Feed::Running(_)) {
            *feed = Feed::Halted;
        }
    }

    /// Ends the loop on unpairing; pairing again resumes it.
    pub(crate) fn stop(&self) {
        let mut feed = self.feed();
        if let Feed::Running(task) = &*feed {
            task.abort();
            *feed = Feed::Halted;
        }
    }

    fn feed(&self) -> MutexGuard<'_, Feed> {
        self.feed.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(test)]
    pub(crate) fn is_running(&self) -> bool {
        matches!(&*self.feed(), Feed::Running(task) if !task.inner().is_finished())
    }
}

/// Follows the paired server's changes until it refuses or the app is unpaired. Each poll takes the
/// pairing as it is then, so after pairing anew it follows the new server.
#[tauri::command]
pub fn watch_core_server<R: Runtime>(app: AppHandle<R>, events: State<'_, CoreEvents>) {
    events.start(|| spawn_follow(app));
}

/// After a pairing or a core call that went through: follows the server again if it had refused.
pub(crate) fn resume_following<R: Runtime>(app: &AppHandle<R>) {
    app.state::<CoreEvents>()
        .resume(|| spawn_follow(app.clone()));
}

fn spawn_follow<R: Runtime>(app: AppHandle<R>) -> JoinHandle<()> {
    async_runtime::spawn(async move {
        let poll = |after: Option<String>| {
            let app = app.clone();
            async move {
                let server = app.state::<CoreServer>();
                // Not paired (any more), or no key store: nothing to follow.
                let client = server
                    .client(&app)
                    .await
                    .map_err(|_| PollFailure::Refused)?;
                client.changes(after.as_deref()).await
            }
        };
        let emit = |topics: Vec<String>| {
            if let Err(e) = app.emit(CHANGES_EVENT, ChangesPayload { topics }) {
                eprintln!("[core-events] could not hand changes to the webview: {e}");
            }
        };
        let events = app.state::<CoreEvents>();
        follow(&events.cursor, poll, emit, &Tokio).await;
        events.halt();
    })
}

/// The time the loop goes by: the real one in the app, a fake one in the tests.
trait Clock {
    fn now(&self) -> Instant;
    fn sleep(&self, wait: Duration) -> impl Future<Output = ()> + Send;
}

struct Tokio;

impl Clock for Tokio {
    fn now(&self) -> Instant {
        Instant::now()
    }

    fn sleep(&self, wait: Duration) -> impl Future<Output = ()> + Send {
        tokio::time::sleep(wait)
    }
}

/// Polls until the server refuses. Hands on the topics of each answer that has any and carries its
/// cursor to the next poll. After a failure it waits (`retry_delay`, or as long as a busy server
/// asks) and tries again with the same cursor, so changes made meanwhile still arrive; an answer is
/// followed by the next poll at most once a second (`MIN_POLL_INTERVAL`). Starts from `cursor` and
/// leaves its last one there, so the next loop reports what changed in between.
async fn follow<P, PF>(
    cursor: &Mutex<Option<String>>,
    mut poll: P,
    emit: impl Fn(Vec<String>),
    clock: &impl Clock,
) where
    P: FnMut(Option<String>) -> PF,
    PF: Future<Output = Result<Changes, PollFailure>>,
{
    let mut after = cursor.lock().unwrap_or_else(PoisonError::into_inner).take();
    let mut failures = 0;
    loop {
        let asked = clock.now();
        match poll(after.clone()).await {
            Ok(changes) => {
                failures = 0;
                if !changes.topics.is_empty() {
                    emit(changes.topics);
                }
                after = Some(changes.cursor);
                let took = clock.now().saturating_duration_since(asked);
                if took < MIN_POLL_INTERVAL {
                    clock.sleep(MIN_POLL_INTERVAL - took).await;
                }
            }
            Err(PollFailure::Refused) => {
                *cursor.lock().unwrap_or_else(PoisonError::into_inner) = after;
                return;
            }
            // A busy server says how long; within the bounds of our own pauses, so neither none nor hours.
            Err(PollFailure::RetryAfter(wait)) => {
                clock.sleep(wait.clamp(FIRST_RETRY, LAST_RETRY)).await;
                failures += 1;
            }
            Err(PollFailure::Failed) => {
                clock.sleep(retry_delay(failures)).await;
                failures += 1;
            }
        }
    }
}

/// One second after the first failure, twice as long after each further one, at most a minute.
fn retry_delay(failures: u32) -> Duration {
    FIRST_RETRY
        .saturating_mul(2u32.saturating_pow(failures))
        .min(LAST_RETRY)
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::collections::VecDeque;
    use std::future;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    fn changes(cursor: &str, topics: &[&str]) -> Result<Changes, PollFailure> {
        Ok(Changes {
            cursor: cursor.to_owned(),
            topics: topics.iter().map(|topic| (*topic).to_owned()).collect(),
        })
    }

    /// What the loop did with the answers: the cursors it polled with, what it emitted, how long it waited.
    #[derive(Default)]
    struct Run {
        afters: Vec<Option<String>>,
        emitted: Vec<Vec<String>>,
        waits: Vec<Duration>,
    }

    /// How long a poll takes that the server holds until its time is up.
    const HELD: Duration = Duration::from_secs(25);

    /// Time that passes only when the loop sleeps or a poll takes it.
    struct FakeClock {
        now: Cell<Instant>,
        waits: RefCell<Vec<Duration>>,
    }

    impl Clock for FakeClock {
        fn now(&self) -> Instant {
            self.now.get()
        }

        fn sleep(&self, wait: Duration) -> impl Future<Output = ()> + Send {
            self.waits.borrow_mut().push(wait);
            self.now.set(self.now.get() + wait);
            future::ready(())
        }
    }

    fn run(answers: Vec<Result<Changes, PollFailure>>) -> Run {
        run_from(&Mutex::default(), answers)
    }

    fn run_from(cursor: &Mutex<Option<String>>, answers: Vec<Result<Changes, PollFailure>>) -> Run {
        run_taking(HELD, cursor, answers)
    }

    /// Runs the loop over `answers`, each poll taking `each`.
    fn run_taking(
        each: Duration,
        cursor: &Mutex<Option<String>>,
        answers: Vec<Result<Changes, PollFailure>>,
    ) -> Run {
        let answers = RefCell::new(VecDeque::from(answers));
        let afters = RefCell::new(Vec::new());
        let emitted = RefCell::new(Vec::new());
        let clock = FakeClock {
            now: Cell::new(Instant::now()),
            waits: RefCell::default(),
        };
        async_runtime::block_on(follow(
            cursor,
            |after| {
                afters.borrow_mut().push(after);
                clock.now.set(clock.now.get() + each);
                let answer = answers
                    .borrow_mut()
                    .pop_front()
                    .expect("one answer per poll");
                future::ready(answer)
            },
            |topics| emitted.borrow_mut().push(topics),
            &clock,
        ));
        Run {
            afters: afters.into_inner(),
            emitted: emitted.into_inner(),
            waits: clock.waits.into_inner(),
        }
    }

    #[test]
    fn hands_on_the_topics_of_each_answer_and_polls_from_its_cursor() {
        let run = run(vec![
            changes("s.0", &[]),
            changes("s.1", &["invoices"]),
            changes("s.3", &["inbox", "time"]),
            Err(PollFailure::Refused),
        ]);

        assert_eq!(
            run.afters,
            vec![
                None,
                Some("s.0".into()),
                Some("s.1".into()),
                Some("s.3".into())
            ]
        );
        assert_eq!(
            run.emitted,
            vec![
                vec!["invoices".to_owned()],
                vec!["inbox".to_owned(), "time".to_owned()]
            ]
        );
        assert!(run.waits.is_empty());
    }

    #[test]
    fn a_refusal_ends_the_loop_at_once() {
        let run = run(vec![Err(PollFailure::Refused)]);

        assert_eq!(run.afters, vec![None]);
        assert!(run.emitted.is_empty() && run.waits.is_empty());
    }

    #[test]
    fn after_a_failure_it_waits_longer_each_time_and_keeps_its_cursor() {
        let run = run(vec![
            changes("s.0", &[]),
            Err(PollFailure::Failed),
            Err(PollFailure::Failed),
            Err(PollFailure::Failed),
            changes("s.2", &["customers"]),
            Err(PollFailure::Failed),
            Err(PollFailure::RetryAfter(Duration::from_secs(7))),
            Err(PollFailure::Refused),
        ]);

        let secs = |s| Duration::from_secs(s);
        assert_eq!(run.waits, vec![secs(1), secs(2), secs(4), secs(1), secs(7)]);
        assert_eq!(run.afters[1..5], vec![Some("s.0".to_owned()); 4]);
        assert_eq!(run.emitted, vec![vec!["customers".to_owned()]]);
    }

    #[test]
    fn a_busy_server_is_asked_again_after_at_least_a_second_and_at_most_a_minute() {
        let run = run(vec![
            Err(PollFailure::RetryAfter(Duration::ZERO)),
            Err(PollFailure::RetryAfter(Duration::from_secs(3600))),
            Err(PollFailure::Failed),
            Err(PollFailure::Refused),
        ]);

        let secs = Duration::from_secs;
        assert_eq!(run.waits, vec![secs(1), secs(60), secs(4)]);
    }

    #[test]
    fn a_server_that_answers_at_once_is_asked_at_most_once_a_second() {
        let quick = Duration::from_millis(300);
        let run = run_taking(
            quick,
            &Mutex::default(),
            vec![
                changes("s.0", &[]),
                changes("s.0", &[]),
                changes("s.1", &["time"]),
                Err(PollFailure::Refused),
            ],
        );

        assert_eq!(run.waits, vec![MIN_POLL_INTERVAL - quick; 3]);
    }

    #[test]
    fn a_loop_started_again_goes_on_from_where_the_last_one_ended() {
        let cursor = Mutex::default();
        run_from(
            &cursor,
            vec![
                changes("s.0", &[]),
                changes("s.2", &["time"]),
                Err(PollFailure::Refused),
            ],
        );

        let again = run_from(
            &cursor,
            vec![changes("s.5", &["invoices"]), Err(PollFailure::Refused)],
        );

        assert_eq!(
            again.afters,
            vec![Some("s.2".to_owned()), Some("s.5".to_owned())]
        );
        assert_eq!(again.emitted, vec![vec!["invoices".to_owned()]]);
        assert_eq!(*cursor.lock().unwrap(), Some("s.5".to_owned()));
    }

    #[test]
    fn the_pause_after_failures_stops_growing_at_a_minute() {
        assert_eq!(retry_delay(5), Duration::from_secs(32));
        assert_eq!(retry_delay(6), LAST_RETRY);
        assert_eq!(retry_delay(u32::MAX), LAST_RETRY);
    }

    fn counting(
        started: &AtomicUsize,
        task: impl Future<Output = ()> + Send + 'static,
    ) -> JoinHandle<()> {
        started.fetch_add(1, Ordering::SeqCst);
        async_runtime::spawn(task)
    }

    #[test]
    fn one_loop_runs_at_a_time() {
        let events = CoreEvents::default();
        let started = AtomicUsize::new(0);

        events.start(|| counting(&started, future::pending()));
        events.start(|| counting(&started, future::pending()));
        events.resume(|| counting(&started, future::pending()));

        assert_eq!(started.load(Ordering::SeqCst), 1);
        events.stop();
    }

    /// The task of the running loop, to see when it has ended.
    fn running_task(events: &CoreEvents) -> tokio::task::AbortHandle {
        match &*events.feed() {
            Feed::Running(task) => task.inner().abort_handle(),
            _ => panic!("no loop runs"),
        }
    }

    fn until_ended(task: &tokio::task::AbortHandle) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !task.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(1));
        }
        assert!(task.is_finished());
    }

    #[test]
    fn a_refused_loop_starts_again_only_once_the_server_takes_the_device_again() {
        let events = CoreEvents::default();
        let started = AtomicUsize::new(0);
        events.start(|| counting(&started, async {}));
        until_ended(&running_task(&events));
        events.halt();

        events.start(|| counting(&started, future::pending()));
        assert_eq!(started.load(Ordering::SeqCst), 1);

        events.resume(|| counting(&started, future::pending()));
        assert_eq!(started.load(Ordering::SeqCst), 2);
        events.stop();
    }

    #[test]
    fn unpairing_stops_the_loop_until_pairing_resumes_it() {
        let events = CoreEvents::default();
        let started = AtomicUsize::new(0);
        events.start(|| counting(&started, future::pending()));
        let task = running_task(&events);

        events.stop();
        until_ended(&task);
        events.start(|| counting(&started, future::pending()));
        assert_eq!(started.load(Ordering::SeqCst), 1);

        events.resume(|| counting(&started, future::pending()));
        assert_eq!(started.load(Ordering::SeqCst), 2);
        events.stop();
    }

    #[test]
    fn working_locally_nothing_resumes_a_loop() {
        let events = CoreEvents::default();
        let started = AtomicUsize::new(0);

        events.stop();
        events.resume(|| counting(&started, future::pending()));

        assert_eq!(started.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn a_loop_that_ended_without_a_refusal_is_started_again() {
        let events = CoreEvents::default();
        let started = AtomicUsize::new(0);
        events.start(|| counting(&started, async {}));
        until_ended(&running_task(&events));

        events.start(|| counting(&started, async {}));

        assert_eq!(started.load(Ordering::SeqCst), 2);
    }
}
