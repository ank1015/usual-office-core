//! Unit symbols and prefixes are case-sensitive, as in Excel's CONVERT.

use crate::FormulaError as Code;

use super::{Call, Operand, Result, num};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Dimension {
    Mass,
    Length,
    Time,
    Pressure,
    Force,
    Energy,
    Power,
    Magnetism,
    Temperature,
    Volume,
    Area,
    Information,
    Speed,
}
use Dimension::{
    Area, Energy, Force, Information, Length, Magnetism, Mass, Power, Pressure, Speed, Temperature,
    Time, Volume,
};

#[derive(Clone, Copy)]
struct Unit {
    dim: Dimension,
    factor: f64,
    offset: f64,
    prefix_power: i32,
}

fn exact(symbol: &str) -> Option<Unit> {
    let (dim, factor, prefix_power) = match symbol {
        "g" => (Mass, 1.0, 1),
        "sg" => (Mass, 14_593.902_937_206, 0),
        "lbm" => (Mass, 453.592_37, 0),
        "u" => (Mass, 1.660_539_068_92e-24, 1),
        "ozm" => (Mass, 28.349_523_125, 0),
        "grain" => (Mass, 0.064_798_91, 0),
        "cwt" | "shweight" => (Mass, 45_359.237, 0),
        "uk_cwt" | "lcwt" | "hweight" => (Mass, 50_802.345_44, 0),
        "stone" => (Mass, 6_350.293_18, 0),
        "ton" => (Mass, 907_184.74, 0),
        "uk_ton" | "LTON" | "brton" => (Mass, 1_016_046.908_8, 0),
        "m" => (Length, 1.0, 1),
        "mi" => (Length, 1_609.344, 0),
        "Nmi" => (Length, 1_852.0, 0),
        "in" => (Length, 0.0254, 0),
        "ft" => (Length, 0.3048, 0),
        "yd" => (Length, 0.9144, 0),
        "ang" => (Length, 1e-10, 1),
        "ell" => (Length, 1.143, 0),
        "ly" => (Length, 9.460_730_472_580_8e15, 1),
        "parsec" | "pc" => (Length, 3.085_677_581_491_367e16, 1),
        "Picapt" | "Pica" => (Length, 0.0254 / 72.0, 0),
        "pica" => (Length, 0.0254 / 6.0, 0),
        "survey_mi" => (Length, 6336.0 / 3.937, 0),
        "yr" => (Time, 31_557_600.0, 0),
        "day" | "d" => (Time, 86_400.0, 0),
        "hr" => (Time, 3600.0, 0),
        "mn" | "min" => (Time, 60.0, 0),
        "sec" | "s" => (Time, 1.0, 1),
        "Pa" | "p" => (Pressure, 1.0, 1),
        "atm" | "at" => (Pressure, 101_325.0, 1),
        "mmHg" => (Pressure, 133.322_387_415, 1),
        "psi" => (Pressure, 6_894.757_293_168, 0),
        "Torr" => (Pressure, 101_325.0 / 760.0, 1),
        "N" => (Force, 1.0, 1),
        "dyn" | "dy" => (Force, 1e-5, 1),
        "lbf" => (Force, 4.448_221_615_260_5, 0),
        "J" => (Energy, 1.0, 1),
        "e" => (Energy, 1e-7, 1),
        "c" => (Energy, 4.184, 1),
        "cal" => (Energy, 4.1868, 1),
        "eV" | "ev" => (Energy, 1.602_176_634e-19, 1),
        "HPh" | "hh" => (Energy, 2_684_519.537_696_173, 0),
        "Wh" | "wh" => (Energy, 3600.0, 1),
        "flb" => (Energy, 1.355_817_948_331_4, 0),
        "BTU" | "btu" => (Energy, 1_055.055_852_62, 0),
        "HP" | "h" => (Power, 745.699_871_582_270_2, 0),
        "PS" => (Power, 735.498_75, 0),
        "W" | "w" => (Power, 1.0, 1),
        "T" => (Magnetism, 1.0, 1),
        "ga" => (Magnetism, 1e-4, 1),
        "tsp" => (Volume, 0.004_928_921_593_75, 0),
        "tspm" => (Volume, 0.005, 0),
        "tbs" => (Volume, 0.014_786_764_781_25, 0),
        "oz" => (Volume, 0.029_573_529_562_5, 0),
        "cup" => (Volume, 0.236_588_236_5, 0),
        "pt" | "us_pt" => (Volume, 0.473_176_473, 0),
        "uk_pt" => (Volume, 0.568_261_25, 0),
        "qt" => (Volume, 0.946_352_946, 0),
        "uk_qt" => (Volume, 1.136_522_5, 0),
        "gal" => (Volume, 3.785_411_784, 0),
        "uk_gal" => (Volume, 4.546_09, 0),
        "l" | "L" | "lt" => (Volume, 1.0, 1),
        "barrel" => (Volume, 158.987_294_928, 0),
        "bushel" => (Volume, 35.239_070_166_88, 0),
        "GRT" | "regton" => (Volume, 2_831.684_659_2, 0),
        "MTON" => (Volume, 1_132.673_863_68, 0),
        "uk_acre" => (Area, 4_046.856_422_4, 0),
        "us_acre" => (Area, 4_046.872_609_874_252, 0),
        "ar" => (Area, 100.0, 1),
        "ha" => (Area, 10_000.0, 0),
        "Morgen" => (Area, 2500.0, 0),
        "bit" => (Information, 1.0, 1),
        "byte" => (Information, 8.0, 1),
        "admkn" => (Speed, 1853.184 / 3600.0, 0),
        "kn" => (Speed, 1852.0 / 3600.0, 0),
        "m/h" | "m/hr" => (Speed, 1.0 / 3600.0, 1),
        "m/s" | "m/sec" => (Speed, 1.0, 1),
        "mph" => (Speed, 1609.344 / 3600.0, 0),
        _ => return temperature(symbol).or_else(|| geometric(symbol)),
    };
    Some(Unit {
        dim,
        factor,
        offset: 0.0,
        prefix_power,
    })
}

