//! The change feed of a connected desktop app (plan 5.10). The webview cannot reach the server itself
//! (the certificate is pinned here, the token stays in the key store), so this polls the server's
//! `GET /api/core/events` and hands each answer's topics to the webview as the event
//! `core-server-changes`; the pages reload what they show of them. A failed poll is tried again
//! after a pause that grows up to a minute, or as soon as the webview's connection watch finds the
//! link usable again. A refusal of the device (unknown or locked) ends the loop
//! and hands the reason to the webview's connection watch; a feed the server does not offer this app
//! (403, 404, 409) ends it with a line on stderr and leaves the watch alone, since the app's other
//! requests may work; unpairing ends it at once. One loop runs at a time; the webview starts it
//! again once the watch finds the link usable (again), and it goes on from the cursor the last one
//! ended with.

use std::future::{poll_fn, Future};
use std::pin::pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::Poll;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::async_runtime::{self, JoinHandle};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::sync::Notify;

use crate::core_server::{Changes, ConnectionState, CoreServer, PollFailure};

/// The event the webview listens to (`src/lib/device/server-changes.ts`).
const CHANGES_EVENT: &str = "core-server-changes";
/// The connection state of a refused poll, for the webview's connection watch.
const STATE_EVENT: &str = "core-server-state";
const FIRST_RETRY: Duration = Duration::from_secs(1);
const LAST_RETRY: Duration = Duration::from_secs(60);
/// A server that answers at once again and again (it is closing, or misbehaves) is asked at most this often.
const MIN_POLL_INTERVAL: Duration = Duration::from_secs(1);

/// What the webview gets: topics, never a record or the token.
#[derive(Clone, Serialize)]
struct ChangesPayload {
    topics: Vec<String>,
}

/// The loop that follows the paired server's changes, while it runs, the cursor the last one ended
/// with, and the wake that ends its pause after a failure.
#[derive(Default)]
pub struct CoreEvents {
    task: Mutex<Option<JoinHandle<()>>>,
    cursor: Arc<Mutex<Option<String>>>,
    wake: Arc<Notify>,
}

impl CoreEvents {
    /// Starts the loop `spawn` gives. One that runs already and pauses after a failure polls at once
    /// instead: the webview asks for this when its connection watch finds the link usable again.
    pub(crate) fn start(&self, spawn: impl FnOnce() -> JoinHandle<()>) {
        let mut task = self.task();
        if task
            .as_ref()
            .is_some_and(|task| !task.inner().is_finished())
        {
            // Only a pause that has begun: a start while the loop polls says nothing about a failure after it.
            self.wake.notify_waiters();
            return;
        }
        *task = Some(spawn());
    }

    /// Ends the loop on unpairing.
    pub(crate) fn stop(&self) {
        if let Some(task) = self.task().take() {
            task.abort();
        }
    }

    fn task(&self) -> MutexGuard<'_, Option<JoinHandle<()>>> {
        self.task.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(test)]
    pub(crate) fn is_running(&self) -> bool {
        self.task()
            .as_ref()
            .is_some_and(|task| !task.inner().is_finished())
    }
}

/// Follows the paired server's changes until it refuses or the app is unpaired. The webview asks for
/// it each time its connection watch finds the link usable (`src/lib/device/server-changes.ts`), and
/// only then: a locked or unknown device would collect failed attempts at the server's limit with
/// every poll. Each poll takes the pairing as it is then.
#[tauri::command]
pub fn watch_core_server<R: Runtime>(app: AppHandle<R>, events: State<'_, CoreEvents>) {
    events.start(|| spawn_follow(app));
}

