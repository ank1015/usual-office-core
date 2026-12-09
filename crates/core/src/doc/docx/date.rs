use usual_ooxml::date::{civil_from_days, days_from_civil, validated_days};

const FIRST_DAY: i32 = days_from_civil(1, 1, 1);
const LAST_DAY: i32 = days_from_civil(9999, 12, 31);

/// The day number of a date, or `None` when there is no such date.
pub(crate) fn serial(year: i32, month: i32, day: i32) -> Option<i32> {
    validated_days(year, month, day)
}

/// A UTC timestamp in the year range supported by Word.
pub(crate) struct Moment {
    pub year: i32,
    pub month: i32,
    pub day: i32,
    pub hour: i64,
    pub minute: i64,
    pub second: i64,
    pub sub: i64,
}

pub(crate) fn moment(ms: f64) -> Option<Moment> {
    let ms = ms.round();
    if !ms.is_finite()
        || ms < f64::from(FIRST_DAY) * 86_400_000.0
        || ms >= f64::from(LAST_DAY + 1) * 86_400_000.0
    {
        return None;
    }
    let ms = ms as i64;
    let (year, month, day) = civil_from_days(ms.div_euclid(86_400_000) as i32);
    let time = ms.rem_euclid(86_400_000);
    Some(Moment {
        year,
        month,
        day,
        hour: time / 3_600_000,
        minute: time / 60_000 % 60,
        second: time / 1000 % 60,
        sub: time % 1000,
    })
}