fn temperature(symbol: &str) -> Option<Unit> {
    let (factor, offset, prefix_power) = match symbol {
        "C" | "cel" => (1.0, 0.0, 0),
        "F" | "fah" => (5.0 / 9.0, -32.0, 0),
        "K" | "kel" => (1.0, -273.15, 1),
        "Rank" => (5.0 / 9.0, -491.67, 0),
        "Reau" => (1.25, 0.0, 0),
        _ => return None,
    };
    Some(Unit {
        dim: Temperature,
        factor,
        offset,
        prefix_power,
    })
}

fn geometric(symbol: &str) -> Option<Unit> {
    let (stem, exponent) = match symbol.as_bytes().last()? {
        b'2' => (symbol.strip_suffix('2')?, 2),
        b'3' => (symbol.strip_suffix('3')?, 3),
        _ => return None,
    };
    let stem = stem.strip_suffix('^').unwrap_or(stem);
    let (metric, prefix_power) = match stem {
        "m" => (1.0_f64, exponent),
        "ang" => (1e-10, exponent),
        "ly" => (9.460_730_472_580_8e15, exponent),
        "in" => (0.0254, 0),
        "ft" => (0.3048, 0),
        "yd" => (0.9144, 0),
        "mi" => (1_609.344, 0),
        "Nmi" => (1852.0, 0),
        "Picapt" | "Pica" => (0.0254 / 72.0, 0),
        _ => return None,
    };
    let (dim, multiplier) = if exponent == 2 {
        (Area, 1.0)
    } else {
        (Volume, 1000.0)
    };
    Some(Unit {
        dim,
        factor: metric.powi(exponent) * multiplier,
        offset: 0.0,
        prefix_power,
    })
}

const SI: &[(&str, i32)] = &[
    ("da", 1),
    ("Y", 24),
    ("Z", 21),
    ("E", 18),
    ("P", 15),
    ("T", 12),
    ("G", 9),
    ("M", 6),
    ("k", 3),
    ("h", 2),
    ("e", 1),
    ("d", -1),
    ("c", -2),
    ("m", -3),
    ("u", -6),
    ("n", -9),
    ("p", -12),
    ("f", -15),
    ("a", -18),
    ("z", -21),
    ("y", -24),
];
const BINARY: &[(&str, i32)] = &[
    ("ki", 10),
    ("Mi", 20),
    ("Gi", 30),
    ("Ti", 40),
    ("Pi", 50),
    ("Ei", 60),
    ("Zi", 70),
    ("Yi", 80),
];

fn unit(symbol: &str) -> Option<Unit> {
    exact(symbol).or_else(|| {
        for &(prefix, exp) in BINARY {
            if let Some(inner) = symbol.strip_prefix(prefix).and_then(exact)
                && inner.dim == Information
            {
                return Some(Unit {
                    factor: inner.factor * 2_f64.powi(exp),
                    ..inner
                });
            }
        }
        for &(prefix, exp) in SI {
            if let Some(inner) = symbol.strip_prefix(prefix).and_then(exact)
                && inner.prefix_power > 0
            {
                let multiplier = 10_f64.powi(exp * inner.prefix_power);
                return Some(Unit {
                    factor: inner.factor * multiplier,
                    offset: inner.offset / multiplier,
                    ..inner
                });
            }
        }
        None
    })
}

pub(in crate::formula::functions) fn convert(call: &mut Call) -> Result<Operand> {
    let value = call.num(0)?;
    let from = unit(&call.text(1)?).ok_or(Code::NotAvailable)?;
    let to = unit(&call.text(2)?).ok_or(Code::NotAvailable)?;
    if from.dim != to.dim {
        return Err(Code::NotAvailable);
    }
    if from.dim == Temperature {
        return num((value + from.offset) * (from.factor / to.factor) - to.offset);
    }
    num(value * (from.factor / to.factor))
}
