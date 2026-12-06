//! A calendar day as the Mobile API writes it, `YYYY-MM-DD`; checked where it enters from the webview.

use std::fmt;

use serde::de::{self, Deserializer};
use serde::{Deserialize, Serialize, Serializer};

/// Ordered by date: the fields compare year first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Day {
    year: u16,
    month: u8,
    day: u8,
}

impl Day {
    pub fn parse(text: &str) -> Option<Self> {
        let mut parts = text.split('-');
        let (year, month, day) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() || year.len() != 4 || month.len() != 2 || day.len() != 2 {
            return None;
        }
        let digits = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
        if !digits(year) || !digits(month) || !digits(day) {
            return None;
        }
        let candidate = Self {
            year: year.parse().ok()?,
            month: month.parse().ok()?,
            day: day.parse().ok()?,
        };
        let valid = (1..=12).contains(&candidate.month)
            && (1..=candidate.days_in_month()).contains(&candidate.day);
        valid.then_some(candidate)
    }

    /// The day `days` after 1970-01-01 (Howard Hinnant's `civil_from_days`).
    pub fn from_unix_days(days: i64) -> Self {
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let day_of_era = z.rem_euclid(146_097);
        let year_of_era =
            (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let shifted_month = (5 * day_of_year + 2) / 153;
        let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
        let month = if shifted_month < 10 {
            shifted_month + 3
        } else {
            shifted_month - 9
        };
        let year = year_of_era + era * 400 + i64::from(month <= 2);
        Self {
            year: year as u16,
            month: month as u8,
            day: day as u8,
        }
    }

    /// Days since 1970-01-01 (Howard Hinnant's `days_from_civil`).
    pub fn unix_days(self) -> i64 {
        let year = i64::from(self.year) - i64::from(self.month <= 2);
        let era = year.div_euclid(400);
        let year_of_era = year.rem_euclid(400);
        let month = i64::from(self.month);
        let shifted_month = if month > 2 { month - 3 } else { month + 9 };
        let day_of_year = (153 * shifted_month + 2) / 5 + i64::from(self.day) - 1;
        let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
        era * 146_097 + day_of_era - 719_468
    }

    pub fn add_days(self, days: i64) -> Self {
        Self::from_unix_days(self.unix_days() + days)
    }

    /// The Monday of the day's week; 1970-01-01 was a Thursday.
    pub fn monday(self) -> Self {
        let days = self.unix_days();
        Self::from_unix_days(days - (days + 3).rem_euclid(7))
    }

    pub fn year(self) -> u16 {
        self.year
    }

    fn days_in_month(self) -> u8 {
        match self.month {
            2 if self.is_leap_year() => 29,
            2 => 28,
            4 | 6 | 9 | 11 => 30,
            _ => 31,
        }
    }

    fn is_leap_year(self) -> bool {
        let year = self.year;
        year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400))
    }
}

impl fmt::Display for Day {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:04}-{:02}-{:02}", self.year, self.month, self.day)
    }
}

impl Serialize for Day {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for Day {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Self::parse(&text).ok_or_else(|| de::Error::custom("ein Kalendertag im Format JJJJ-MM-TT"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_writes_calendar_days() {
        let day = Day::parse("2026-12-06").unwrap();
        assert_eq!(day.to_string(), "2026-12-06");
        assert_eq!(Day::parse("2028-02-29").unwrap().to_string(), "2028-02-29");
    }

    #[test]
    fn counts_days_from_1970() {
        for (text, days) in [
            ("1970-01-01", 0),
            ("2000-03-01", 11_017),
            ("2026-12-06", 20_793),
            ("2028-02-29", 21_243),
        ] {
            let day = Day::parse(text).unwrap();
            assert_eq!(day.unix_days(), days, "{text}");
            assert_eq!(Day::from_unix_days(days), day, "{text}");
        }
        let new_year = Day::parse("2026-12-31").unwrap().add_days(1);
        assert_eq!(new_year.to_string(), "2027-01-01");
        assert!(Day::parse("2026-12-06").unwrap() < new_year);
    }

    #[test]
    fn finds_the_monday() {
        let monday = Day::parse("2026-11-30").unwrap();
        assert_eq!(Day::parse("2026-12-06").unwrap().monday(), monday);
        assert_eq!(monday.monday(), monday);
        assert_eq!(
            Day::parse("2027-01-01").unwrap().monday().to_string(),
            "2026-12-28"
        );
    }

    #[test]
    fn rejects_what_is_no_day() {
        for text in [
            "2026-02-29",
            "2100-02-29",
            "2026-13-01",
            "2026-04-31",
            "2026-00-10",
            "2026-1-01",
            "26-01-01",
            "2026-01-01/../x",
            "2026-01-+1",
            "",
        ] {
            assert_eq!(Day::parse(text), None, "{text}");
        }
    }
}