fn spawn_follow<R: Runtime>(app: AppHandle<R>) -> JoinHandle<()> {
    async_runtime::spawn(async move {
        let poll = |after: Option<String>| {
            let app = app.clone();
            async move {
                let server = app.state::<CoreServer>();
                // Not paired (any more), or no key store: nothing to follow.
                let client = server.client(&app).await.map_err(|message| {
                    PollFailure::Refused(ConnectionState::without_client(message))
                })?;
                client.changes(after.as_deref()).await
            }
        };
        let emit = |topics: Vec<String>| {
            if let Err(e) = app.emit(CHANGES_EVENT, ChangesPayload { topics }) {
                eprintln!("[core-events] could not hand changes to the webview: {e}");
            }
        };
        let events = app.state::<CoreEvents>();
        let (cursor, wake) = (events.cursor.clone(), events.wake.clone());
        let refused = follow(&cursor, poll, emit, &Tokio, &wake).await;
        // The sidebar shows "gesperrt" (or why else) at once, without asking the server again.
        if let Some(state) = refused {
            if let Err(e) = app.emit(STATE_EVENT, &state) {
                eprintln!("[core-events] could not hand the connection state to the webview: {e}");
            }
        }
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

/// Polls until the server refuses, and returns the connection state of a refused device (none when
/// only the feed is not offered). Hands on the topics of each answer that has any and carries its
/// cursor to the next poll. After a failure it waits (`retry_delay`, or as long as a busy server
/// asks, or until `wake`) and tries again with the same cursor, so changes made meanwhile still
/// arrive; an answer is followed by the next poll at most once a second (`MIN_POLL_INTERVAL`).
/// Starts from `cursor` and leaves its last one there, so the next loop reports what changed in
/// between.
async fn follow<P, PF>(
    cursor: &Mutex<Option<String>>,
    mut poll: P,
    emit: impl Fn(Vec<String>),
    clock: &impl Clock,
    wake: &Notify,
) -> Option<ConnectionState>
where
    P: FnMut(Option<String>) -> PF,
    PF: Future<Output = Result<Changes, PollFailure>>,
{
    let mut after = cursor.lock().unwrap_or_else(PoisonError::into_inner).take();
    let mut failures = 0;
    let refused = loop {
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
            Err(PollFailure::Refused(state)) => break Some(state),
            // The status only: the answer's text could name more than a log line should.
            Err(PollFailure::Unavailable(status)) => {
                eprintln!("[core-events] the server does not offer its change feed to this app ({status}); following it ends until the link is usable again");
                break None;
            }
            // A busy server says how long; within the bounds of our own pauses, so neither none nor hours.
            Err(PollFailure::RetryAfter(wait)) => {
                let wait = wait.clamp(FIRST_RETRY, LAST_RETRY);
                failures = after_pause(failures, pause(clock, wait, wake).await);
            }
            Err(PollFailure::Failed) => {
                failures = after_pause(failures, pause(clock, retry_delay(failures), wake).await);
            }
        }
    };
    *cursor.lock().unwrap_or_else(PoisonError::into_inner) = after;
    refused
}

/// Sleeps `wait` unless `wake` comes first; whether it did.
async fn pause(clock: &impl Clock, wait: Duration, wake: &Notify) -> bool {
    // Created before the sleep begins, so a wake from then on ends it.
    let mut woken = pin!(wake.notified());
    let mut slept = pin!(clock.sleep(wait));
    poll_fn(|cx| match woken.as_mut().poll(cx) {
        Poll::Ready(()) => Poll::Ready(true),
        Poll::Pending => slept.as_mut().poll(cx).map(|()| false),
    })
    .await
}

/// The failures counted after a pause: a wake means the link works again, so the next failure starts
/// the pauses anew, as in a new loop.
fn after_pause(failures: u32, woken: bool) -> u32 {
    if woken {
        0
    } else {
        failures + 1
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

    use reqwest::StatusCode;
    use serde_json::Value;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::{App, Listener};

    use super::*;
    use crate::core_server::tests::{json_response, server_answering};

    fn changes(cursor: &str, topics: &[&str]) -> Result<Changes, PollFailure> {
        Ok(Changes {
            cursor: cursor.to_owned(),
            topics: topics.iter().map(|topic| (*topic).to_owned()).collect(),
        })
    }

    fn refused() -> Result<Changes, PollFailure> {
        Err(PollFailure::Refused(locked()))
    }

    fn locked() -> ConnectionState {
        ConnectionState::Locked {
            message: "gesperrt".to_owned(),
        }
    }

    /// What the loop did with the answers: the cursors it polled with, what it emitted, how long it waited.
    #[derive(Default)]
    struct Run {
        afters: Vec<Option<String>>,
        emitted: Vec<Vec<String>>,
        waits: Vec<Duration>,
        refused: Option<ConnectionState>,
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
        let refused = async_runtime::block_on(follow(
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
            &Notify::new(),
        ));
        Run {
            afters: afters.into_inner(),
            emitted: emitted.into_inner(),
            waits: clock.waits.into_inner(),
            refused,
        }
    }

    #[test]
    fn hands_on_the_topics_of_each_answer_and_polls_from_its_cursor() {
        let run = run(vec![
            changes("s.0", &[]),
            changes("s.1", &["invoices"]),
            changes("s.3", &["inbox", "time"]),
            refused(),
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
        let run = run(vec![refused()]);

        assert_eq!(run.afters, vec![None]);
        assert!(run.emitted.is_empty() && run.waits.is_empty());
        assert_eq!(run.refused, Some(locked()));
    }

    #[test]
    fn a_feed_the_server_does_not_offer_ends_the_loop_without_a_state() {
        let cursor = Mutex::default();
        let run = run_from(
            &cursor,
            vec![
                changes("s.0", &[]),
                Err(PollFailure::Unavailable(StatusCode::FORBIDDEN)),
            ],
        );

        assert_eq!(run.afters, vec![None, Some("s.0".to_owned())]);
        assert!(run.emitted.is_empty() && run.waits.is_empty());
        assert_eq!(run.refused, None);
        assert_eq!(*cursor.lock().unwrap(), Some("s.0".to_owned()));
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
            refused(),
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
            refused(),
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
                refused(),
            ],
        );

        assert_eq!(run.waits, vec![MIN_POLL_INTERVAL - quick; 3]);
    }

    #[test]
    fn a_loop_started_again_goes_on_from_where_the_last_one_ended() {
        let cursor = Mutex::default();
        run_from(
            &cursor,
            vec![changes("s.0", &[]), changes("s.2", &["time"]), refused()],
        );

        let again = run_from(&cursor, vec![changes("s.5", &["invoices"]), refused()]);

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

        assert_eq!(started.load(Ordering::SeqCst), 1);
        events.stop();
    }

    /// The task of the running loop, to see when it has ended.
    fn running_task(events: &CoreEvents) -> tokio::task::AbortHandle {
        events
            .task()
            .as_ref()
            .expect("a loop runs")
            .inner()
            .abort_handle()
    }

    fn until_ended(task: &tokio::task::AbortHandle) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !task.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(1));
        }
        assert!(task.is_finished());
    }

    #[test]
    fn unpairing_stops_the_loop() {
        let events = CoreEvents::default();
        events.start(|| async_runtime::spawn(future::pending()));
        let task = running_task(&events);

        events.stop();

        until_ended(&task);
        assert!(!events.is_running());
    }

    #[test]
    fn a_loop_that_ended_is_started_again() {
        let events = CoreEvents::default();
        let started = AtomicUsize::new(0);
        events.start(|| counting(&started, async {}));
        until_ended(&running_task(&events));

        events.start(|| counting(&started, async {}));

        assert_eq!(started.load(Ordering::SeqCst), 2);
    }

    /// Time that stands still: a pause ends only by a wake. Counts the pauses begun, with their lengths.
    #[derive(Clone)]
    struct Stalled {
        now: Instant,
        waits: Arc<Mutex<Vec<Duration>>>,
    }

    impl Clock for Stalled {
        fn now(&self) -> Instant {
            self.now
        }

        fn sleep(&self, wait: Duration) -> impl Future<Output = ()> + Send {
            self.waits.lock().unwrap().push(wait);
            future::pending()
        }
    }

    impl Stalled {
        fn new() -> Self {
            Self {
                now: Instant::now(),
                waits: Arc::default(),
            }
        }

        fn waits(&self) -> Vec<Duration> {
            self.waits.lock().unwrap().clone()
        }

        fn until_pausing(&self, pauses: usize) {
            let deadline = Instant::now() + Duration::from_secs(5);
            while self.waits().len() < pauses && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(1));
            }
            assert_eq!(self.waits().len(), pauses, "pauses begun");
        }
    }

    /// Starts a loop of `events` on the stalled clock over `answers`; `polled` runs with each poll.
    fn start_stalled(
        events: &CoreEvents,
        clock: &Stalled,
        answers: Vec<Result<Changes, PollFailure>>,
        polled: impl Fn() + Send + Sync + 'static,
    ) {
        let answers = Mutex::new(VecDeque::from(answers));
        let (cursor, wake, clock) = (events.cursor.clone(), events.wake.clone(), clock.clone());
        events.start(|| {
            async_runtime::spawn(async move {
                let poll = |_| {
                    polled();
                    let answer = answers.lock().unwrap().pop_front();
                    future::ready(answer.expect("one answer per poll"))
                };
                follow(&cursor, poll, |_| {}, &clock, &wake).await;
            })
        });
    }

    #[test]
    fn a_start_ends_the_pause_of_a_running_loop_and_the_pauses_begin_anew() {
        let events = CoreEvents::default();
        let clock = Stalled::new();
        let answers = vec![
            Err(PollFailure::Failed),
            Err(PollFailure::RetryAfter(Duration::from_secs(30))),
            Err(PollFailure::Failed),
            refused(),
        ];
        start_stalled(&events, &clock, answers, || {});
        let task = running_task(&events);

        for pauses in 1..=3 {
            clock.until_pausing(pauses);
            events.start(|| unreachable!("the loop still runs"));
        }

        until_ended(&task);
        let secs = Duration::from_secs;
        assert_eq!(clock.waits(), vec![secs(1), secs(30), secs(1)]);
    }

    #[test]
    fn a_start_leaves_the_pause_between_two_answers_alone() {
        let events = CoreEvents::default();
        let clock = Stalled::new();
        start_stalled(&events, &clock, vec![changes("s.0", &[]), refused()], || {});
        let task = running_task(&events);

        clock.until_pausing(1);
        events.start(|| unreachable!("the loop still runs"));
        std::thread::sleep(Duration::from_millis(50));

        assert_eq!(clock.waits(), vec![MIN_POLL_INTERVAL]);
        assert!(!task.is_finished(), "the pause was cut short");
        events.stop();
    }

    #[test]
    fn a_start_while_the_loop_polls_does_not_cut_a_later_pause() {
        let events = Arc::new(CoreEvents::default());
        let clock = Stalled::new();
        let during_poll = events.clone();
        start_stalled(
            &events,
            &clock,
            vec![Err(PollFailure::Failed), refused()],
            move || during_poll.start(|| unreachable!("the loop still runs")),
        );
        let task = running_task(&events);

        clock.until_pausing(1);
        std::thread::sleep(Duration::from_millis(50));

        assert!(!task.is_finished(), "the pause was cut short");
        events.stop();
    }

    fn mock_app(server: CoreServer, identifier: Option<String>) -> App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        if let Some(identifier) = identifier {
            context.config_mut().identifier = identifier;
        }
        mock_builder()
            .manage(server)
            .manage(CoreEvents::default())
            .build(context)
            .unwrap()
    }

    /// Emitted by the test after the loop has ended: what the loop emitted arrives before it.
    const ENDED: &str = "test-loop-ended";

    /// Runs one loop of `app` to its end; the events it emitted, by name and payload.
    fn events_of_one_loop(app: &App<MockRuntime>) -> Vec<(&'static str, Value)> {
        let (sent, received) = std::sync::mpsc::channel();
        for name in [CHANGES_EVENT, STATE_EVENT, ENDED] {
            let sent = sent.clone();
            app.listen_any(name, move |event| {
                let _ = sent.send((name, serde_json::from_str(event.payload()).unwrap()));
            });
        }

        async_runtime::block_on(spawn_follow(app.handle().clone())).unwrap();
        app.emit(ENDED, ()).unwrap();

        let mut events = Vec::new();
        loop {
            let event = received
                .recv_timeout(Duration::from_secs(5))
                .expect("the end of the loop arrives");
            if event.0 == ENDED {
                return events;
            }
            events.push(event);
        }
    }

    #[test]
    fn a_device_the_server_turns_away_hands_its_state_to_the_connection_watch() {
        let app = mock_app(
            server_answering(json_response("401 Unauthorized", "{}")),
            None,
        );

        let events = events_of_one_loop(&app);

        assert_eq!(events.len(), 1, "{events:?}");
        assert_eq!(events[0].0, STATE_EVENT);
        assert_eq!(events[0].1["state"], "unpaired");
    }

    #[test]
    fn a_feed_only_refused_ends_the_loop_without_telling_the_connection_watch() {
        let app = mock_app(server_answering(json_response("403 Forbidden", "{}")), None);

        assert_eq!(events_of_one_loop(&app), vec![]);
    }

    #[test]
    #[ignore = "uses the system's key store"]
    fn an_app_without_a_pairing_hands_its_state_to_the_connection_watch() {
        let service = format!("digital.laux.zettel.test-follow-{}", std::process::id());
        let app = mock_app(CoreServer::default(), Some(service));

        let events = events_of_one_loop(&app);

        assert_eq!(events.len(), 1, "{events:?}");
        assert_eq!(events[0].0, STATE_EVENT);
        assert_eq!(events[0].1["state"], "unpaired");
    }

    #[test]
    fn the_webview_listens_to_the_events_by_these_names() {
        let webview = include_str!("../../src/lib/device/server-changes.ts");
        for (constant, name) in [
            ("CHANGES_EVENT", CHANGES_EVENT),
            ("STATE_EVENT", STATE_EVENT),
        ] {
            let declaration = format!("const {constant} = \"{name}\";");
            assert!(webview.contains(&declaration), "{declaration}");
        }
    }
}
