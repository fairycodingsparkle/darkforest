//! Dark Forest, version 3. `engine` is pure and deterministic; everything else is built on top of it.
#[cfg(not(target_arch = "wasm32"))]
pub mod api;
pub mod bots;
#[cfg(not(target_arch = "wasm32"))]
pub mod docs;
pub mod engine;
#[cfg(not(target_arch = "wasm32"))]
pub mod service;
#[cfg(not(target_arch = "wasm32"))]
pub mod store;
#[cfg(any(test, target_arch = "wasm32"))]
mod practice;
