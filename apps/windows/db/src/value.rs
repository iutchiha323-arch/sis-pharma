//! JSON <-> SQLite values. The page speaks JSON; `@sis/db` uses only `string | number | null` (`SqlValue`).
//! Nothing is converted silently: what cannot be given back without loss is refused.
use crate::error::DbError;
use rusqlite::types::{Value as SqlValue, ValueRef};
use serde_json::{Number, Value};

/// The largest integer a JavaScript number holds exactly (2^53 - 1).
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// A parameter from the page. Only null, a string or a finite number is accepted (no boolean, array or object).
pub(crate) fn param_of(value: &Value) -> Result<SqlValue, DbError> {
    match value {
        Value::Null => Ok(SqlValue::Null),
        Value::String(text) => Ok(SqlValue::Text(text.clone())),
        Value::Number(number) => {
            if let Some(integer) = number.as_i64() {
                Ok(SqlValue::Integer(integer))
            } else if number.is_u64() {
                Err(DbError::InvalidParameter) // above i64::MAX: SQLite cannot keep it as an integer, and a real would lose digits
            } else {
                match number.as_f64() {
                    Some(real) if real.is_finite() => Ok(SqlValue::Real(real)),
                    _ => Err(DbError::InvalidParameter),
                }
            }
        }
        _ => Err(DbError::InvalidParameter),
    }
}

/// A result value for the page.
pub(crate) fn json_of(value: ValueRef<'_>) -> Result<Value, DbError> {
    match value {
        ValueRef::Null => Ok(Value::Null),
        ValueRef::Integer(integer) => {
            if integer > MAX_SAFE_INTEGER || integer < -MAX_SAFE_INTEGER {
                Err(DbError::UnsupportedValue) // the page would round it
            } else {
                Ok(Value::Number(Number::from(integer)))
            }
        }
        ValueRef::Real(real) => Number::from_f64(real).map(Value::Number).ok_or(DbError::UnsupportedValue),
        ValueRef::Text(bytes) => match std::str::from_utf8(bytes) {
            Ok(text) => Ok(Value::String(text.to_string())),
            Err(_) => Err(DbError::UnsupportedValue),
        },
        ValueRef::Blob(_) => Err(DbError::UnsupportedValue),
    }
}
