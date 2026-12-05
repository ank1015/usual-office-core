//! Dates as Sheets keeps them: a number of days, day 0 being 30 December 1899, with the time of
//! day as its fraction. Dates before it are negative. The calendar is the Gregorian one,
//! throughout.

/// The days from 1 January 1970 to a date (Howard Hinnant's algorithm), any year.
const fn days_from_civil(year: i32, month: i32, day: i32) -> i32 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Day 0's distance from 1 January 1970.
const EPOCH: i32 = days_from_civil(1899, 12, 30);
/// The first and last days shown as dates: years 1 to 9999. Other numbers show as numbers.
const FIRST_DAY: i32 = days_from_civil(1, 1, 1) - EPOCH;
const LAST_DAY: i32 = days_from_civil(9999, 12, 31) - EPOCH;

/// The day number of a date, or `None` when there is no such date.
pub(crate) fn serial(year: i32, month: i32, day: i32) -> Option<i32> {
    if !(1..=9999).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    if day < 1 || day > days_in_month(year, month) {
        return None;
    }
    Some(days_from_civil(year, month, day) - EPOCH)
}

fn days_in_month(year: i32, month: i32) -> i32 {
    match month {
        2 if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// The year, month and day of a date's day number (its time left out), the years kept to 1 to
/// 9999.
pub(crate) fn date_of(serial: f64) -> (i32, i32, i32) {
    let day = serial
        .floor()
        .clamp(f64::from(FIRST_DAY), f64::from(LAST_DAY));
    #[allow(clippy::cast_possible_truncation)]
    civil(day as i32)
}

/// The day so many months after (or before) a day, as `EDATE`: the same day of the month, or
/// the month's last when it is shorter.
pub(crate) fn months_after(serial: f64, months: i32) -> f64 {
    let (year, month, day) = date_of(serial);
    let index = year * 12 + month - 1 + months;
    let (year, month) = (index.div_euclid(12), index.rem_euclid(12) + 1);
    let year = year.clamp(1, 9999);
    let day = day.min(days_in_month(year, month));
    self::serial(year, month, day).map_or(serial.floor(), f64::from)
}

/// A day number's year, month and day.
fn civil(day: i32) -> (i32, i32, i32) {
    let z = day + EPOCH + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// A moment, read from a day number to the nearest unit shown (a second, or a tenth, hundredth
/// or thousandth of one).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Moment {
    pub year: i32,
    pub month: i32,
    pub day: i32,
    /// 0 is Sunday.
    pub weekday: i32,
    pub hour: i64,
    pub minute: i64,
    pub second: i64,
    /// The fraction of the second, in units of `10^-places`.
    pub sub: i64,
    /// The same, of the elapsed time.
    pub elapsed_sub: i64,
    /// Elapsed time, for `[h]`, `[m]` and `[s]`: whole hours, minutes and seconds, unsigned.
    pub total_hours: i64,
    pub total_minutes: i64,
    pub total_seconds: i64,
    pub negative: bool,
}

/// The moment of a day number, `None` outside years 1 to 9999.
pub(crate) fn moment(serial: f64, places: u32) -> Option<Moment> {
    let scale_u32 = 10_u32.pow(places.min(3));
    let scale = i64::from(scale_u32);
    let per_day = 86_400 * scale;
    let units = (serial * 86_400.0 * f64::from(scale_u32)).round();
    if !units.is_finite() || units.abs() > 1e17 {
        return None;
    }
    let units = units as i64;
    let day = units.div_euclid(per_day);
    if day < i64::from(FIRST_DAY) || day > i64::from(LAST_DAY) {
        return None;
    }
    let day = day as i32;
    let of_day = units.rem_euclid(per_day);
    let (year, month, date) = civil(day);
    let time = of_day / scale;
    let elapsed = units.abs() / scale;
    Some(Moment {
        year,
        month,
        day: date,
        weekday: (day + 6).rem_euclid(7),
        hour: time / 3600,
        minute: time / 60 % 60,
        second: time % 60,
        sub: of_day % scale,
        elapsed_sub: units.abs() % scale,
        total_hours: elapsed / 3600,
        total_minutes: elapsed / 60,
        total_seconds: elapsed,
        negative: units < 0,
    })
}

pub(crate) const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

pub(crate) const WEEKDAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_numbers_count_from_30_december_1899() {
        assert_eq!(serial(1899, 12, 30), Some(0));
        assert_eq!(serial(1899, 12, 31), Some(1));
        assert_eq!(serial(1900, 1, 1), Some(2));
        // No 29 February 1900, unlike Excel's 1900 calendar.
        assert_eq!(serial(1900, 2, 29), None);
        assert_eq!(serial(1900, 3, 1), Some(61));
        assert_eq!(serial(2008, 9, 26), Some(39_717));
        assert_eq!(serial(2027, 1, 2), Some(46_389));
        assert_eq!(serial(1899, 12, 29), Some(-1));
        assert_eq!(serial(2024, 2, 29), Some(45_351));
        assert_eq!(serial(2023, 2, 29), None);
        assert_eq!(serial(2027, 13, 1), None);
        assert_eq!(serial(2027, 4, 31), None);
        assert_eq!(serial(0, 1, 1), None);
    }

    #[test]
    fn moments_go_back_to_dates_and_times() {
        let m = moment(39_717.0 + (15.0 * 3600.0 + 59.0 * 60.0) / 86_400.0, 0).unwrap();
        assert_eq!((m.year, m.month, m.day), (2008, 9, 26));
        assert_eq!((m.hour, m.minute, m.second), (15, 59, 0));
        assert_eq!(WEEKDAYS[usize::try_from(m.weekday).unwrap()], "Friday");
        let m = moment(-1.25, 0).unwrap();
        assert_eq!((m.year, m.month, m.day, m.hour), (1899, 12, 28, 18));
        assert!(m.negative);
        assert_eq!(m.total_hours, 30);
        // Rounded to the second: 23:59:59.6 is the next day.
        let m = moment(0.999_995_4, 0).unwrap();
        assert_eq!((m.day, m.hour, m.minute, m.second), (31, 0, 0, 0));
        let m = moment(0.5 + 0.25 / 86_400.0, 2).unwrap();
        assert_eq!((m.hour, m.second, m.sub), (12, 0, 25));
        assert_eq!(moment(1e10, 0), None);
        assert_eq!(moment(f64::NAN, 0), None);
    }
}
