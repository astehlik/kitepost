//! SQLite for reading and writing Delta Chat backups, compiled from source with the rest of the core.
#![cfg(target_family = "wasm")]

use std::ptr::NonNull;

use js_sys::{Array, BigInt, Object, Reflect, Uint8Array};
use rusqlite::serialize::OwnedData;
use rusqlite::types::{Value, ValueRef};
use rusqlite::{Connection, MAIN_DB, ffi, params_from_iter};
use wasm_bindgen::prelude::*;

/// An in-memory SQLite database.
#[wasm_bindgen]
pub struct Database(Connection);

fn err(e: rusqlite::Error) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
impl Database {
    /// Opens an empty database, or a copy of the SQLite file in `bytes`.
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: Option<Uint8Array>) -> Result<Database, JsError> {
        let mut conn = Connection::open_in_memory().map_err(err)?;
        if let Some(bytes) = bytes {
            let len = bytes.length() as usize;
            // SQLite frees the buffer with the database, so it must come from sqlite3_malloc.
            let ptr = unsafe { ffi::sqlite3_malloc64(len.max(1) as u64) }.cast::<u8>();
            let ptr = NonNull::new(ptr).ok_or_else(|| JsError::new("out of memory"))?;
            let mut data = unsafe { OwnedData::from_raw_nonnull(ptr, len) };
            bytes.copy_to(&mut data);
            conn.deserialize(MAIN_DB, data, false).map_err(err)?;
        }
        Ok(Database(conn))
    }

    /// Runs one or more statements without parameters.
    pub fn exec(&self, sql: &str) -> Result<(), JsError> {
        self.0.execute_batch(sql).map_err(err)
    }

    pub fn run(&self, sql: &str, params: Vec<JsValue>) -> Result<(), JsError> {
        let params = params.iter().map(to_sql).collect::<Result<Vec<_>, _>>()?;
        let mut stmt = self.0.prepare_cached(sql).map_err(err)?;
        stmt.execute(params_from_iter(params)).map_err(err)?;
        Ok(())
    }

    /// Returns the result rows as objects keyed by column name.
    pub fn rows(&self, sql: &str, params: Vec<JsValue>) -> Result<Array, JsError> {
        let params = params.iter().map(to_sql).collect::<Result<Vec<_>, _>>()?;
        let mut stmt = self.0.prepare(sql).map_err(err)?;
        let names: Vec<JsValue> = stmt.column_names().map(JsValue::from).collect();
        let mut rows = stmt.query(params_from_iter(params)).map_err(err)?;
        let out = Array::new();
        while let Some(row) = rows.next().map_err(err)? {
            let obj = Object::new();
            for (i, name) in names.iter().enumerate() {
                Reflect::set(&obj, name, &to_js(row.get_ref(i).map_err(err)?))
                    .map_err(|_| JsError::new("cannot set column"))?;
            }
            out.push(&obj);
        }
        Ok(out)
    }

    /// Returns the database as an SQLite file.
    pub fn export(&mut self) -> Result<Uint8Array, JsError> {
        let data = self.0.serialize(MAIN_DB).map_err(err)?;
        Ok(Uint8Array::from(&data[..]))
    }
}

/// Whole numbers become integers, `Uint8Array` a blob.
fn to_sql(v: &JsValue) -> Result<Value, JsError> {
    if v.is_null() || v.is_undefined() {
        return Ok(Value::Null);
    }
    if let Some(n) = v.as_f64() {
        const MAX_SAFE: f64 = 9_007_199_254_740_991.0;
        return Ok(if n.fract() == 0.0 && n.abs() <= MAX_SAFE {
            Value::Integer(n as i64)
        } else {
            Value::Real(n)
        });
    }
    if let Some(s) = v.as_string() {
        return Ok(Value::Text(s));
    }
    if let Some(b) = v.as_bool() {
        return Ok(Value::Integer(b.into()));
    }
    if let Some(bytes) = v.dyn_ref::<Uint8Array>() {
        return Ok(Value::Blob(bytes.to_vec()));
    }
    if let Some(n) = v.dyn_ref::<BigInt>() {
        return i64::try_from(n.clone())
            .map(Value::Integer)
            .map_err(|_| JsError::new("integer out of range"));
    }
    Err(JsError::new("unsupported parameter type"))
}

/// Integers become numbers, which loses precision above 2^53.
fn to_js(v: ValueRef<'_>) -> JsValue {
    match v {
        ValueRef::Null => JsValue::NULL,
        ValueRef::Integer(i) => JsValue::from_f64(i as f64),
        ValueRef::Real(f) => JsValue::from_f64(f),
        ValueRef::Text(t) => JsValue::from_str(&String::from_utf8_lossy(t)),
        ValueRef::Blob(b) => Uint8Array::from(b).into(),
    }
}
